/**
 * Variables propres aux salons compteurs, en plus de celles de `placeholders.ts` :
 * stats sur 7 jours, meilleurs membre / recruteur / emoji, date, heure, compte à
 * rebours et reste à atteindre. Une variable absente du gabarit ne coûte aucune requête.
 */
import { normalizeTimezone } from '@kotbo/contracts';
import type { Guild } from 'discord.js';
import prisma from '../../utils/db.js';
import { neutralizeMassMentions } from '../../utils/mentions.js';
import { getMemberIdentities } from '../moderation/memberIdentityService.js';
import { shiftDateKey } from './dateKeys.js';

const COUNTDOWN = /\{(?:rebours|countdown):([^}]+)\}/g;

export interface CounterClock {
  locale: 'fr' | 'en';
  timeZone: string;
  now?: Date;
}

/** `2j 4h`, `3h 20m`, `12m` ; `0m` une fois la date passée. */
export function formatCountdown(ms: number, locale: 'fr' | 'en'): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return `${days}${locale === 'fr' ? 'j' : 'd'} ${hours}h`;
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}

/** Variables qui ne dépendent que de l'horloge et de l'objectif. */
export function resolveClockPlaceholders(template: string, clock: CounterClock, remaining: number): string {
  const now = clock.now ?? new Date();
  const locale = clock.locale === 'fr' ? 'fr-FR' : 'en-GB';
  // `Intl` lève sur un fuseau inconnu : un seul arrêterait tous les compteurs du serveur.
  const timeZone = normalizeTimezone(clock.timeZone);
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone, ...options }).format(now);
  return template
    .replace(COUNTDOWN, (match, raw: string) => {
      const target = Date.parse(raw.trim());
      return Number.isNaN(target) ? match : formatCountdown(target - now.getTime(), clock.locale);
    })
    .replace(/\{date\}/g, () => format({ day: 'numeric', month: 'short' }))
    .replace(/\{(heure|time)\}/g, () => format({ hour: '2-digit', minute: '2-digit' }))
    .replace(/\{(restant|remaining)\}/g, String(Math.max(0, remaining)));
}

type Resolver = () => Promise<string>;

/** Lève si la base ne répond pas : à l'appelant de garder le nom actuel du salon. */
export async function resolveCounterPlaceholders(
  template: string,
  guild: Guild,
  clock: CounterClock,
  remaining: number,
): Promise<string> {
  const weekWhere = { guildId: guild.id, dateKey: { gte: shiftDateKey(-6) } };
  const nameOf = async (userId: string | null | undefined) => {
    if (!userId) return '-';
    const identity = (await getMemberIdentities(guild.client, guild.id, [userId])).get(userId);
    return neutralizeMassMentions(identity?.displayName ?? '-');
  };

  const resolvers: [RegExp, Resolver][] = [
    [/\{(messages7j|messages7d)\}/g, async () => {
      const total = await prisma.guildDailyStat.aggregate({ where: weekWhere, _sum: { messagesCount: true } });
      return (total._sum.messagesCount ?? 0).toLocaleString(clock.locale === 'fr' ? 'fr-FR' : 'en-US');
    }],
    [/\{invites\}/g, async () => String(await prisma.memberInvite.count({ where: { guildId: guild.id, inviterId: { not: null }, leftAt: null } }))],
    [/\{topchatter\}/g, async () => {
      const [top] = await prisma.memberDailyStat.groupBy({ by: ['userId'], where: weekWhere, _sum: { messagesCount: true }, orderBy: { _sum: { messagesCount: 'desc' } }, take: 1 });
      return nameOf(top?.userId);
    }],
    [/\{topinviter\}/g, async () => {
      const rows = await prisma.memberInvite.groupBy({ by: ['inviterId'], where: { guildId: guild.id, inviterId: { not: null }, leftAt: null }, _count: { userId: true }, orderBy: { _count: { userId: 'desc' } }, take: 1 });
      return nameOf(rows[0]?.inviterId);
    }],
    [/\{topemoji\}/g, async () => {
      const rows = await prisma.contentItemDailyStat.groupBy({ by: ['key'], where: { ...weekWhere, kind: { in: ['emoji_guild', 'reaction_guild'] } }, _sum: { count: true }, orderBy: { _sum: { count: 'desc' } }, take: 10 });
      // Un emoji supprimé reste dans les stats : on prend le premier encore présent.
      return rows.map((row) => guild.emojis.cache.get(row.key)?.name).find(Boolean) ?? '-';
    }],
  ];

  let result = resolveClockPlaceholders(template, clock, remaining);
  for (const [pattern, resolve] of resolvers) {
    if (result.search(pattern) === -1) continue;
    const value = await resolve();
    result = result.replace(pattern, () => value);
  }
  return result;
}
