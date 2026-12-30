/**
 * Ce que Kotbo fait sur Discord autour d'un paiement : annonces, jauges de
 * collecte, rappels avant la fin d'une adhésion et retrait du rôle à l'échéance.
 */
import type { Client, Guild, SendableChannels } from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import type { HelloAssoPayment } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import {
  fillMessage,
  parseFeatures,
  paymentKind,
  progressBar,
  rolesForPayment,
  type HelloAssoFeatures,
} from './helloAssoFeatures.js';

const LOG = 'HelloAsso';
const DAY = 86_400_000;
/** Nom et e-mail du payeur sont effacés au bout de 13 mois. */
const PAYER_RETENTION_MS = 396 * DAY;

const euros = (cents: number, locale: string) =>
  (cents / 100).toLocaleString(locale, { style: 'currency', currency: 'EUR', maximumFractionDigits: cents % 100 ? 2 : 0 });

async function sendable(guild: Guild, channelId: string): Promise<SendableChannels | null> {
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  return channel?.isSendable() ? channel : null;
}

/** Message d'annonce. Le nom du payeur n'y figure jamais : seul un membre relié est cité. */
async function announce(guild: Guild, features: HelloAssoFeatures, payment: HelloAssoPayment): Promise<void> {
  if (!features.announce.on) return;
  const kind = paymentKind(payment);
  const locale = await resolveGuildLocale(guild.id);
  for (const rule of features.announce.rules) {
    if (rule.what !== 'all' && rule.what !== kind) continue;
    const channel = await sendable(guild, rule.channelId);
    await channel
      ?.send({
        content: fillMessage(rule.message, {
          membre: payment.userId ? `<@${payment.userId}>` : m.helloasso_someone({}, { locale }),
          montant: euros(payment.amountCents, locale),
          campagne: payment.formName ?? payment.formSlug,
        }),
        allowedMentions: { users: payment.userId ? [payment.userId] : [] },
      })
      .catch((err) => logger.warn(LOG, `Annonce non envoyée sur ${guild.id} :`, err));
  }
}

async function collectedCents(guildId: string, formSlug: string): Promise<number> {
  const { _sum } = await prisma.helloAssoPayment.aggregate({ where: { guildId, formSlug }, _sum: { amountCents: true } });
  return _sum.amountCents ?? 0;
}

/**
 * Poste ou met à jour les jauges, et rend les réglages avec les identifiants des
 * messages. La somme ne compte que les paiements reçus depuis la connexion.
 */
export async function refreshGoals(guild: Guild, features: HelloAssoFeatures, onlyForm?: string): Promise<boolean> {
  if (!features.goals.on) return false;
  const locale = await resolveGuildLocale(guild.id);
  let changed = false;
  for (const rule of features.goals.rules) {
    if (onlyForm && rule.formSlug !== onlyForm) continue;
    const channel = await sendable(guild, rule.channelId);
    if (!channel) continue;
    const collected = await collectedCents(guild.id, rule.formSlug);
    const content = `${fillMessage(rule.message, {
      campagne: rule.formSlug,
      collecte: euros(collected, locale),
      objectif: euros(rule.target * 100, locale),
    })}\n${progressBar(collected, rule.target * 100)}`.slice(0, 2000);
    const payload = { content, allowedMentions: { parse: [] } };
    try {
      const existing = rule.messageId ? await channel.messages.fetch(rule.messageId).catch(() => null) : null;
      if (existing) {
        await existing.edit(payload);
      } else {
        rule.messageId = (await channel.send(payload)).id;
        changed = true;
      }
    } catch (err) {
      logger.warn(LOG, `Jauge non mise à jour sur ${guild.id} :`, err);
    }
  }
  return changed;
}

const paymentEvent = (guildId: string, payment: HelloAssoPayment) =>
  ({ guildId, orderId: payment.orderId, formSlug: payment.formSlug, isMembership: payment.isMembership, timestamp: Date.now() });

/** Met la jauge à jour, et signale l'objectif que ce paiement vient de faire franchir. */
async function settleGoals(guild: Guild, features: HelloAssoFeatures, payment: HelloAssoPayment, addedCents: number): Promise<void> {
  if (await refreshGoals(guild, features, payment.formSlug)) {
    await prisma.helloAssoConnection.update({ where: { guildId: guild.id }, data: { features: features as object } });
  }
  const total = await collectedCents(guild.id, payment.formSlug);
  const crossed = features.goals.on
    && features.goals.rules.some((rule) => rule.formSlug === payment.formSlug && total >= rule.target * 100 && total - addedCents < rule.target * 100);
  if (crossed) kotboEventBus.publish('helloasso:goal', { ...paymentEvent(guild.id, payment), amountCents: total });
}

/** À appeler quand une échéance change le montant d'une commande déjà au journal. */
export async function onPaymentAmountChanged(guild: Guild, rawFeatures: unknown, payment: HelloAssoPayment, previousCents: number): Promise<void> {
  await settleGoals(guild, parseFeatures(rawFeatures), payment, payment.amountCents - previousCents);
}

/** À appeler une fois pour chaque commande qui vient d'entrer au journal. */
export async function onNewPayment(guild: Guild, rawFeatures: unknown, paymentId: string): Promise<void> {
  const payment = await prisma.helloAssoPayment.findUnique({ where: { id: paymentId } });
  if (!payment) return;
  const features = parseFeatures(rawFeatures);
  await announce(guild, features, payment);
  await settleGoals(guild, features, payment, payment.amountCents);
  if (!payment.userId) kotboEventBus.publish('helloasso:unknown', { ...paymentEvent(guild.id, payment), amountCents: payment.amountCents });
}

/** Rôles que les autres paiements encore valables d'un membre justifient. */
export async function rolesStillDue(guildId: string, userId: string, features: HelloAssoFeatures, exceptId: string): Promise<Set<string>> {
  const others = await prisma.helloAssoPayment.findMany({
    where: { guildId, userId, id: { not: exceptId }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
  });
  return new Set(others.flatMap((other) => rolesForPayment(other, features)));
}

async function expire(guild: Guild, features: HelloAssoFeatures, payment: HelloAssoPayment): Promise<void> {
  const memberRoles = new Set(features.member.rules.map((rule) => rule.roleId));
  const kept = await rolesStillDue(guild.id, payment.userId!, features, payment.id);
  const member = await guild.members.fetch(payment.userId!).catch(() => null);
  for (const roleId of payment.grantedRoleIds.filter((id) => memberRoles.has(id) && !kept.has(id))) {
    await member?.roles.remove(roleId, `HelloAsso, adhésion de la commande ${payment.orderId} expirée`)
      .catch((err) => logger.warn(LOG, `Rôle ${roleId} non retiré sur ${guild.id} :`, err));
  }
  await prisma.helloAssoPayment.update({ where: { id: payment.id }, data: { expiredAt: new Date() } });
}

/** Rappel en message privé, et déclencheur « adhésion bientôt expirée ». */
async function remind(guild: Guild, features: HelloAssoFeatures, payment: HelloAssoPayment): Promise<void> {
  const rules = features.reminders.on ? features.reminders.rules : [];
  // Sans rappel réglé, le déclencheur part tout de même à 30 jours.
  const thresholds = rules.length ? rules.map((rule) => rule.days) : [30];
  const left = Math.ceil((payment.expiresAt!.getTime() - Date.now()) / DAY);
  const due = thresholds.filter((days) => left <= days && !payment.remindedDays.includes(days));
  if (!due.length) return;
  // Une adhésion déjà renouvelée ne se rappelle pas.
  const renewed = await prisma.helloAssoPayment.count({
    where: { guildId: guild.id, userId: payment.userId, isMembership: true, createdAt: { gt: payment.createdAt } },
  });
  // Marqué avant l'envoi : mieux vaut un rappel perdu qu'un rappel en boucle.
  await prisma.helloAssoPayment.update({ where: { id: payment.id }, data: { remindedDays: { push: due } } });
  if (renewed) return;

  const nearest = rules.filter((rule) => due.includes(rule.days)).sort((a, b) => a.days - b.days)[0];
  if (nearest) {
    const locale = await resolveGuildLocale(guild.id);
    const member = await guild.members.fetch(payment.userId!).catch(() => null);
    await member?.send(fillMessage(nearest.message, {
      membre: `<@${payment.userId}>`,
      date: `<t:${Math.floor(payment.expiresAt!.getTime() / 1000)}:D>`,
      campagne: payment.formName ?? payment.formSlug,
      montant: euros(payment.amountCents, locale),
    })).catch(() => logger.info(LOG, `Messages privés fermés pour un membre de ${guild.id}.`));
  }
  kotboEventBus.publish('helloasso:expiring', {
    guildId: guild.id,
    userId: payment.userId!,
    orderId: payment.orderId,
    amountCents: payment.amountCents,
    formSlug: payment.formSlug,
    isMembership: true,
    daysLeft: Math.max(0, left),
    timestamp: Date.now(),
  });
}

async function sweep(client: Client): Promise<void> {
  await prisma.helloAssoPayment.updateMany({
    where: { createdAt: { lt: new Date(Date.now() - PAYER_RETENTION_MS) }, OR: [{ payerName: { not: null } }, { payerEmail: { not: null } }] },
    data: { payerName: null, payerEmail: null },
  });
  const connections = await prisma.helloAssoConnection.findMany({ select: { guildId: true, features: true } });
  for (const connection of connections) {
    const guild = client.guilds.cache.get(connection.guildId);
    if (!guild || !(await isModuleEnabled(connection.guildId, 'helloasso'))) continue;
    const features = parseFeatures(connection.features);
    const payments = await prisma.helloAssoPayment.findMany({
      where: { guildId: connection.guildId, userId: { not: null }, expiresAt: { not: null }, expiredAt: null },
    });
    for (const payment of payments) {
      if (payment.expiresAt!.getTime() <= Date.now()) await expire(guild, features, payment);
      else await remind(guild, features, payment);
    }
  }
}

export function startHelloAssoScheduler(client: Client): () => void {
  const tick = () => sweep(client).catch((err) => logger.error(LOG, 'Passage des échéances en échec :', err));
  const timer = setInterval(tick, 3_600_000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
