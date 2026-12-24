/**
 * Statistiques des vocaux temporaires, lues dans la mémoire des salons
 * (`guild_channel_records`) : elle garde créateur et dates après suppression.
 */

import type { TempVoiceStats } from '@kotbo/shared';
import { prismaRead } from '../../utils/db.js';

export interface TempVoiceRecord {
  ownerId: string | null;
  ownerName: string | null;
  parentName: string | null;
  createdAt: Date;
  deletedAt: Date | null;
}

const DAY_MS = 86_400_000;
const TOP = 10;

const dateKey = (date: Date) => date.toISOString().slice(0, 10);

export function aggregateTempVoiceStats(
  rows: TempVoiceRecord[],
  days: number,
  now: Date,
): Omit<TempVoiceStats, 'voiceMinutes'> {
  const perDay = new Map<string, number>();
  for (let i = days - 1; i >= 0; i--) perDay.set(dateKey(new Date(now.getTime() - i * DAY_MS)), 0);

  const owners = new Map<string, { id: string; name: string | null; count: number }>();
  const categories = new Map<string | null, number>();
  let created = 0;
  let closed = 0;
  let closedMs = 0;

  for (const row of rows) {
    const key = dateKey(row.createdAt);
    const count = perDay.get(key);
    if (count === undefined) continue;
    perDay.set(key, count + 1);
    created++;
    categories.set(row.parentName, (categories.get(row.parentName) ?? 0) + 1);
    if (row.ownerId) {
      const owner = owners.get(row.ownerId) ?? { id: row.ownerId, name: row.ownerName, count: 0 };
      owner.count++;
      owners.set(row.ownerId, owner);
    }
    // shortcut: un salon supprimé bot éteint est daté au redémarrage, la moyenne le compte trop long.
    if (row.deletedAt) {
      closed++;
      closedMs += row.deletedAt.getTime() - row.createdAt.getTime();
    }
  }

  return {
    days,
    created,
    creators: owners.size,
    avgMinutes: closed > 0 ? Math.round(closedMs / closed / 60_000) : null,
    perDay: [...perDay].map(([date, count]) => ({ date, count })),
    topCreators: [...owners.values()].sort((a, b) => b.count - a.count).slice(0, TOP),
    categories: [...categories]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, TOP),
  };
}

export async function getTempVoiceStats(guildId: string, days: number, now = new Date()): Promise<TempVoiceStats> {
  // Fenêtre en jours UTC entiers, comme les `dateKey` des stats quotidiennes.
  const start = dateKey(new Date(now.getTime() - (days - 1) * DAY_MS));
  const [rows, voice] = await Promise.all([
    prismaRead.guildChannelRecord.findMany({
      where: { guildId, isTempVoice: true, createdAt: { gte: new Date(`${start}T00:00:00Z`) } },
      select: { ownerId: true, ownerName: true, parentName: true, createdAt: true, deletedAt: true },
    }),
    // Minutes de la période, y compris dans les salons créés avant elle.
    prismaRead.$queryRaw<Array<{ minutes: number }>>`
      SELECT COALESCE(SUM(s."voiceMinutes"), 0)::int AS minutes
      FROM "channel_daily_stats" s
      JOIN "guild_channel_records" r ON r."guildId" = s."guildId" AND r."channelId" = s."channelId"
      WHERE s."guildId" = ${guildId} AND s."dateKey" >= ${start} AND r."isTempVoice"`,
  ]);
  return { ...aggregateTempVoiceStats(rows, days, now), voiceMinutes: voice[0]?.minutes ?? 0 };
}
