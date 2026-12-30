/**
 * Points d'entrée d'un vote de réputation, quelle que soit sa source (commande,
 * menu contextuel, réaction, dashboard) : les garde-fous, le vote lui-même,
 * puis ce qui en découle. Aussi les gestes du staff : ajustement, remises à zéro.
 *
 * Les suites (rôles de palier, annonce, gains, quêtes) partent sans être attendues : elles
 * parlent à Discord, et une interaction doit répondre en moins de trois
 * secondes. Leur échec est journalisé, jamais remonté au vote.
 */
import { PermissionFlagsBits, type Client, type GuildMember } from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { isProgressionBlocked } from '../progression/progressionBlacklist.js';
import {
  adjustReputation,
  deleteReputationVote,
  getReputationConfig,
  giveRep,
  receivedTotal,
  recordVoteGains,
  resetGuildReputation,
  resetMemberReputation,
  type AdjustReputationResult,
  type GiveRepResult,
  type ReputationSettings,
} from './reputationService.js';
import { applyReputationGain, applyReputationLoss } from './reputationTierService.js';
import { grantRepRewards, reclaimRepRewards } from './reputationRewards.js';
import { hasMemberGuards, repGuardRefusal, type RepGuardCode } from './reputationGuards.js';

export interface RecordRepInput {
  guildId: string;
  giverId: string;
  receiverId: string;
  reason?: string;
  receiverIsBot?: boolean;
  channelId?: string;
  messageId?: string;
  /** Emoji de la réaction qui remercie, quand le vote en vient. */
  reactionEmoji?: string;
}

async function fetchMember(client: Client, guildId: string, userId: string): Promise<GuildMember | null> {
  const guild = client.guilds?.cache.get(guildId);
  if (!guild) return null;
  return guild.members.fetch(userId).catch(() => null);
}

/**
 * Module éteint, ou donneur sur la blacklist de progression. `/rep` passe déjà
 * par ces contrôles dans `index.ts` ; le menu contextuel et les réactions, non.
 * Mêmes règles qu'eux : les administrateurs passent outre la blacklist.
 */
async function accessRefusal(client: Client, { guildId, giverId, channelId }: RecordRepInput): Promise<'MODULE_OFF' | 'PROGRESSION_BLOCKED' | null> {
  if (!(await isModuleEnabled(guildId, 'reputation'))) return 'MODULE_OFF';
  const giver = await fetchMember(client, guildId, giverId);
  if (giver?.permissions.any([PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild])) return null;
  const channel = channelId ? client.guilds?.cache.get(guildId)?.channels.cache.get(channelId) : undefined;
  const blocked = await isProgressionBlocked(guildId, {
    userId: giverId,
    roleIds: giver?.roles.cache.keys() ?? [],
    channelIds: [channelId, channel?.parentId, channel?.isThread() ? channel.parent?.parentId : null],
  });
  return blocked ? 'PROGRESSION_BLOCKED' : null;
}

/**
 * Garde-fous du serveur. Un membre introuvable (parti, serveur hors du cache
 * de ce shard) ne bloque pas : seul ce qui est connu peut refuser.
 */
async function guardRefusal(client: Client, input: RecordRepInput, settings: ReputationSettings): Promise<RepGuardCode | null> {
  let giver: GuildMember | null = null;
  let receiver: GuildMember | null = null;
  if (hasMemberGuards(settings)) {
    [giver, receiver] = await Promise.all([
      fetchMember(client, input.guildId, input.giverId),
      fetchMember(client, input.guildId, input.receiverId),
    ]);
  }
  return repGuardRefusal({
    giver: {
      accountCreatedAt: giver?.user.createdAt ?? new Date(0),
      joinedAt: giver?.joinedAt ?? null,
      roleIds: giver ? [...giver.roles.cache.keys()] : [],
    },
    receiverRoleIds: receiver ? [...receiver.roles.cache.keys()] : [],
    channelId: input.channelId,
  }, settings);
}

export async function recordRep(client: Client, input: RecordRepInput): Promise<GiveRepResult> {
  const { guildId, giverId, receiverId, reason, receiverIsBot, channelId, messageId, reactionEmoji } = input;
  const denied = await accessRefusal(client, input);
  if (denied) return { success: false, code: denied };

  // Soi-même ou un bot : le motif propre de `giveRep` est plus clair qu'un garde-fou.
  if (giverId !== receiverId && !receiverIsBot) {
    const refusal = await guardRefusal(client, input, await getReputationConfig(guildId));
    if (refusal) return { success: false, code: refusal };
  }

  const result = await giveRep(guildId, giverId, receiverId, reason, { receiverIsBot, channelId, messageId, reactionEmoji });
  if (!result.success) return result;

  // Déclencheurs « remercier » et « être remercié » : le bus n'attend pas ses abonnés.
  kotboEventBus.publish('reputation:given', {
    guildId,
    voteId: result.voteId,
    giverId,
    receiverId,
    reason: reason ?? null,
    channelId: channelId ?? null,
    messageId: messageId ?? null,
    total: result.newTotal,
    // Un vote vaut un point : `afterVote` passe le même écart aux paliers de rôles.
    before: result.newTotal - 1,
    after: result.newTotal,
    timestamp: Date.now(),
  });

  afterVote(client, input, result.newTotal, result.voteId).catch((err) => {
    logger.warn('Reputation', `Suites du vote pour ${receiverId} interrompues`, err);
  });
  return result;
}

/** Suites d'un vote accepté. Aucune n'en bloque une autre, aucune ne remonte. */
async function afterVote(client: Client, input: RecordRepInput, newTotal: number, voteId: string): Promise<void> {
  const { guildId, receiverId, channelId } = input;
  const settings = await getReputationConfig(guildId);
  const outcomes = await Promise.allSettled([
    // Un vote vaut toujours +1 : le total d'avant se déduit, sans relire la base.
    applyReputationGain(client, guildId, receiverId, newTotal - 1, newTotal),
    grantRepRewards(client, guildId, receiverId, settings, channelId).then((gains) => recordVoteGains(voteId, gains)),
  ]);
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') {
      logger.warn('Reputation', `Suite d'un vote pour ${receiverId} en échec`, outcome.reason);
    }
  }
}

/**
 * Retire un vote, reprend ses gains et les rôles de palier que le receveur ne
 * remplit plus. `null` si le vote n'existe pas.
 */
export async function revokeRep(client: Client, guildId: string, voteId: string) {
  const vote = await deleteReputationVote(guildId, voteId);
  if (!vote) return null;

  await reclaimRepRewards(client, guildId, vote.receiverId, { xp: vote.xpGranted, coins: vote.coinsGranted }).catch((err) => {
    logger.warn('Reputation', `Gains non repris après le retrait d'un vote pour ${vote.receiverId}`, err);
  });

  // Primaire : le vote vient d'être supprimé, un réplica pourrait encore le compter.
  const total = await receivedTotal(guildId, vote.receiverId, prisma);
  // Annuler un retrait du staff fait remonter le total : les paliers reviennent, sans annonce.
  const tiers = vote.value < 0
    ? applyReputationGain(client, guildId, vote.receiverId, total + vote.value, total, { announce: false })
    : applyReputationLoss(client, guildId, vote.receiverId, total);
  await tiers.catch((err) => {
    logger.warn('Reputation', `Paliers non mis à jour après le retrait d'un vote pour ${vote.receiverId}`, err);
  });
  return vote;
}

export interface AdjustRepInput {
  guildId: string;
  staffId: string;
  userId: string;
  amount: number;
  reason: string | null;
}

/** Ajustement du staff, puis les paliers gagnés ou perdus, sans annonce. Aucun gain d'XP ni de pièces. */
export async function adjustRep(client: Client, input: AdjustRepInput): Promise<AdjustReputationResult> {
  const { guildId, staffId, userId, amount, reason } = input;
  const result = await adjustReputation(guildId, staffId, userId, amount, reason);
  if (!result.success) return result;

  const tiers = result.after > result.before
    ? applyReputationGain(client, guildId, userId, result.before, result.after, { announce: false })
    : applyReputationLoss(client, guildId, userId, result.after);
  await tiers.catch((err) => {
    logger.warn('Reputation', `Paliers non mis à jour après un ajustement pour ${userId}`, err);
  });
  return result;
}

/** Remet un membre à zéro et lui retire ses rôles de palier. Les gains déjà versés restent. */
export async function resetMemberRep(client: Client, guildId: string, userId: string): Promise<number> {
  const count = await resetMemberReputation(guildId, userId);
  await applyReputationLoss(client, guildId, userId, 0).catch((err) => {
    logger.warn('Reputation', `Paliers non retirés après la remise à zéro de ${userId}`, err);
  });
  return count;
}

/**
 * Remet le serveur à zéro. Les rôles de palier repartent en arrière-plan, un
 * membre après l'autre : la requête du dashboard n'attend pas Discord.
 */
export async function resetGuildRep(client: Client, guildId: string): Promise<{ count: number; members: number }> {
  const { count, receiverIds } = await resetGuildReputation(guildId);
  void (async () => {
    for (const userId of receiverIds) {
      await applyReputationLoss(client, guildId, userId, 0).catch((err) => {
        logger.warn('Reputation', `Paliers non retirés après la remise à zéro du serveur pour ${userId}`, err);
      });
    }
  })();
  return { count, members: receiverIds.length };
}
