/**
 * Recherche d'une personne sur tous les serveurs (console admin) : par identifiant
 * Discord ou par pseudo, et la liste des serveurs ou Kotbo l'a vue.
 * Source : `MemberProfile`, donc seulement les serveurs ou Kotbo est (ou a ete) present.
 */
import type { Client } from 'discord.js';
import { prismaRead } from '../../utils/db.js';
import { collectGuildLabels } from './adminInsightsService.js';

export const MIN_USER_QUERY_LENGTH = 3;
const MAX_PROFILES = 400;
const MAX_USERS = 20;

export async function searchUsersEverywhere(client: Client, raw: string) {
  const query = raw.trim();
  const isId = /^\d{15,25}$/.test(query);
  if (!isId && query.length < MIN_USER_QUERY_LENGTH) return null;

  const contains = { contains: query, mode: 'insensitive' as const };
  const rows = await prismaRead.memberProfile.findMany({
    where: isId
      ? { userId: query }
      : { OR: [{ username: contains }, { globalName: contains }, { displayName: contains }, { userTag: contains }] },
    orderBy: { lastSeenAt: 'desc' },
    take: MAX_PROFILES,
    select: {
      guildId: true, userId: true, username: true, globalName: true, displayName: true,
      avatarUrl: true, isBot: true, guildJoinedAt: true, guildLeftAt: true, lastSeenAt: true,
    },
  });

  const byUser = new Map<string, typeof rows>();
  for (const row of rows) byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row]);
  const users = [...byUser.entries()].slice(0, MAX_USERS);

  const labels = await collectGuildLabels(client, [...new Set(users.flatMap(([, list]) => list.map((r) => r.guildId)))]);
  return {
    truncated: byUser.size > MAX_USERS || rows.length === MAX_PROFILES,
    users: users.map(([userId, list]) => {
      const latest = list[0];
      return {
        userId,
        username: latest.username,
        globalName: latest.globalName,
        avatarUrl: latest.avatarUrl,
        isBot: latest.isBot,
        guilds: list.map((r) => {
          const label = labels.get(r.guildId);
          return {
            id: r.guildId,
            name: label?.name ?? null,
            icon: label?.icon ?? null,
            displayName: r.displayName,
            joinedAt: r.guildJoinedAt?.toISOString() ?? null,
            leftAt: r.guildLeftAt?.toISOString() ?? null,
            lastSeenAt: r.lastSeenAt.toISOString(),
            // Kotbo est encore sur le serveur et le membre n'en est pas parti.
            present: !r.guildLeftAt && !!label?.memberCount,
          };
        }),
      };
    }),
  };
}
