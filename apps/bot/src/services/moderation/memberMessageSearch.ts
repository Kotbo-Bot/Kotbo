/**
 * Recherche Discord des messages d'un membre, bornée aux salons que la personne
 * du dashboard peut lire : la recherche est faite par le bot, qui en voit plus.
 */
import {
  ChannelType,
  DiscordjsError,
  DiscordjsErrorCodes,
  PermissionFlagsBits,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
} from 'discord.js';

export const SEARCH_PAGE_SIZE = 25;
const MAX_CHANNEL_IDS = 500; // limites de l'API Discord
const MAX_OFFSET = 9975;

/** `member` peut-il lire ce salon ? Refus par défaut. */
export async function canReadChannel(channel: GuildBasedChannel | null | undefined, member: GuildMember): Promise<boolean> {
  if (!channel) return false;
  const permissions = channel.permissionsFor(member);
  const needed: bigint[] = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory];
  if (channel.isVoiceBased()) needed.push(PermissionFlagsBits.Connect);
  if (!permissions?.has(needed)) return false;
  // Un fil privé ne suit pas les droits du salon parent : il faut en être, ou gérer les fils.
  if (channel.type !== ChannelType.PrivateThread || permissions.has(PermissionFlagsBits.ManageThreads)) return true;
  return channel.members.fetch(member.id).then(() => true, () => false);
}

/**
 * Salons à passer à la recherche ; `undefined` pour un administrateur Discord,
 * qui lit tout. Filtrer en amont : sinon le nombre de pages trahirait ce que
 * contiennent les salons cachés.
 * shortcut: les fils archivés ne sont pas en cache, un non-administrateur ne les
 * retrouve que si Discord les rattache au salon parent ; les lister au besoin.
 */
async function readableChannelIds(guild: Guild, member: GuildMember): Promise<string[] | undefined> {
  if (member.permissions.has(PermissionFlagsBits.Administrator)) return undefined;
  const bot = guild.members.me ?? await guild.members.fetchMe();
  const ids: string[] = [];
  // Les fils en dernier : ce sont eux que la limite doit couper.
  const channels = [...guild.channels.cache.values()].sort((a, b) => Number(a.isThread()) - Number(b.isThread()));
  for (const channel of channels) {
    if (channel.type === ChannelType.GuildCategory) continue;
    if (await canReadChannel(channel, member) && await canReadChannel(channel, bot)) ids.push(channel.id);
    if (ids.length === MAX_CHANNEL_IDS) break;
  }
  return ids;
}

export async function searchMemberMessages(
  guild: Guild,
  requesterId: string,
  authorId: string,
  { content, offset = 0 }: { content?: string; offset?: number } = {},
) {
  const empty = { indexing: false, results: [], nextOffset: null };
  // Hors du serveur (admin global compris), on ne peut lire aucun salon.
  const member = await guild.members.fetch(requesterId).catch(() => null);
  if (!member) return empty;
  const channelIds = await readableChannelIds(guild, member);
  // Une liste vide vaudrait « tous les salons » pour Discord.
  if (channelIds?.length === 0) return empty;

  const from = Math.min(Math.max(Math.trunc(offset) || 0, 0), MAX_OFFSET);
  let found;
  try {
    found = await guild.searchMessages({
      authorIds: [authorId],
      content: content || undefined,
      channelIds,
      includeNsfw: true,
      limit: SEARCH_PAGE_SIZE,
      offset: from,
      cache: false,
      retryIfIndexNotYetAvailable: false,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    if (err instanceof DiscordjsError && err.code === DiscordjsErrorCodes.SearchIndexNotYetAvailable) {
      return { ...empty, indexing: true };
    }
    throw err;
  }

  // Seconde vérification sur chaque résultat : fils renvoyés sous leur salon parent.
  const results = [];
  for (const message of found.messages.values()) {
    const channel = found.threads.get(message.channelId) ?? guild.channels.cache.get(message.channelId);
    if (message.author.id !== authorId || !channel || !await canReadChannel(channel, member)) continue;
    results.push({
      id: message.id,
      channelId: channel.id,
      channelName: channel.name,
      createdAt: message.createdAt.toISOString(),
      content: message.content,
      attachments: message.attachments.size,
      url: `https://discord.com/channels/${guild.id}/${channel.id}/${message.id}`,
    });
  }
  const next = from + SEARCH_PAGE_SIZE;
  return { indexing: false, results, nextOffset: next < found.totalResults && next <= MAX_OFFSET ? next : null };
}
