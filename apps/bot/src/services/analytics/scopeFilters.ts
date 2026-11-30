/**
 * Filtres de périmètre déduits du cache Discord : type de salon, tag de serveur
 * porté et ancienneté du membre. Séparés du service pour se tester sans base.
 */
import { ChannelType } from 'discord.js';

export const CHANNEL_TYPES = {
  text: [ChannelType.GuildText, ChannelType.GuildAnnouncement],
  voice: [ChannelType.GuildVoice, ChannelType.GuildStageVoice],
  forum: [ChannelType.GuildForum, ChannelType.GuildMedia],
} as const;

export type ChannelTypeFilter = keyof typeof CHANNEL_TYPES;

/** Ancienneté en jours sur le serveur : [au moins, moins de]. */
export const TENURES = { '7d': [0, 7], '30d': [0, 30], '6m': [30, 180], older: [180, Infinity] } as const;

export type TenureFilter = keyof typeof TENURES;

/** Valeur du filtre de tag pour les membres qui n'en portent aucun. */
export const NO_TAG = 'none';

export const asChannelType = (value: string | null): ChannelTypeFilter | null =>
  value && Object.hasOwn(CHANNEL_TYPES, value) ? (value as ChannelTypeFilter) : null;

export const asTenure = (value: string | null): TenureFilter | null =>
  value && Object.hasOwn(TENURES, value) ? (value as TenureFilter) : null;

/** Un tag Discord compte quatre caractères au plus ; au-delà, la valeur est ignorée. */
export const asTag = (value: string | null): string | null => {
  const tag = value?.trim();
  return tag && (tag === NO_TAG || tag.length <= 8) ? tag : null;
};

interface ChannelLike { id: string; type: number; parentId?: string | null }

/** Salons d'un type, fils compris : leurs messages sont rangés sous leur propre id. */
export function channelIdsOfType(channels: Iterable<ChannelLike>, type: ChannelTypeFilter): string[] {
  const all = [...channels];
  const wanted: readonly number[] = CHANNEL_TYPES[type];
  const ids = new Set(all.filter((c) => wanted.includes(c.type)).map((c) => c.id));
  const threads: readonly number[] = [ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread];
  return [...ids, ...all.filter((c) => threads.includes(c.type) && c.parentId && ids.has(c.parentId)).map((c) => c.id)];
}

interface MemberLike {
  id: string;
  joinedTimestamp: number | null;
  user: { primaryGuild?: { tag?: string | null; identityEnabled?: boolean | null } | null };
}

export function memberIdsMatching(
  members: Iterable<MemberLike>,
  filters: { tag: string | null; tenure: TenureFilter | null },
  now = Date.now(),
): string[] {
  const ids: string[] = [];
  for (const member of members) {
    if (filters.tag) {
      const identity = member.user.primaryGuild;
      const worn = identity?.identityEnabled === false ? null : (identity?.tag ?? null);
      if (filters.tag === NO_TAG ? worn !== null : worn !== filters.tag) continue;
    }
    if (filters.tenure) {
      if (member.joinedTimestamp === null) continue;
      const days = (now - member.joinedTimestamp) / 86_400_000;
      const [min, max] = TENURES[filters.tenure];
      if (days < min || days >= max) continue;
    }
    ids.push(member.id);
  }
  return ids;
}

/** Croise deux restrictions ; null veut dire « pas de restriction ». */
export function intersect(a: string[] | null, b: string[] | null): string[] | null {
  if (a === null) return b;
  if (b === null) return a;
  const keep = new Set(b);
  return a.filter((id) => keep.has(id));
}
