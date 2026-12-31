/**
 * channelRegistryService.ts
 *
 * Mémoire des salons. Discord oublie un salon à sa suppression : les stats
 * gardent son identifiant mais plus son nom, et un vocal temporaire perd son
 * propriétaire. Chaque création, renommage et déplacement est donc écrit dans
 * `guild_channel_records`, et la suppression marque la ligne au lieu de
 * l'effacer. Les lectures d'Analytics retombent sur cette table quand le cache
 * Discord ne connaît plus le salon.
 */

import type { Client, Guild, GuildBasedChannel } from 'discord.js';
import { ChannelType, Events } from 'discord.js';
import { prisma, prismaRead } from '../../utils/db.js';
import { logger } from '../../utils/logger.js';

export interface ChannelIdentity {
  name: string;
  parentId: string | null;
  parentName: string | null;
  isTempVoice: boolean;
  ownerId: string | null;
  ownerName: string | null;
  deleted: boolean;
}

function snapshotOf(channel: GuildBasedChannel) {
  const parent = channel.parentId ? channel.guild.channels.cache.get(channel.parentId) : null;
  return { name: channel.name, type: channel.type, parentId: channel.parentId ?? null, parentName: parent?.name ?? null };
}

/** Écrit (ou met à jour) un salon ; `owner` n'est fourni qu'à la création d'un vocal temporaire. */
export async function recordChannel(
  channel: GuildBasedChannel,
  owner?: { id: string; name: string },
): Promise<void> {
  const snap = snapshotOf(channel);
  const ownerData = owner ? { isTempVoice: true, ownerId: owner.id, ownerName: owner.name } : {};
  await prisma.guildChannelRecord
    .upsert({
      where: { guildId_channelId: { guildId: channel.guild.id, channelId: channel.id } },
      create: { guildId: channel.guild.id, channelId: channel.id, ...snap, ...ownerData },
      update: { ...snap, deletedAt: null, ...ownerData },
    })
    .catch((err: unknown) => logger.warn('ChannelRegistry', `Salon ${channel.id} non enregistré :`, err));
}

export async function markChannelDeleted(guildId: string, channelId: string): Promise<void> {
  await prisma.guildChannelRecord
    .updateMany({ where: { guildId, channelId, deletedAt: null }, data: { deletedAt: new Date() } })
    .catch((err: unknown) => logger.warn('ChannelRegistry', `Suppression de ${channelId} non notée :`, err));
}

const THREAD_TYPES: readonly number[] = [ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread];

/** Aligne la table sur l'état actuel d'un serveur : nouveaux salons ajoutés, absents marqués supprimés. */
export async function syncGuildChannels(guild: Guild): Promise<void> {
  const live = [...guild.channels.cache.values()];
  const known = await prisma.guildChannelRecord
    .findMany({ where: { guildId: guild.id }, select: { channelId: true, type: true, name: true, parentId: true, deletedAt: true } })
    .catch(() => null);
  if (!known) return;
  const byId = new Map(known.map((r) => [r.channelId, r]));
  for (const channel of live) {
    const row = byId.get(channel.id);
    if (!row || row.name !== channel.name || row.parentId !== (channel.parentId ?? null) || row.deletedAt) await recordChannel(channel);
  }
  const liveIds = new Set(live.map((c) => c.id));
  // Discord ne donne pas les fils archivés au démarrage : un fil n'est parti que si son salon l'est.
  const exists = (r: (typeof known)[number]) =>
    liveIds.has(r.channelId) || (THREAD_TYPES.includes(r.type) && !!r.parentId && liveIds.has(r.parentId));
  const gone = known.filter((r) => !r.deletedAt && !exists(r)).map((r) => r.channelId);
  if (gone.length > 0) {
    await prisma.guildChannelRecord
      .updateMany({ where: { guildId: guild.id, channelId: { in: gone } }, data: { deletedAt: new Date() } })
      .catch((err: unknown) => logger.warn('ChannelRegistry', 'Salons disparus non marqués :', err));
  }
}

/** Identités connues pour ces salons, y compris ceux que Discord a oubliés. */
export async function getChannelIdentities(guildId: string, channelIds: string[]): Promise<Map<string, ChannelIdentity>> {
  const out = new Map<string, ChannelIdentity>();
  if (channelIds.length === 0) return out;
  const rows = await prismaRead.guildChannelRecord.findMany({ where: { guildId, channelId: { in: channelIds } } });
  for (const r of rows) {
    out.set(r.channelId, {
      name: r.name,
      parentId: r.parentId,
      parentName: r.parentName,
      isTempVoice: r.isTempVoice,
      ownerId: r.ownerId,
      ownerName: r.ownerName,
      deleted: r.deletedAt !== null,
    });
  }
  // Salons supprimés avant le registre : leur transcription en a gardé le nom.
  const unknown = channelIds.filter((id) => !out.has(id));
  if (unknown.length > 0) {
    const saved = await prismaRead.transcript.findMany({
      where: { guildId, channelId: { in: unknown }, kind: { in: ['ticket', 'messages'] } },
      distinct: ['channelId'],
      select: { channelId: true, channelName: true },
    });
    for (const t of saved) {
      out.set(t.channelId, {
        name: t.channelName,
        parentId: null,
        parentName: null,
        isTempVoice: false,
        ownerId: null,
        ownerName: null,
        deleted: true,
      });
    }
  }
  return out;
}

/** Donne un nom aux lignes `{ channelId, name: null }` dont le salon n'existe plus sur Discord. */
export async function fillForgottenNames<T extends { channelId: string; name: string | null }>(guildId: string, items: T[]): Promise<T[]> {
  const missing = items.filter((i) => i.name === null).map((i) => i.channelId);
  if (missing.length === 0) return items;
  const known = await getChannelIdentities(guildId, missing);
  return items.map((i) => (i.name === null && known.has(i.channelId) ? { ...i, name: known.get(i.channelId)!.name } : i));
}

export function registerChannelRegistry(client: Client): void {
  const sync = () => {
    for (const guild of client.guilds.cache.values()) {
      void syncGuildChannels(guild).catch((err: unknown) => logger.warn('ChannelRegistry', `Synchro de ${guild.id} impossible :`, err));
    }
  };
  if (client.isReady()) sync();
  else client.once(Events.ClientReady, sync);

  // Un serveur rejoint est synchronisé par `index.ts`, une fois sa ligne `guilds` écrite.
  client.on(Events.ChannelCreate, (channel) => void recordChannel(channel));
  client.on(Events.ThreadCreate, (thread) => void recordChannel(thread));
  client.on(Events.ChannelUpdate, (_old, channel) => {
    if (!channel.isDMBased()) void recordChannel(channel);
  });
  client.on(Events.ThreadUpdate, (_old, thread) => void recordChannel(thread));
  client.on(Events.ChannelDelete, (channel) => {
    if (!channel.isDMBased()) void markChannelDeleted(channel.guild.id, channel.id);
  });
  client.on(Events.ThreadDelete, (thread) => void markChannelDeleted(thread.guild.id, thread.id));
}
