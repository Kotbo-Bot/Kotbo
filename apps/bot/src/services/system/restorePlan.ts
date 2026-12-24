/**
 * Ce qu'une restauration vise et ce qu'elle écrit, sans rien appliquer. Partagé par
 * la restauration (restoreService) et son aperçu (restorePreview) : les deux doivent
 * désigner les mêmes rôles et salons.
 */
import type { Guild } from 'discord.js';
import type { ChannelData, RoleData } from './backupService.js';

const CATEGORY_TYPE = 4;

export function findExistingRole(guild: Guild, role: RoleData) {
  return guild.roles.cache.find((r) => r.name === role.name);
}

/** Réglages remis sur un rôle déjà présent. */
export function roleEdit(role: RoleData) {
  return {
    color: role.color,
    hoist: role.hoist,
    position: role.position,
    permissions: BigInt(role.permissions),
    mentionable: role.mentionable,
    icon: role.icon || null,
    unicodeEmoji: role.unicodeEmoji || null,
  };
}

/** Par position, les catégories d'abord : les autres salons s'y rattachent. */
export function channelsInRestoreOrder(channels: ChannelData[]): ChannelData[] {
  const sorted = [...channels].sort((a, b) => (a.position || 0) - (b.position || 0));
  return [
    ...sorted.filter((c) => c.type === CATEGORY_TYPE),
    ...sorted.filter((c) => c.type !== CATEGORY_TYPE),
  ];
}

export function restoredParentId(channel: ChannelData, channelIdMap: ReadonlyMap<string, string>): string | null {
  return channel.parentId ? channelIdMap.get(channel.parentId) ?? null : null;
}

/** Le même salon (ID), sinon un homonyme de même type dans la même catégorie. */
export function findExistingChannel(guild: Guild, channel: ChannelData, parentId: string | null, taken: ReadonlySet<string>) {
  return guild.channels.cache.get(channel.id)
    ?? guild.channels.cache.find((c) => !taken.has(c.id) && c.name === channel.name
      && c.type === channel.type && (c.parentId ?? null) === parentId);
}

/** Réglages remis sur un salon. Une valeur vide dans la sauvegarde laisse celle du serveur. */
export function channelEdit(channel: ChannelData, parentId: string | null): Record<string, unknown> {
  return {
    name: channel.name,
    ...(channel.topic ? { topic: channel.topic } : {}),
    ...(channel.nsfw !== undefined ? { nsfw: channel.nsfw } : {}),
    ...(channel.rateLimitPerUser ? { rateLimitPerUser: channel.rateLimitPerUser } : {}),
    ...(channel.bitrate ? { bitrate: channel.bitrate } : {}),
    ...(channel.userLimit ? { userLimit: channel.userLimit } : {}),
    ...(parentId ? { parent: parentId } : {}),
  };
}
