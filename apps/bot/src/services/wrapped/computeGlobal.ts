/**
 * Wrapped global : l'année d'un utilisateur sur tous les serveurs Kotbo où il est actif. Seuls comptent les
 * serveurs qui ont les statistiques activées et passent le seuil plancher ; aucun nom d'autre membre.
 */
import type { Client } from 'discord.js';
import {
  WRAPPED_SLIDE_PRIORITY,
  type WrappedGlobalSlides,
  type WrappedGlobalSnapshot,
  type WrappedSlideOf,
} from '@kotbo/contracts';
import { prismaRead } from '../../utils/db.js';
import { buildMeta, windowFor } from './wrappedContext.js';
import { computeStreak, isSmallServer, pickArchetype, selectSlides } from './wrappedRules.js';
import { loadServerActivity } from './serverActivity.js';
import { DEFAULT_TIMEZONE } from '@kotbo/contracts';

type GlobalSlide = WrappedSlideOf<WrappedGlobalSlides>;

const slide = <K extends keyof WrappedGlobalSlides & string>(id: K, data: WrappedGlobalSlides[K]): GlobalSlide =>
  ({ id, priority: WRAPPED_SLIDE_PRIORITY.global[id], data }) as GlobalSlide;

export async function computeGlobalSnapshot(client: Client, userId: string, asOf: Date): Promise<WrappedGlobalSnapshot> {
  const window = windowFor(asOf);
  const dateKey = { gte: window.from, lte: window.to };

  const rows = await prismaRead.memberDailyStat.findMany({
    where: { userId, dateKey },
    select: { guildId: true, dateKey: true, messagesCount: true, voiceMinutes: true, reactionsCount: true },
  });
  const perGuild = new Map<string, { messages: number; voiceMinutes: number }>();
  const activeKeys = new Set<string>();
  let reactionsGiven = 0;
  for (const row of rows) {
    const entry = perGuild.get(row.guildId) ?? { messages: 0, voiceMinutes: 0 };
    entry.messages += row.messagesCount;
    entry.voiceMinutes += row.voiceMinutes;
    perGuild.set(row.guildId, entry);
    reactionsGiven += row.reactionsCount;
    if (row.messagesCount > 0 || row.voiceMinutes > 0) activeKeys.add(row.dateKey);
  }

  // Un serveur compte s'il a les stats activées et passe le seuil ; sinon son activité reste privée à ce serveur.
  const settings = await prismaRead.guild.findMany({
    where: { id: { in: [...perGuild.keys()] }, analyticsEnabled: true },
    select: { id: true },
  });
  const eligible: string[] = [];
  for (const { id } of settings) {
    const activity = await loadServerActivity(id, window);
    if (!isSmallServer(activity.activeMembers, activity.messages)) eligible.push(id);
  }

  const guilds = eligible
    .map((id) => {
      const guild = client.guilds.cache.get(id);
      const totals = perGuild.get(id)!;
      return guild ? {
        guildId: id, name: guild.name, iconUrl: guild.iconURL({ size: 128, extension: 'png' }),
        messages: totals.messages, voiceHours: Math.round(totals.voiceMinutes / 60),
      } : null;
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((a, b) => b.messages - a.messages);

  const messages = guilds.reduce((total, guild) => total + guild.messages, 0);
  const voiceHours = guilds.reduce((total, guild) => total + guild.voiceHours, 0);
  const streak = computeStreak(activeKeys, window.year);
  const archetype = pickArchetype({
    messages,
    voiceHours,
    // Les heures et les salons sont propres à chaque serveur (fuseaux différents) : le global ne s'appuie que
    // sur l'ensemble de l'activité, de la série et des réactions.
    hourly: [],
    voiceTopPercent: null,
    longestStreakDays: streak.longestDays,
    activeDays: streak.activeDays,
    distinctPartners: 0,
    topPartnerShare: 1,
    reactionsGiven,
    channelsActive: 0,
    channelsTotal: 0,
    topChannelShare: 0,
    rpg: { enabled: false, battles: 0, topPercent: null },
    giveaways: { entered: 0, ofYear: 0 },
  });

  const person = { userId, displayName: client.users.cache.get(userId)?.globalName ?? client.users.cache.get(userId)?.username ?? null, avatarUrl: client.users.cache.get(userId)?.displayAvatarURL({ size: 256 }) ?? null };
  const candidates: GlobalSlide[] = [];
  if (guilds.length >= 2) candidates.push(slide('servers', { count: guilds.length, guilds: guilds.slice(0, 8) }));
  if (guilds.length >= 1) {
    candidates.push(slide('totals', { messages, voiceHours, activeDays: streak.activeDays, reactionsGiven }));
    const top = guilds[0]!;
    if (guilds.length >= 2) candidates.push(slide('topServer', { guildId: top.guildId, name: top.name, iconUrl: top.iconUrl, messages: top.messages, percent: Math.round((top.messages / Math.max(1, messages)) * 100) }));
    candidates.push(slide('personality', { archetype }));
  }
  const { kept, dropped } = selectSlides(candidates);
  return {
    meta: buildMeta({ kind: 'global', guildId: null, userId, window, timezone: DEFAULT_TIMEZONE }),
    subject: person,
    archetype,
    slides: kept,
    dropped: dropped.map((entry) => entry.id),
  };
}
