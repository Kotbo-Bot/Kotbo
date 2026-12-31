/** Classements de l'image de statistiques du serveur (façon « Top Statistics »). */
import { ChannelType, OverwriteType, PermissionFlagsBits, type Guild, type GuildBasedChannel } from 'discord.js';
import prisma from '../../utils/db.js';
import { getMemberIdentities } from '../moderation/memberIdentityService.js';
import { formatVoice, type ServerTops, type StatImageLocale } from '../core/imageService.js';

/** Règles « Voir le salon » d'un salon, pour comparer les audiences. */
function viewSignature(channel: GuildBasedChannel): string {
  if (!('permissionOverwrites' in channel)) return '';
  const view = PermissionFlagsBits.ViewChannel;
  return [...channel.permissionOverwrites.cache.values()]
    .filter((o) => o.allow.has(view) || o.deny.has(view))
    .map((o) => `${o.type === OverwriteType.Role ? 'r' : 'm'}${o.id}:${o.allow.has(view) ? 1 : 0}`)
    .sort()
    .join(',');
}

/**
 * L'image est publique : un salon n'y figure que s'il est ouvert à tous ou a la
 * même audience que celui où la commande est lancée (pas de fuite d'un salon staff).
 */
function isListable(guild: Guild, channelId: string, currentChannelId: string): boolean {
  const listed = guild.channels.cache.get(channelId);
  if (!listed) return false;
  if (listed.type === ChannelType.PrivateThread) return channelId === currentChannelId;
  // Un fil n'a pas de règles à lui : son audience est celle de son salon.
  const audienceOf = (channel: GuildBasedChannel | undefined) => (channel?.isThread() ? channel.parent : channel);
  const channel = audienceOf(listed);
  if (!channel) return false;
  if (channel.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel)) return true;
  const current = audienceOf(guild.channels.cache.get(currentChannelId));
  return Boolean(current) && viewSignature(channel) === viewSignature(current!);
}

export async function getServerTops(guild: Guild, sinceKey: string, currentChannelId: string, locale: StatImageLocale): Promise<ServerTops> {
  const where = { guildId: guild.id, dateKey: { gte: sinceKey } };
  const [byMessages, byVoice, channelMessages, channelVoice, emojis] = await Promise.all([
    prisma.memberDailyStat.groupBy({ by: ['userId'], where, _sum: { messagesCount: true }, orderBy: { _sum: { messagesCount: 'desc' } }, take: 3 }),
    prisma.memberDailyStat.groupBy({ by: ['userId'], where, _sum: { voiceMinutes: true }, orderBy: { _sum: { voiceMinutes: 'desc' } }, take: 3 }),
    prisma.channelDailyStat.groupBy({ by: ['channelId'], where, _sum: { messagesCount: true }, orderBy: { _sum: { messagesCount: 'desc' } } }),
    prisma.channelDailyStat.groupBy({ by: ['channelId'], where, _sum: { voiceMinutes: true }, orderBy: { _sum: { voiceMinutes: 'desc' } } }),
    prisma.contentItemDailyStat.groupBy({
      by: ['key'],
      // Chaque usage est écrit deux fois, par salon et par membre : on ne lit que les lignes par salon.
      where: { ...where, userId: '', kind: { in: ['emoji_guild', 'reaction_guild'] } },
      _sum: { count: true },
      orderBy: { _sum: { count: 'desc' } },
      take: 20,
    }),
  ]);

  const identities = await getMemberIdentities(guild.client, guild.id, [...byMessages, ...byVoice].map((r) => r.userId));
  const member = (userId: string, value: string) => ({
    label: identities.get(userId)?.displayName ?? userId,
    avatarUrl: identities.get(userId)?.avatarUrl ?? '',
    value,
  });
  const channels = (rows: { channelId: string; total: number }[], format: (n: number) => string) =>
    rows
      .filter((r) => r.total > 0 && isListable(guild, r.channelId, currentChannelId))
      .slice(0, 3)
      .map((r, _, list) => ({ label: `#${guild.channels.cache.get(r.channelId)!.name}`, value: format(r.total), progress: r.total / list[0]!.total }));
  const count = (n: number) => n.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-US');

  return {
    messageMembers: byMessages.filter((r) => (r._sum.messagesCount ?? 0) > 0).map((r) => member(r.userId, count(r._sum.messagesCount!))),
    voiceMembers: byVoice.filter((r) => (r._sum.voiceMinutes ?? 0) > 0).map((r) => member(r.userId, formatVoice(r._sum.voiceMinutes!))),
    messageChannels: channels(channelMessages.map((r) => ({ channelId: r.channelId, total: r._sum.messagesCount ?? 0 })), count),
    voiceChannels: channels(channelVoice.map((r) => ({ channelId: r.channelId, total: r._sum.voiceMinutes ?? 0 })), formatVoice),
    emojis: emojis
      .flatMap((r) => {
        const emoji = guild.emojis.cache.get(r.key);
        return emoji ? [{ label: emoji.name ?? r.key, avatarUrl: emoji.imageURL({ extension: 'png', size: 64 }), value: count(r._sum.count ?? 0) }] : [];
      })
      .slice(0, 3),
  };
}
