import { formatWallClockInTimezone } from '@kotbo/contracts';
import {
  REPUTATION_DAILY_LIMIT,
  decodeReputationCursor,
  encodeReputationCursor,
  reputationPeriodStart,
  type ReputationPeriod,
  type ReputationTier,
} from '@kotbo/shared';
import type { Prisma } from '@prisma/client';
import prisma, { prismaRead } from '../../utils/db.js';
import { cache } from '../../utils/cache.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildTimezone } from '../../utils/timezone.js';
import { repCooldownBlocks, type RepGuardCode } from './reputationGuards.js';

export interface ReputationSettings {
  dailyLimit: number;
  /** Remercier en réagissant avec l'un de ces emojis (unicode brut ou id d'emoji custom). */
  reactionEnabled: boolean;
  reactionEmojis: string[];
  /** Gains du membre remercié, par remerciement reçu. */
  xpPerRep: number;
  coinsPerRep: number;
  /** Salon des annonces de palier. `null` = rôle donné sans annonce. */
  announceChannelId: string | null;
  /** Garde-fous du donneur, en jours. `0` = aucune exigence. */
  minAccountAgeDays: number;
  minMemberDays: number;
  /** Jours avant de remercier à nouveau le même membre. */
  sameMemberCooldownDays: number;
  excludedRoleIds: string[];
  excludedChannelIds: string[];
  /** Triés par seuil croissant. */
  tiers: ReputationTier[];
}

export const DEFAULT_REPUTATION_SETTINGS: Readonly<ReputationSettings> = {
  dailyLimit: REPUTATION_DAILY_LIMIT.default,
  reactionEnabled: false,
  reactionEmojis: [],
  xpPerRep: 0,
  coinsPerRep: 0,
  announceChannelId: null,
  minAccountAgeDays: 0,
  minMemberDays: 0,
  sameMemberCooldownDays: 1,
  excludedRoleIds: [],
  excludedChannelIds: [],
  tiers: [],
};

function withoutTiers({ tiers: _tiers, ...columns }: ReputationSettings) {
  return columns;
}

function defaultSettings(): ReputationSettings {
  return { ...DEFAULT_REPUTATION_SETTINGS, reactionEmojis: [], excludedRoleIds: [], excludedChannelIds: [], tiers: [] };
}

export interface ReputationProfile {
  userId: string;
  totalRep: number;
  rank: number;
  votesGivenToday: number;
  dailyLimit: number;
  canVote: boolean;
}

/** Motif d'un refus de vote. Traduit par l'appelant, dans la langue du serveur. */
export type RepRefusalCode = 'SELF' | 'BOT' | 'DAILY_LIMIT' | 'ALREADY_TODAY' | 'COOLDOWN' | 'MODULE_OFF' | 'PROGRESSION_BLOCKED' | RepGuardCode;

export type GiveRepResult =
  | { success: true; newTotal: number; voteId: string }
  | { success: false; code: RepRefusalCode };

export interface ReputationLeaderboard {
  entries: Array<{ userId: string; totalRep: number; rank: number }>;
  totalVoters: number;
}

/** Motif temps réel : la page Réputation se recharge dès qu'un vote ou un réglage bouge. */
export const REPUTATION_REALTIME_REASON = 'reputation_updated';

// ── Réglages ─────────────────────────────────────────────────────────────────

/** Le dashboard invalide à chaque sauvegarde : le TTL ne couvre que les oublis. */
const CONFIG_TTL_SECONDS = 300;

function configCacheKey(guildId: string): string {
  return `guild:${guildId}:reputation-config`;
}

export async function getReputationConfig(guildId: string): Promise<ReputationSettings> {
  const cached = await cache.get<ReputationSettings>(configCacheKey(guildId));
  if (cached) return cached;

  // Primaire : juste après une sauvegarde, un réplica en retard remettrait
  // l'ancienne valeur en cache pour cinq minutes.
  const row = await prisma.reputationConfig.findUnique({
    where: { guildId },
    include: { tiers: { orderBy: { threshold: 'asc' }, select: { threshold: true, roleId: true } } },
  }).catch((err) => {
    logger.error('Reputation', `Lecture des réglages de ${guildId} impossible`, err);
    return undefined;
  });
  // Une lecture ratée n'est pas mise en cache : elle ne doit pas figer les défauts.
  if (row === undefined) return defaultSettings();

  const settings: ReputationSettings = row
    ? {
      dailyLimit: row.dailyLimit,
      reactionEnabled: row.reactionEnabled ?? false,
      reactionEmojis: row.reactionEmojis ?? [],
      xpPerRep: row.xpPerRep ?? 0,
      coinsPerRep: row.coinsPerRep ?? 0,
      announceChannelId: row.announceChannelId ?? null,
      minAccountAgeDays: row.minAccountAgeDays ?? 0,
      minMemberDays: row.minMemberDays ?? 0,
      sameMemberCooldownDays: row.sameMemberCooldownDays ?? 1,
      excludedRoleIds: row.excludedRoleIds ?? [],
      excludedChannelIds: row.excludedChannelIds ?? [],
      tiers: (row.tiers ?? []).map((tier) => ({ threshold: tier.threshold, roleId: tier.roleId })),
    }
    : defaultSettings();
  await cache.set(configCacheKey(guildId), settings, CONFIG_TTL_SECONDS);
  return settings;
}

export async function invalidateReputationConfigCache(guildId: string): Promise<void> {
  await cache.delete(configCacheKey(guildId));
}

/**
 * Écrit les réglages validés par l'appelant. Des paliers envoyés remplacent
 * ceux en place, dans la même transaction que la ligne de réglages.
 */
export async function saveReputationConfig(guildId: string, patch: Partial<ReputationSettings>): Promise<ReputationSettings> {
  const { tiers, ...columns } = patch;
  await prisma.$transaction(async (tx) => {
    await tx.reputationConfig.upsert({
      where: { guildId },
      create: { guildId, ...withoutTiers(DEFAULT_REPUTATION_SETTINGS), ...columns },
      update: columns,
    });
    if (tiers) {
      await tx.reputationTier.deleteMany({ where: { guildId } });
      if (tiers.length > 0) {
        await tx.reputationTier.createMany({ data: tiers.map((tier) => ({ guildId, ...tier })) });
      }
    }
  });
  await invalidateReputationConfigCache(guildId);
  broadcastDashboardStateChange(guildId, REPUTATION_REALTIME_REASON);
  return getReputationConfig(guildId);
}

// ── Votes ────────────────────────────────────────────────────────────────────

async function currentRepDay(guildId: string): Promise<string> {
  return formatWallClockInTimezone(new Date(), await resolveGuildTimezone(guildId)).slice(0, 10);
}

export async function getVotesGivenToday(guildId: string, userId: string): Promise<number> {
  const day = await currentRepDay(guildId);
  return prismaRead.reputationVote.count({
    where: { guildId, giverId: userId, day },
  });
}

/**
 * Verrou jusqu'à la fin de la transaction. La clé porte le membre sans le
 * serveur : les serveurs d'un réseau partagent leurs votes, donc leur verrou.
 */
function lockMember(tx: Prisma.TransactionClient, side: 'giver' | 'receiver', userId: string) {
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`reputation:${side}:${userId}`}))`;
}

export async function giveRep(
  guildId: string,
  giverId: string,
  receiverId: string,
  reason?: string,
  options: { receiverIsBot?: boolean; channelId?: string; messageId?: string; reactionEmoji?: string } = {},
): Promise<GiveRepResult> {
  if (giverId === receiverId) return { success: false, code: 'SELF' };
  if (options.receiverIsBot) return { success: false, code: 'BOT' };

  const [day, { dailyLimit, sameMemberCooldownDays }] = await Promise.all([currentRepDay(guildId), getReputationConfig(guildId)]);

  // Un verrou par donneur : deux réactions posées d'un coup (deux emojis, un
  // double clic) sont vérifiées l'une après l'autre, sans dépasser la limite
  // du jour ni l'attente avant de remercier le même membre.
  const outcome = await prisma.$transaction(async (tx): Promise<{ code: RepRefusalCode } | { voteId: string; newTotal: number }> => {
    await lockMember(tx, 'giver', giverId);

    const votesToday = await tx.reputationVote.count({ where: { guildId, giverId, day } });
    if (votesToday >= dailyLimit) return { code: 'DAILY_LIMIT' };

    // `0` = aucune attente : le même membre peut être remercié plusieurs fois le même jour.
    if (sameMemberCooldownDays > 0) {
      const last = await tx.reputationVote.findFirst({
        where: { guildId, giverId, receiverId, kind: 'VOTE' },
        orderBy: { createdAt: 'desc' },
        select: { day: true },
      });
      if (last?.day && repCooldownBlocks(last.day, day, sameMemberCooldownDays)) {
        return { code: sameMemberCooldownDays === 1 ? 'ALREADY_TODAY' : 'COOLDOWN' };
      }
    }

    // Retirer puis remettre la même réaction ne remercie pas une seconde fois.
    if (options.reactionEmoji && options.messageId) {
      const same = await tx.reputationVote.findFirst({
        where: { guildId, giverId, messageId: options.messageId, reactionEmoji: options.reactionEmoji },
        select: { id: true },
      });
      if (same) return { code: 'ALREADY_TODAY' };
    }

    // Un vote à la fois pour ce receveur : chacun lit son propre total, aucun palier n'est sauté.
    await lockMember(tx, 'receiver', receiverId);
    const vote = await tx.reputationVote.create({
      data: {
        guildId,
        giverId,
        receiverId,
        value: 1,
        reason,
        day,
        channelId: options.channelId ?? null,
        messageId: options.messageId ?? null,
        reactionEmoji: options.reactionEmoji ?? null,
      },
      select: { id: true },
    });
    return { voteId: vote.id, newTotal: await receivedTotal(guildId, receiverId, tx) };
  });
  if ('code' in outcome) return { success: false, code: outcome.code };
  const { voteId, newTotal } = outcome;

  logger.debug('Reputation', `${giverId} → +rep → ${receiverId} (guild: ${guildId})`);
  broadcastDashboardStateChange(guildId, REPUTATION_REALTIME_REASON);

  return { success: true, newTotal, voteId };
}

/** Garde sur le vote les gains réellement versés, pour les reprendre s'il est retiré. */
export async function recordVoteGains(voteId: string, gains: { xp: number; coins: number }): Promise<void> {
  if (gains.xp <= 0 && gains.coins <= 0) return;
  await prisma.reputationVote.update({
    where: { id: voteId },
    data: { xpGranted: gains.xp, coinsGranted: gains.coins },
  }).catch((err: { code?: string }) => {
    // P2025 : le vote a été retiré entre-temps, il n'y a plus rien à reprendre.
    if (err?.code !== 'P2025') throw err;
  });
}

/** Réputation reçue par un membre sur ce serveur. */
export async function receivedTotal(guildId: string, userId: string, db: Pick<Prisma.TransactionClient, 'reputationVote'> = prismaRead): Promise<number> {
  const agg = await db.reputationVote.aggregate({
    where: { guildId, receiverId: userId },
    _sum: { value: true },
  });
  return agg._sum.value ?? 0;
}

/**
 * Rang d'un total : nombre de membres strictement devant, plus un. Les ex aequo
 * partagent le rang, et rien n'oblige à charger tout le classement du serveur.
 */
async function rankOf(guildId: string, totalRep: number): Promise<number> {
  const rows = await prismaRead.$queryRaw<Array<{ above: bigint }>>`
    SELECT COUNT(*)::bigint AS above FROM (
      SELECT "receiverId" FROM reputation_votes
      WHERE "guildId" = ${guildId}
      GROUP BY "receiverId"
      HAVING SUM("value") > ${totalRep}
    ) AS ahead`;
  return Number(rows[0]?.above ?? 0) + 1;
}

export async function getReputation(guildId: string, userId: string): Promise<ReputationProfile> {
  const [totalRep, votesToday, { dailyLimit }] = await Promise.all([
    receivedTotal(guildId, userId),
    getVotesGivenToday(guildId, userId),
    getReputationConfig(guildId),
  ]);
  const rank = await rankOf(guildId, totalRep);

  return {
    userId,
    totalRep,
    rank,
    votesGivenToday: votesToday,
    dailyLimit,
    canVote: votesToday < dailyLimit,
  };
}

/** Filtre de date d'une période, à fondre dans un `where`. */
function periodFilter(period: ReputationPeriod): { createdAt?: { gte: Date } } {
  const since = reputationPeriodStart(period);
  return since ? { createdAt: { gte: since } } : {};
}

export async function getReputationLeaderboard(
  guildId: string,
  limit = 15,
  period: ReputationPeriod = 'all',
): Promise<ReputationLeaderboard> {
  const where = { guildId, ...periodFilter(period) };
  const [reps, voters] = await Promise.all([
    prismaRead.reputationVote.groupBy({
      by: ['receiverId'],
      where,
      _sum: { value: true },
      // Un membre ramené à zéro n'a pas sa place dans un classement.
      having: { value: { _sum: { gt: 0 } } },
      orderBy: { _sum: { value: 'desc' } },
      take: limit,
    }),
    prismaRead.reputationVote.groupBy({ by: ['giverId'], where: { ...where, kind: 'VOTE' } }),
  ]);

  return {
    entries: reps.map((r, i) => ({
      userId: r.receiverId,
      totalRep: r._sum.value ?? 0,
      rank: i + 1,
    })),
    totalVoters: voters.length,
  };
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export async function getReputationDashboardData(guildId: string, period: ReputationPeriod) {
  const weekAgo = new Date(Date.now() - WEEK_MS);
  const [config, leaderboard, totalVotes, votesLast7Days, activeGivers, lastVote] = await Promise.all([
    getReputationConfig(guildId),
    getReputationLeaderboard(guildId, 20, period),
    prismaRead.reputationVote.count({ where: { guildId, kind: 'VOTE' } }),
    prismaRead.reputationVote.count({ where: { guildId, kind: 'VOTE', createdAt: { gte: weekAgo } } }),
    prismaRead.reputationVote.groupBy({ by: ['giverId'], where: { guildId, kind: 'VOTE', createdAt: { gte: weekAgo } } }),
    prismaRead.reputationVote.findFirst({
      where: { guildId, kind: 'VOTE' },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
  ]);

  return {
    config,
    leaderboard,
    stats: {
      totalVotes,
      votesLast7Days,
      activeGivers7Days: activeGivers.length,
      lastVoteAt: lastVote?.createdAt ?? null,
    },
  };
}

export const REPUTATION_HISTORY_PAGE = 25;

export interface ReputationVoteFilter {
  period?: ReputationPeriod;
  userId?: string;
  cursor?: string;
  limit?: number;
}

/**
 * Historique paginé, du plus récent au plus ancien. La page suivante reprend
 * sous la date et l'id du dernier vote rendu (voir `encodeReputationCursor`) ;
 * une ligne de plus est lue pour savoir s'il en reste.
 */
export async function listReputationVotes(guildId: string, filter: ReputationVoteFilter = {}) {
  const limit = filter.limit ?? REPUTATION_HISTORY_PAGE;
  const after = filter.cursor ? decodeReputationCursor(filter.cursor) : null;
  const conditions = [
    ...(filter.userId ? [{ OR: [{ giverId: filter.userId }, { receiverId: filter.userId }] }] : []),
    ...(after
      ? [{ OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] }]
      : []),
  ];
  const rows = await prismaRead.reputationVote.findMany({
    where: {
      guildId,
      ...periodFilter(filter.period ?? 'all'),
      AND: conditions,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: {
      id: true,
      kind: true,
      value: true,
      giverId: true,
      receiverId: true,
      reason: true,
      channelId: true,
      messageId: true,
      createdAt: true,
    },
  });

  const votes = rows.slice(0, limit);
  const last = votes[votes.length - 1];
  return { votes, nextCursor: rows.length > limit && last ? encodeReputationCursor(last.createdAt, last.id) : null };
}

/** Retire un vote ou un ajustement du serveur. `null` quand il n'existe pas ou appartient à un autre serveur. */
export async function deleteReputationVote(guildId: string, voteId: string) {
  const vote = await prisma.reputationVote.findFirst({
    where: { id: voteId, guildId },
    select: { id: true, guildId: true, kind: true, value: true, giverId: true, receiverId: true, xpGranted: true, coinsGranted: true },
  });
  if (!vote) return null;
  await prisma.reputationVote.delete({ where: { id: vote.id } });
  broadcastDashboardStateChange(guildId, REPUTATION_REALTIME_REASON);
  return vote;
}

// ── Gestion par le staff ─────────────────────────────────────────────────────

export type AdjustReputationResult =
  | { success: true; before: number; after: number }
  | { success: false; code: 'BELOW_ZERO'; total: number };

/**
 * Donne ou retire des points à la main. Écrit comme un vote, de genre
 * `ADJUSTMENT` et sans jour : les totaux, le classement et les paliers le
 * comptent sans code à part, la limite par jour et les statistiques l'ignorent.
 * Un retrait ne descend jamais sous zéro.
 */
export async function adjustReputation(
  guildId: string,
  staffId: string,
  userId: string,
  amount: number,
  reason: string | null,
): Promise<AdjustReputationResult> {
  const result = await prisma.$transaction(async (tx): Promise<AdjustReputationResult> => {
    await lockMember(tx, 'receiver', userId);
    const before = await receivedTotal(guildId, userId, tx);
    if (before + amount < 0) return { success: false, code: 'BELOW_ZERO', total: before };

    await tx.reputationVote.create({
      data: { guildId, giverId: staffId, receiverId: userId, kind: 'ADJUSTMENT', value: amount, reason, day: null },
    });
    return { success: true, before, after: before + amount };
  });
  if (result.success) broadcastDashboardStateChange(guildId, REPUTATION_REALTIME_REASON);
  return result;
}

/** Remet à zéro la réputation reçue par un membre. Les votes qu'il a donnés restent. Rend le nombre de lignes retirées. */
export async function resetMemberReputation(guildId: string, userId: string): Promise<number> {
  const { count } = await prisma.reputationVote.deleteMany({ where: { guildId, receiverId: userId } });
  broadcastDashboardStateChange(guildId, REPUTATION_REALTIME_REASON);
  return count;
}

/** Remet à zéro tout le serveur. Rend les membres qui avaient des points, pour leur retirer leurs paliers. */
export async function resetGuildReputation(guildId: string): Promise<{ count: number; receiverIds: string[] }> {
  const receivers = await prisma.reputationVote.groupBy({ by: ['receiverId'], where: { guildId } });
  const { count } = await prisma.reputationVote.deleteMany({ where: { guildId } });
  broadcastDashboardStateChange(guildId, REPUTATION_REALTIME_REASON);
  return { count, receiverIds: receivers.map((row) => row.receiverId) };
}

export interface MemberReputationSummary {
  totalRep: number;
  rank: number;
  receivedVotes: number;
  givenVotes: number;
  receivedLast7Days: number;
  recent: Array<{ id: string; kind: 'VOTE' | 'ADJUSTMENT'; value: number; giverId: string; reason: string | null; createdAt: Date }>;
}

/** Réputation d'un membre pour sa fiche du dashboard. */
export async function getMemberReputationSummary(guildId: string, userId: string): Promise<MemberReputationSummary> {
  const weekAgo = new Date(Date.now() - WEEK_MS);
  const [totalRep, receivedVotes, givenVotes, receivedLast7Days, recent] = await Promise.all([
    receivedTotal(guildId, userId),
    prismaRead.reputationVote.count({ where: { guildId, receiverId: userId, kind: 'VOTE' } }),
    prismaRead.reputationVote.count({ where: { guildId, giverId: userId, kind: 'VOTE' } }),
    prismaRead.reputationVote.count({ where: { guildId, receiverId: userId, kind: 'VOTE', createdAt: { gte: weekAgo } } }),
    prismaRead.reputationVote.findMany({
      where: { guildId, receiverId: userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 5,
      select: { id: true, kind: true, value: true, giverId: true, reason: true, createdAt: true },
    }),
  ]);
  return { totalRep, rank: await rankOf(guildId, totalRep), receivedVotes, givenVotes, receivedLast7Days, recent };
}
