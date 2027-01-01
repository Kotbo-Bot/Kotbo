/**
 * Achats de Plus faits sur Discord (abonnement de serveur, « entitlement »).
 *
 * Discord fait foi, comme Stripe dans subscriptionSync.ts. Un abonnement qui se
 * renouvelle n'a pas de date de fin et n'émet aucun événement ; sa fin, un
 * remboursement ou un achat peuvent survenir bot arrêté. Les événements donnent
 * donc la réactivité, et le rattrapage (démarrage, puis chaque heure) la justesse.
 */
import { DiscordAPIError, Events, RESTJSONErrorCodes, type Client, type Entitlement } from 'discord.js';
import { getDashboardOrigin } from '../../api/shared/core.js';
import * as m from '../../lib/paraglide/messages.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { sendDiscordCancellationDm } from '../system/feedbackService.js';
import { announceAccessEnded, grantAccess, markAccessExpired, minutesUntil, sendBillingNotice } from '../system/accessService.js';
import { setGuildPlan } from '../system/planService.js';
import { DISCORD_COVERAGE_SELECT, hasDiscordCoverage } from './discordCoverage.js';
import { ENTITLING_STATUSES } from './entitlingStatuses.js';
import { runningGift } from './runningGift.js';

const KOTBO_APP_ID = '1481651387317354598';
const KOTBO_PLUS_SKU_ID = '1588248277936246976';
const CATCH_UP_MS = 60 * 60 * 1000;
const PAGE_SIZE = 100;

/** Une autre application (recette, auto-hébergement) ne vend rien sans sa propre variable. */
function plusSkuId(client: Client): string | null {
  return process.env.DISCORD_PLUS_SKU_ID || (client.application?.id === KOTBO_APP_ID ? KOTBO_PLUS_SKU_ID : null);
}

export type EntitlementState = { id: string; guildId: string | null; deleted: boolean; endsAt: Date | null; userId?: string | null };

/** Aligne un serveur sur un achat Discord. Idempotent : le rejouer ne change rien. */
export async function syncDiscordEntitlement(client: Client, entitlement: EntitlementState): Promise<void> {
  const { guildId, id, endsAt } = entitlement;
  if (!guildId) return;

  const row = await prisma.guild.findUnique({
    where: { id: guildId },
    select: {
      ...DISCORD_COVERAGE_SELECT,
      plan: true,
      accessExpiredAt: true,
      stripeSubscriptionStatus: true,
      stripeCancelAtPeriodEnd: true,
      billingOwnerId: true,
    },
  });
  // Stripe garde la main sur l'offre et l'échéance tant qu'il couvre le serveur ;
  // un accord sur mesure passe aussi avant l'offre Plus.
  const paidByStripe = ENTITLING_STATUSES.has(row?.stripeSubscriptionStatus ?? '') && !row?.accessExpiredAt;
  const coveredElsewhere = paidByStripe || row?.plan === 'CUSTOM';
  const isCurrent = row?.discordEntitlementId === id;
  // Première date de fin connue pour l'achat en cours : il ne sera pas reconduit.
  if (isCurrent && !row?.discordEntitlementEndsAt && (endsAt || entitlement.deleted)) {
    await sendDiscordCancellationDm(client, guildId, entitlement.userId ?? null);
  }

  if (!entitlement.deleted && (!endsAt || endsAt.getTime() > Date.now())) {
    // Deux achats pour un même serveur : celui qui couvre le plus longtemps reste.
    if (!isCurrent && hasDiscordCoverage(row)) {
      const currentEnd = row!.discordEntitlementEndsAt;
      if (!currentEnd || (endsAt && endsAt <= currentEnd)) return;
    }
    const upToDate = isCurrent && row?.discordEntitlementEndsAt?.getTime() === endsAt?.getTime();
    if (upToDate && (coveredElsewhere || (row?.plan !== 'FREE' && !row?.accessExpiredAt))) return;

    const data = { discordEntitlementId: id, discordEntitlementEndsAt: endsAt, activatedViaStaffLink: false };
    await prisma.guild.upsert({ where: { id: guildId }, update: data, create: { id: guildId, ...data } });
    // Discord ne permet pas de refuser l'achat : on prévient le payeur par carte, une fois par achat.
    if (!isCurrent && paidByStripe && !row?.stripeCancelAtPeriodEnd) {
      await sendBillingNotice(client, guildId, row?.billingOwnerId ?? null, (locale, name) => ({
        title: m.bill_notice_double_title({}, { locale }),
        body: m.bill_notice_double_body({ guild: name }, { locale }),
        payUrl: null,
        manage: { label: m.bill_notice_double_manage({}, { locale }), url: `${getDashboardOrigin()}/billing` },
      }));
    }
    if (coveredElsewhere) return;

    await setGuildPlan(guildId, 'PLUS', `abonnement Discord ${id}`);
    await grantAccess(guildId, { type: 'SUBSCRIPTION', durationMinutes: endsAt && Math.max(1, minutesUntil(endsAt)) });
    const { markOnboardingComplete } = await import('../core/onboardingGate.js');
    await markOnboardingComplete(guildId, `abonnement Discord ${id}`).catch(() => {});
    logger.success('Billing', `Plus activé sur ${guildId} par l'abonnement Discord ${id}.`);
    return;
  }

  if (!isCurrent) return;

  let ended = false;
  if (!coveredElsewhere) {
    const gift = await runningGift(guildId);
    await setGuildPlan(guildId, gift?.plan ?? 'FREE', `abonnement Discord ${id} terminé`);
    if (gift) await grantAccess(guildId, { type: 'SUBSCRIPTION', durationMinutes: minutesUntil(gift.expiresAt) });
    else ended = await markAccessExpired(guildId);
  }
  // En dernier : une panne au milieu laisse l'achat en base, et le rattrapage recommence.
  await prisma.guild.updateMany({
    where: { id: guildId, discordEntitlementId: id },
    data: { discordEntitlementId: null, discordEntitlementEndsAt: null },
  });
  logger.info('Billing', `Abonnement Discord ${id} terminé sur ${guildId}.`);
  if (ended) await announceAccessEnded(client, guildId, 'SUBSCRIPTION');
}

function toState(entitlement: Entitlement): EntitlementState {
  return { id: entitlement.id, guildId: entitlement.guildId, deleted: entitlement.deleted, endsAt: entitlement.endsAt ?? null, userId: entitlement.userId };
}

/** Relit tous les achats en cours, puis chaque achat connu qui n'y figure plus. */
export async function catchUpDiscordEntitlements(client: Client<true>, skuId: string): Promise<void> {
  const { entitlements } = client.application;
  const seen = new Set<string>();

  const syncSafely = (state: EntitlementState) =>
    syncDiscordEntitlement(client, state).catch((err) =>
      logger.error('Billing', `Achat Discord ${state.id} non synchronisé pour ${state.guildId} :`, err));

  for (let after = '0'; ; ) {
    const page = await entitlements.fetch({ skus: [skuId], excludeEnded: true, limit: PAGE_SIZE, after, cache: false });
    for (const entitlement of page.values()) {
      seen.add(entitlement.id);
      await syncSafely(toState(entitlement));
    }
    if (page.size < PAGE_SIZE) break;
    after = [...page.keys()].reduce((max, id) => (BigInt(id) > BigInt(max) ? id : max), after);
  }

  const known = await prisma.guild.findMany({
    where: { discordEntitlementId: { not: null } },
    select: { id: true, discordEntitlementId: true },
  });
  for (const guild of known) {
    const id = guild.discordEntitlementId!;
    if (seen.has(id)) continue;
    try {
      const current = await entitlements.fetch({ entitlement: id, force: true, cache: false });
      await syncSafely(toState(current));
    } catch (err) {
      // Seul « inconnu » prouve la fin : une panne de Discord ne coupe personne.
      if (err instanceof DiscordAPIError && err.code === RESTJSONErrorCodes.UnknownEntitlement) {
        await syncSafely({ id, guildId: guild.id, deleted: true, endsAt: null });
      } else {
        logger.warn('Billing', `Achat Discord ${id} illisible :`, err);
      }
    }
  }
}

/** À appeler au démarrage, sur chaque shard. */
export function startDiscordEntitlementSync(client: Client<true>): void {
  const skuId = plusSkuId(client);
  if (!skuId) return;

  const onChange = (deleted: boolean) => (entitlement: Entitlement | null) => {
    if (entitlement?.skuId !== skuId) return;
    const state = toState(entitlement);
    void syncDiscordEntitlement(client, { ...state, deleted: deleted || state.deleted }).catch((err) =>
      logger.error('Billing', `Achat Discord ${state.id} non synchronisé pour ${state.guildId} :`, err));
  };
  client.on(Events.EntitlementCreate, onChange(false));
  client.on(Events.EntitlementUpdate, (_previous, entitlement) => onChange(false)(entitlement));
  client.on(Events.EntitlementDelete, onChange(true));

  if (client.shard && !client.shard.ids.includes(0)) return;
  const catchUp = () =>
    void catchUpDiscordEntitlements(client, skuId).catch((err) =>
      logger.error('Billing', 'Rattrapage des achats Discord impossible :', err));
  catchUp();
  setInterval(catchUp, CATCH_UP_MS).unref();
}
