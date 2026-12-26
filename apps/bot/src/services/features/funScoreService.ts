import { EmbedBuilder, type Guild, type Message } from 'discord.js';
import { type FunGameKey } from '@kotbo/core';
import prisma from '../../utils/db.js';
import { COLORS } from '../../utils/embeds.js';
import type { BotLocale } from '../../utils/i18n.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildTimezone } from '../../utils/timezone.js';
import * as m from '../../lib/paraglide/messages.js';
import { BucketZoner } from '../analytics/zonedBuckets.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { addXp } from '../progression/levelingService.js';
import { creditBalance, getOrCreateEconomyConfig, getOrCreateRpgProfile } from './economyService.js';

/** Jeux à classement, en plus du comptage qui tient le sien. */
export type ScoredGame = FunGameKey | 'word_chain' | 'never_say';

export interface FunReward { coins: number; xp: number }

/** Au-delà, une victoire compte au classement sans rien rapporter : les rébus se répètent. */
export const FUN_REWARDS_PER_DAY = 5;

/** Ajoute un point au membre et renvoie son score. */
export async function recordGamePoint(guildId: string, userId: string, game: ScoredGame): Promise<number> {
  const player = await prisma.funGamePlayer.upsert({
    where: { guildId_userId_game: { guildId, userId, game } },
    create: { guildId, userId, game, score: 1 },
    update: { score: { increment: 1 } },
    select: { score: true },
  });
  return player.score;
}

/** Réserve un des gains du jour, en écritures conditionnelles : deux victoires simultanées n'en prennent pas trop. */
async function claimDailyReward(guildId: string, userId: string, game: FunGameKey): Promise<boolean> {
  const day = new BucketZoner(await resolveGuildTimezone(guildId)).fromDate(new Date()).dateKey;
  const where = { guildId, userId, game };
  const firstOfDay = await prisma.funGamePlayer.updateMany({
    where: { ...where, OR: [{ rewardedDay: null }, { rewardedDay: { not: day } }] },
    data: { rewardedDay: day, rewardedToday: 1 },
  });
  if (firstOfDay.count > 0) return true;
  const next = await prisma.funGamePlayer.updateMany({
    where: { ...where, rewardedDay: day, rewardedToday: { lt: FUN_REWARDS_PER_DAY } },
    data: { rewardedToday: { increment: 1 } },
  });
  return next.count > 0;
}

/**
 * Compte la victoire et verse le gain réglé par le serveur. Renvoie la ligne à
 * ajouter à l'annonce, vide sans gain. Ne lève jamais : le gagnant doit
 * recevoir sa réponse même si la base ou l'économie échoue.
 */
export async function rewardGameWin(
  message: Message,
  guildId: string,
  game: FunGameKey,
  reward: FunReward,
  locale: BotLocale,
): Promise<string> {
  const userId = message.author.id;
  const gains: string[] = [];
  try {
    await recordGamePoint(guildId, userId, game);
    const [coins, xp] = await Promise.all([
      reward.coins > 0 && (await isModuleEnabled(guildId, 'economy')) ? reward.coins : 0,
      reward.xp > 0 && (await isModuleEnabled(guildId, 'leveling')) ? reward.xp : 0,
    ]);
    if ((!coins && !xp) || !(await claimDailyReward(guildId, userId, game))) return '';

    if (coins) {
      const [config, profile] = await Promise.all([getOrCreateEconomyConfig(guildId), getOrCreateRpgProfile(guildId, userId)]);
      await creditBalance(profile.id, coins);
      gains.push(`+${coins} ${config.currencyEmoji}`);
    }
    if (xp) {
      await addXp(guildId, userId, xp, message.client, message.channelId);
      gains.push(`+${xp} XP`);
    }
  } catch (err) {
    logger.error('Fun', `Gain (${game}) impossible pour ${userId} sur ${guildId} :`, err);
  }
  return gains.length > 0 ? `\n${m.fun_reward_line({ gains: gains.join(' · ') }, { locale })}` : '';
}

const GAME_TITLES = {
  word_chain: m.fun_game_word_chain,
  guess_number: m.fun_game_guess_number,
  emoji_riddle: m.fun_game_emoji_riddle,
  never_say: m.fun_game_never_say,
} satisfies Record<ScoredGame, unknown>;

const SCORE_LINES = {
  word_chain: m.fun_score_words,
  guess_number: m.fun_score_wins,
  emoji_riddle: m.fun_score_wins,
  never_say: m.fun_score_traps,
} satisfies Record<ScoredGame, unknown>;

export async function buildGameStatsEmbed(guild: Guild, userId: string, game: ScoredGame, locale: BotLocale): Promise<EmbedBuilder> {
  const [players, me, state] = await Promise.all([
    prisma.funGamePlayer.findMany({ where: { guildId: guild.id, game, score: { gt: 0 } }, orderBy: { score: 'desc' }, take: 10 }),
    prisma.funGamePlayer.findUnique({ where: { guildId_userId_game: { guildId: guild.id, userId, game } } }),
    game === 'word_chain'
      ? prisma.funGameState.findUnique({ where: { guildId: guild.id }, select: { wordChainLength: true, wordChainRecord: true } })
      : null,
  ]);
  const score = (count: number) => SCORE_LINES[game]({ count }, { locale });

  const lines: string[] = [];
  if (state) lines.push(m.fun_chain_stats({ length: state.wordChainLength, record: state.wordChainRecord }, { locale }), '');
  lines.push(`<@${userId}> : ${score(me?.score ?? 0)}`, '', `## ${m.counting_stats_top_title({}, { locale })}`);
  if (players.length === 0) lines.push(m.fun_stats_empty({}, { locale }));
  players.forEach((player, index) => lines.push(`${index + 1}. <@${player.userId}> ${score(player.score)}`));

  return new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(`📊 ${GAME_TITLES[game]({}, { locale })}`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: guild.name, iconURL: guild.iconURL() ?? undefined })
    .setTimestamp();
}
