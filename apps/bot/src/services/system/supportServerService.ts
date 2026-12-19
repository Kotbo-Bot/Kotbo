/**
 * Serveur de support de Kotbo : rôles bêta et premium, et embed de statut tenu à
 * jour. Chaque shard fait un tour par minute ; seul celui qui porte le serveur agit.
 */
import { EmbedBuilder, type Client, type Guild } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { isAutoGrantableRoleId } from '../../utils/adminLockPermissions.js';
import * as m from '../../lib/paraglide/messages.js';
import { collectShardSnapshots } from '../../api/shared/sharding.js';
import {
  desiredRoles,
  EMPTY_SUPPORT_SETTINGS,
  EMPTY_SUPPORT_STATE,
  parseSupportServerSettings,
  planRoleChanges,
  SUPPORT_SERVER_KEY,
  SUPPORT_SERVER_STATE_KEY,
  type SupportServerSettings,
  type SupportServerState,
} from './supportServer.js';

const TICK_MS = 60_000;

async function readKey(key: string): Promise<unknown> {
  const row = await prisma.botGlobalConfig.findUnique({ where: { key } });
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

async function writeKey(key: string, data: unknown): Promise<void> {
  const value = JSON.stringify(data);
  await prisma.botGlobalConfig.upsert({ where: { key }, update: { value }, create: { key, value } });
}

export async function loadSupportServer(): Promise<SupportServerSettings> {
  return parseSupportServerSettings(await readKey(SUPPORT_SERVER_KEY)) ?? EMPTY_SUPPORT_SETTINGS;
}

export async function saveSupportServer(settings: SupportServerSettings): Promise<void> {
  await writeKey(SUPPORT_SERVER_KEY, settings);
}

/**
 * Propriétaires (et payeurs) des serveurs sur une offre payante.
 * shortcut: un serveur servi par son bot perso n'est pas dans le cache de Kotbo,
 * seul son payeur est alors reconnu ; stocker le propriétaire en base si besoin.
 */
export async function premiumOwnerIds(client: Client): Promise<string[]> {
  const paid = await prisma.guild.findMany({ where: { plan: { not: 'FREE' } }, select: { id: true, billingOwnerId: true } });
  const guildIds = paid.map((guild) => guild.id);
  const owners = (c: Client, ids: string[]) => ids.flatMap((id) => c.guilds.cache.get(id)?.ownerId ?? []);
  // Un shard pas prêt fait échouer l'appel : mieux vaut sauter un tour que retirer des rôles sur une liste partielle.
  const found = client.shard
    ? (await client.shard.broadcastEval(
        (c, ids) => ids.flatMap((id) => c.guilds.cache.get(id)?.ownerId ?? []),
        { context: guildIds },
      )).flat()
    : owners(client, guildIds);
  return [...new Set([...found, ...paid.flatMap((guild) => guild.billingOwnerId ?? [])])];
}

async function syncRoles(client: Client, guild: Guild, settings: SupportServerSettings, state: SupportServerState): Promise<void> {
  const desired = desiredRoles(settings, settings.premiumRoleId ? await premiumOwnerIds(client) : []);
  // Un rôle supprimé, au-dessus du bot ou devenu administrateur n'est plus touché.
  const usable = (roleId: string) => guild.roles.cache.get(roleId)?.editable === true && isAutoGrantableRoleId(guild, roleId);
  for (const roleId of desired.keys()) if (!usable(roleId)) desired.delete(roleId);
  const granted = Object.fromEntries(Object.entries(state.granted).filter(([roleId]) => usable(roleId)));

  const userIds = [...new Set([...[...desired.values()].flatMap((set) => [...set]), ...Object.values(granted).flat()])];
  const members = new Map<string, Set<string>>();
  for (let i = 0; i < userIds.length; i += 100) {
    const found = await guild.members.fetch({ user: userIds.slice(i, i + 100) });
    for (const member of found.values()) members.set(member.id, new Set(member.roles.cache.keys()));
  }

  const { add, remove, kept } = planRoleChanges(desired, granted, members);
  for (const { roleId, userId } of add) {
    try {
      await guild.members.addRole({ user: userId, role: roleId, reason: 'Kotbo : serveur de support' });
      if (!kept[roleId]?.includes(userId)) (kept[roleId] ??= []).push(userId);
    } catch (err) {
      logger.warn('SupportServer', `Rôle ${roleId} non donné à ${userId} :`, err);
    }
  }
  for (const { roleId, userId } of remove) {
    try {
      await guild.members.removeRole({ user: userId, role: roleId, reason: 'Kotbo : serveur de support' });
      kept[roleId] = (kept[roleId] ?? []).filter((id) => id !== userId);
    } catch (err) {
      logger.warn('SupportServer', `Rôle ${roleId} non retiré à ${userId} :`, err);
    }
  }
  state.granted = kept;
}

async function statusEmbed(client: Client, guild: Guild): Promise<EmbedBuilder> {
  const [shards, locale, maintenance] = await Promise.all([
    collectShardSnapshots(client),
    resolveGuildLocale(guild.id, guild.preferredLocale),
    prisma.botGlobalConfig.findUnique({ where: { key: 'MAINTENANCE_MODE' } }),
  ]);
  const online = shards.filter((shard) => shard.status === 'online');
  const [color, label] = maintenance?.value === 'true'
    ? [0xf59e0b, m.support_status_maintenance({}, { locale })]
    : online.length < shards.length
      ? [0xef4444, m.support_status_degraded({}, { locale })]
      : [0x22c55e, m.support_status_operational({}, { locale })];
  const ping = online.length ? Math.round(online.reduce((total, shard) => total + shard.ping, 0) / online.length) : 0;
  const servers = shards.reduce((total, shard) => total + shard.guildCount, 0);

  return new EmbedBuilder()
    .setColor(color)
    .setTitle(m.support_status_title({}, { locale }))
    .setDescription(`**${label}**\n${m.support_status_updated({ time: `<t:${Math.floor(Date.now() / 1000)}:R>` }, { locale })}`)
    .addFields(
      { name: m.support_status_shards({}, { locale }), value: `${online.length}/${shards.length}`, inline: true },
      { name: m.support_status_latency({}, { locale }), value: `${ping} ms`, inline: true },
      { name: m.support_status_servers({}, { locale }), value: String(servers), inline: true },
    );
}

/** Retrouve le message déjà publié, ou null s'il a disparu. Toute autre erreur remonte, pour ne pas publier en double. */
async function previousMessage(guild: Guild, state: SupportServerState) {
  if (!state.statusChannelId || !state.statusMessageId) return null;
  const channel = guild.channels.cache.get(state.statusChannelId);
  if (!channel?.isTextBased()) return null;
  return channel.messages.fetch(state.statusMessageId).catch((err) => {
    if (err?.code === 10008) return null;
    throw err;
  });
}

async function syncStatus(client: Client, guild: Guild, settings: SupportServerSettings, state: SupportServerState): Promise<void> {
  const channel = settings.statusChannelId ? guild.channels.cache.get(settings.statusChannelId) : null;
  const message = await previousMessage(guild, state);
  if (message && state.statusChannelId !== settings.statusChannelId) await message.delete();
  if (!channel?.isSendable()) {
    state.statusChannelId = state.statusMessageId = null;
    return;
  }
  const payload = { embeds: [await statusEmbed(client, guild)] };
  if (message && state.statusChannelId === channel.id) {
    await message.edit(payload);
    return;
  }
  state.statusMessageId = (await channel.send(payload)).id;
  state.statusChannelId = channel.id;
}

let running = false;

export async function syncSupportServer(client: Client): Promise<void> {
  if (running) return;
  running = true;
  try {
    const settings = await loadSupportServer();
    const guild = settings.guildId ? client.guilds.cache.get(settings.guildId) : null;
    if (!guild) return;
    const saved = (await readKey(SUPPORT_SERVER_STATE_KEY)) as SupportServerState | null;
    // Le registre d'un ancien serveur de support ne vaut rien sur le nouveau.
    const state = saved?.guildId === guild.id ? saved : { ...EMPTY_SUPPORT_STATE, guildId: guild.id };
    await syncRoles(client, guild, settings, state).catch((err) => logger.warn('SupportServer', 'Rôles non synchronisés :', err));
    await syncStatus(client, guild, settings, state).catch((err) => logger.warn('SupportServer', 'Statut non publié :', err));
    await writeKey(SUPPORT_SERVER_STATE_KEY, state);
  } catch (err) {
    logger.warn('SupportServer', 'Synchronisation impossible :', err);
  } finally {
    running = false;
  }
}

export function startSupportServerSync(client: Client): void {
  setInterval(() => void syncSupportServer(client), TICK_MS).unref();
}
