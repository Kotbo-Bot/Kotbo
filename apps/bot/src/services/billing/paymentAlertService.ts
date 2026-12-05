/**
 * paymentAlertService.ts
 *
 * Ce qui menace le paiement d'un serveur : prélèvement refusé (délai de grâce en
 * cours ou écoulé) et carte expirée ou sur le point de l'être. Rien de la carte
 * n'est stocké : on relit Stripe, qui fait foi.
 */

import prisma from '../../utils/db.js';
import { cache } from '../../utils/cache.js';
import { logger } from '../../utils/logger.js';
import { getClient } from '../../utils/client.js';
import { getDashboardOrigin } from '../../api/shared/core.js';
import { sendBillingNotice } from '../system/accessService.js';
import * as m from '../../lib/paraglide/messages.js';
import { paymentGraceEnd } from './entitlingStatuses.js';
import { getStripe, type Stripe } from './stripeService.js';

const CARD_WARNING_DAYS = 30;
const CARD_CACHE_SECONDS = 60 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;

export type DeclineReason = 'insufficient_funds' | 'expired_card' | 'authentication' | 'declined';

export function declineReason(code: string | null | undefined): DeclineReason {
  if (code === 'insufficient_funds' || code === 'expired_card') return code;
  if (code === 'authentication_required' || code === 'authentication_not_handled') return 'authentication';
  return 'declined';
}

export interface CardInfo {
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

/** Une carte reste valable jusqu'à la fin de son mois d'expiration. */
export function cardExpiresAt(card: Pick<CardInfo, 'expMonth' | 'expYear'>): Date {
  return new Date(Date.UTC(card.expYear, card.expMonth, 1));
}

export function cardState(card: Pick<CardInfo, 'expMonth' | 'expYear'>, now = new Date()): 'expired' | 'expiring' | null {
  const left = cardExpiresAt(card).getTime() - now.getTime();
  if (left <= 0) return 'expired';
  return left <= CARD_WARNING_DAYS * DAY_MS ? 'expiring' : null;
}

/** Carte qui sera débitée : celle de l'abonnement, à défaut celle du client. */
async function readCard(subscriptionId: string): Promise<CardInfo | null> {
  const stripe = getStripe();
  if (!stripe) return null;
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
    expand: ['default_payment_method', 'customer.invoice_settings.default_payment_method'],
  });
  const customer = subscription.customer as Stripe.Customer;
  const method = (subscription.default_payment_method ?? customer.invoice_settings?.default_payment_method) as
    | Stripe.PaymentMethod
    | null
    | undefined;
  const card = method?.card;
  return card ? { brand: card.brand, last4: card.last4, expMonth: card.exp_month, expYear: card.exp_year } : null;
}

const cardKey = (subscriptionId: string) => `billing:card:${subscriptionId}`;

/** À appeler quand le payeur part vers le portail : il va peut-être changer de carte. */
export async function forgetCard(subscriptionId: string | null | undefined): Promise<void> {
  if (subscriptionId) await cache.delete(cardKey(subscriptionId));
}

interface OpenInvoice {
  payUrl: string | null;
  reason: DeclineReason;
}

const UNKNOWN_INVOICE: OpenInvoice = { payUrl: null, reason: 'declined' };

/** Facture impayée en cours : lien de paiement hébergé par Stripe et motif du refus. */
async function readOpenInvoice(subscriptionId: string): Promise<OpenInvoice> {
  const stripe = getStripe();
  if (!stripe) return UNKNOWN_INVOICE;
  const subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ['latest_invoice.payments'] });
  const invoice = subscription.latest_invoice as Stripe.Invoice | null;
  if (!invoice || invoice.status !== 'open') return UNKNOWN_INVOICE;

  const intent = invoice.payments?.data.at(-1)?.payment.payment_intent;
  const intentId = typeof intent === 'string' ? intent : intent?.id;
  const error = intentId ? (await stripe.paymentIntents.retrieve(intentId)).last_payment_error : null;
  return { payUrl: invoice.hosted_invoice_url ?? null, reason: declineReason(error?.decline_code ?? error?.code) };
}

/** Stripe injoignable : l'alerte reste, sans motif précis ni lien direct. */
async function openInvoiceOrUnknown(guildId: string, subscriptionId: string): Promise<OpenInvoice> {
  return readOpenInvoice(subscriptionId).catch((err) => {
    logger.warn('Billing', `Facture impayée de ${guildId} illisible :`, err);
    return UNKNOWN_INVOICE;
  });
}

export type PaymentAlert =
  | { kind: 'payment_failed'; reason: DeclineReason; graceEndsAt: string | null; suspended: boolean; payUrl: string | null }
  | ({ kind: 'card_expiring' | 'card_expired' } & CardInfo);

export async function getPaymentAlert(guildId: string): Promise<PaymentAlert | null> {
  const guild = await prisma.guild.findUnique({
    where: { id: guildId },
    select: { stripeSubscriptionId: true, stripeSubscriptionStatus: true, stripeCancelAtPeriodEnd: true, paymentFailedAt: true },
  });
  const subscriptionId = guild?.stripeSubscriptionId;
  if (!guild || !subscriptionId) return null;
  const status = guild.stripeSubscriptionStatus;

  if (status === 'past_due' || status === 'unpaid') {
    const invoice = await openInvoiceOrUnknown(guildId, subscriptionId);
    const graceEnd = guild.paymentFailedAt ? paymentGraceEnd(guild.paymentFailedAt) : null;
    return {
      kind: 'payment_failed',
      ...invoice,
      graceEndsAt: graceEnd?.toISOString() ?? null,
      suspended: status === 'unpaid' || (!!graceEnd && graceEnd.getTime() <= Date.now()),
    };
  }

  if ((status !== 'active' && status !== 'trialing') || guild.stripeCancelAtPeriodEnd) return null;
  try {
    // Enveloppé : `wrap` ne mémorise pas un `null`.
    const { card } = await cache.wrap(cardKey(subscriptionId), CARD_CACHE_SECONDS, async () => ({
      card: await readCard(subscriptionId),
    }));
    const state = card ? cardState(card) : null;
    return card && state ? { kind: state === 'expired' ? 'card_expired' : 'card_expiring', ...card } : null;
  } catch (err) {
    logger.warn('Billing', `Carte de ${guildId} illisible :`, err);
    return null;
  }
}

const REASON_TEXT = {
  insufficient_funds: m.bill_notice_reason_funds,
  expired_card: m.bill_notice_reason_expired,
  authentication: m.bill_notice_reason_auth,
  declined: m.bill_notice_reason_declined,
};

export async function notifyPaymentFailed(guildId: string, subscriptionId: string, graceEnd: Date): Promise<void> {
  const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { billingOwnerId: true } });
  const { payUrl, reason } = await openInvoiceOrUnknown(guildId, subscriptionId);
  const date = `<t:${Math.floor(graceEnd.getTime() / 1000)}:F>`;

  await sendBillingNotice(getClient(), guildId, guild?.billingOwnerId ?? null, (locale, name) => ({
    title: m.bill_notice_failed_title({}, { locale }),
    body: m.bill_notice_failed_body({ guild: name, reason: REASON_TEXT[reason]({}, { locale }), date }, { locale }),
    payUrl: payUrl ? { label: m.bill_notice_pay({}, { locale }), url: payUrl } : null,
    manage: { label: m.bill_notice_card({}, { locale }), url: `${getDashboardOrigin()}/billing` },
  }));
}

/** Passage quotidien : prévient le payeur une fois par carte qui expire. */
export async function runCardExpiryCheck(): Promise<void> {
  if (!getStripe()) return;
  const guilds = await prisma.guild.findMany({
    where: {
      stripeSubscriptionId: { not: null },
      stripeSubscriptionStatus: { in: ['active', 'trialing'] },
      stripeCancelAtPeriodEnd: false,
    },
    select: { id: true, stripeSubscriptionId: true, billingOwnerId: true, cardExpiryNoticeSentFor: true },
  });

  for (const guild of guilds) {
    try {
      const card = await readCard(guild.stripeSubscriptionId!);
      if (!card || !cardState(card)) continue;
      const expiresAt = cardExpiresAt(card);
      if (guild.cardExpiryNoticeSentFor?.getTime() === expiresAt.getTime()) continue;

      const expiry = `${String(card.expMonth).padStart(2, '0')}/${card.expYear}`;
      const sent = await sendBillingNotice(getClient(), guild.id, guild.billingOwnerId, (locale, name) => ({
        title: m.bill_notice_card_title({}, { locale }),
        body: m.bill_notice_card_body({ guild: name, last4: card.last4, expiry }, { locale }),
        payUrl: null,
        manage: { label: m.bill_notice_card({}, { locale }), url: `${getDashboardOrigin()}/billing` },
      }));
      if (sent) await prisma.guild.update({ where: { id: guild.id }, data: { cardExpiryNoticeSentFor: expiresAt } });
    } catch (err) {
      logger.warn('Billing', `Contrôle de carte impossible pour ${guild.id} :`, err);
    }
  }
}
