/**
 * Reprise des tickets laissés par un autre bot. Rien n'est créé ni déplacé sur
 * Discord : le salon existant est rattaché à un ticket Kotbo. La détection est
 * rejouée à l'import, le navigateur ne choisit que les salons.
 */
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, OverwriteType, PermissionFlagsBits,
  type Client, type ColorResolvable, type Guild, type Message, type TextChannel, type ThreadChannel,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { COLORS } from '../../utils/embeds.js';
import { logger } from '../../utils/logger.js';
import { forgetNonTicketChannel } from './ticketChannelLookup.js';
import { detectTicket, looksLikeTicket, type DetectedTicket, type ScannedMessage } from './ticketImportDetect.js';
import { buildClosedTicketButtons, listTicketPanelTypes } from './ticketService.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { generateTranscript } from './transcriptService.js';

export const SCAN_BATCH = 25;
export const IMPORT_BATCH = 5;

type Source = TextChannel | ThreadChannel;

/** Blocs `content` des composants V2 ; les libellés de boutons (`label`) sont ignorés. */
function componentTexts(node: unknown, out: string[]): void {
  if (Array.isArray(node)) {
    for (const child of node) componentTexts(child, out);
  } else if (typeof node === 'object' && node !== null) {
    const { content, components } = node as { content?: unknown; components?: unknown };
    if (typeof content === 'string') out.push(content);
    componentTexts(components, out);
  }
}

function scanMessage(message: Message): ScannedMessage {
  const parts = [message.content];
  for (const embed of message.embeds) {
    parts.push(
      embed.author?.name ?? '', embed.title ?? '', embed.description ?? '',
      ...embed.fields.map((field) => `${field.name} ${field.value}`), embed.footer?.text ?? '',
    );
  }
  componentTexts(message.components.map((component) => component.toJSON()), parts);
  return {
    authorId: message.author.id,
    bot: message.author.bot || !!message.webhookId,
    at: message.createdAt,
    text: parts.filter(Boolean).join('\n'),
    mentions: [...message.mentions.users.values()].filter((user) => !user.bot).map((user) => user.id),
  };
}

/** Catégorie d'un salon, salon parent d'un fil. */
const parentName = (channel: Source) => channel.parent?.name ?? null;
const parentCategoryId = (channel: Source) => (channel.isThread() ? channel.parent?.parentId : channel.parentId) ?? null;
const topicOf = (channel: Source) => ('topic' in channel ? channel.topic : null);

/** Salons et fils qu'aucun ticket Kotbo n'occupe et qui peuvent venir d'un autre bot. */
async function listCandidates(guild: Guild, categoryIds: string[]): Promise<Source[]> {
  const [config, known, channels] = await Promise.all([
    prisma.guild.findUnique({
      where: { id: guild.id },
      select: { ticketChannelId: true, ticketLogChannelId: true, ticketDmRelayChannelId: true, ticketApprovalChannelId: true },
    }),
    prisma.ticket.findMany({
      where: { guildId: guild.id, OR: [{ channelId: { not: null } }, { threadId: { not: null } }] },
      select: { channelId: true, threadId: true },
    }),
    guild.channels.fetch(),
  ]);
  const taken = new Set<string | null | undefined>([
    ...Object.values(config ?? {}),
    ...known.flatMap((ticket) => [ticket.channelId, ticket.threadId]),
  ]);

  const texts = [...channels.values()].filter((c): c is TextChannel => c?.type === ChannelType.GuildText);
  const threads = new Map<string, ThreadChannel>();
  const active = await guild.channels.fetchActiveThreads().catch(() => null);
  for (const thread of active?.threads.values() ?? []) threads.set(thread.id, thread);

  for (const parent of texts) {
    const chosen = !!parent.parentId && categoryIds.includes(parent.parentId);
    if (!chosen && !looksLikeTicket(parent.name, parent.parent?.name ?? null, parent.topic)) continue;
    for (const type of ['private', 'public'] as const) {
      // shortcut: les 100 fils archivés les plus récents par salon ; paginer avec `before` si un serveur en a plus.
      const archived = await parent.threads.fetchArchived({ type, limit: 100 }).catch(() => null);
      for (const thread of archived?.threads.values() ?? []) threads.set(thread.id, thread);
    }
  }

  return [...texts, ...threads.values()]
    .filter((channel) => !taken.has(channel.id))
    .filter((channel) => {
      if (categoryIds.length > 0) return categoryIds.includes(parentCategoryId(channel) ?? '');
      // Un fil porte rarement « ticket » dans son nom : son salon parent le dit.
      return looksLikeTicket(channel.name, parentName(channel), topicOf(channel));
    })
    // Ordre stable d'un lot à l'autre.
    .sort((a, b) => a.id.localeCompare(b.id));
}

async function inspect(guild: Guild, channel: Source, forced: boolean): Promise<DetectedTicket | null> {
  const [oldest, newest] = await Promise.all([
    channel.messages.fetch({ limit: 20, after: '0' }),
    channel.messages.fetch({ limit: 50 }),
  ]);
  const chronological = (messages: typeof oldest) =>
    [...messages.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const first = chronological(oldest);
  const firstIds = new Set(first.map((message) => message.id));
  const last = chronological(newest).filter((message) => !firstIds.has(message.id));
  const all = [...first, ...last];

  const excludedIds = new Set<string>([
    guild.id,
    ...guild.channels.cache.keys(),
    ...guild.roles.cache.keys(),
    ...all.flatMap((message) => [
      ...(message.author.bot ? [message.author.id] : []),
      ...message.mentions.users.filter((user) => user.bot).keys(),
    ]),
  ]);

  const memberOverwrites = channel.isThread()
    ? []
    : [...(channel as TextChannel).permissionOverwrites.cache.values()]
      .filter((o) => o.type === OverwriteType.Member && o.allow.has(PermissionFlagsBits.ViewChannel))
      .map((o) => o.id)
      .filter((id) => !excludedIds.has(id) && !guild.members.cache.get(id)?.user.bot);

  return detectTicket({
    name: channel.name,
    categoryName: parentName(channel),
    topic: topicOf(channel),
    archived: channel.isThread() && !!(channel.archived || channel.locked),
    memberOverwrites,
    first: first.map(scanMessage),
    last: last.map(scanMessage),
    excludedIds,
  }, forced);
}

export async function scanForeignTickets(client: Client, guildId: string, categoryIds: string[], offset: number) {
  const guild = await client.guilds.fetch(guildId);
  const channels = await listCandidates(guild, categoryIds);
  const batch = channels.slice(offset, offset + SCAN_BATCH);
  const candidates = [];
  let unreadable = 0;

  for (const channel of batch) {
    try {
      const found = await inspect(guild, channel, categoryIds.length > 0);
      if (!found) continue;
      const opener = await client.users.fetch(found.openerId).catch(() => null);
      if (!opener || opener.bot) continue;
      const bot = found.botId ? await client.users.fetch(found.botId).catch(() => null) : null;
      candidates.push({
        channelId: channel.id,
        channelName: channel.name,
        categoryName: parentName(channel),
        status: found.status,
        openerId: found.openerId,
        openerName: opener.username,
        openerSource: found.openerSource,
        botName: bot?.username ?? null,
        confident: found.confident,
        createdAt: channel.createdAt?.toISOString() ?? null,
      });
    } catch (err) {
      unreadable += 1;
      logger.warn('TicketImport', `Salon ${channel.id} illisible : ${String(err)}`);
    }
  }

  const next = offset + batch.length;
  return { candidates, unreadable, total: channels.length, nextOffset: next < channels.length ? next : null };
}

export interface ImportOptions {
  channelIds: string[];
  categoryIds: string[];
  /** Pose les boutons Kotbo dans les salons importés. */
  postPanel: boolean;
  /** Archive une transcription des tickets déjà fermés. */
  transcripts: boolean;
}

export async function importForeignTickets(client: Client, guildId: string, options: ImportOptions) {
  const guild = await client.guilds.fetch(guildId);
  const config = await prisma.guild.findUniqueOrThrow({ where: { id: guildId } });
  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
  const types = listTicketPanelTypes(config as unknown as Record<string, unknown>, locale);
  // La même liste qu'à l'aperçu : un identifiant venu d'ailleurs, ou déjà repris, n'y est pas.
  const allowed = new Map((await listCandidates(guild, options.categoryIds)).map((c) => [c.id, c]));

  let imported = 0;
  const failed: string[] = [];

  for (const channelId of options.channelIds.slice(0, IMPORT_BATCH)) {
    const channel = allowed.get(channelId);
    try {
      const found = channel ? await inspect(guild, channel, options.categoryIds.length > 0) : null;
      const opener = found ? await client.users.fetch(found.openerId).catch(() => null) : null;
      if (!channel || !found || !opener || opener.bot) {
        failed.push(channelId);
        continue;
      }

      const categoryName = parentName(channel);
      const categoryId = parentCategoryId(channel);
      const type = types.find((t) => t.categoryId && t.categoryId === categoryId);
      const [claimer, closer] = await Promise.all(
        [found.claimedById, found.closedById].map((id) => (id ? client.users.fetch(id).catch(() => null) : null)),
      );
      const isClosed = found.status === 'CLOSED';
      const bot = found.botId ? await client.users.fetch(found.botId).catch(() => null) : null;

      let transcriptId: string | null = null;
      if (isClosed && options.transcripts) {
        // Une transcription manquée ne bloque pas la reprise : le salon reste en place.
        transcriptId = await generateTranscript(channel as TextChannel, undefined, 'ticket').then((t) => t.id).catch((err) => {
          logger.warn('TicketImport', `Transcription impossible pour ${channel.id} : ${String(err)}`);
          return null;
        });
      }

      const ticket = await prisma.ticket.create({
        data: {
          guildId,
          mode: channel.isThread() ? 'THREAD' : 'CHANNEL',
          channelId: channel.isThread() ? null : channel.id,
          threadId: channel.isThread() ? channel.id : null,
          ticketTypeId: type?.id ?? null,
          ticketTypeLabel: type?.label ?? categoryName?.slice(0, 80) ?? null,
          staffRoleId: type?.staffRoleId ?? config.ticketStaffRoleId,
          categoryId: channel.isThread() ? null : categoryId,
          userId: opener.id,
          username: opener.username,
          reason: `Import ${bot?.username ?? channel.name}`.slice(0, 200),
          description: found.description || channel.name,
          status: found.status === 'CLAIMED' && !claimer ? 'OPEN' : found.status,
          claimedById: claimer?.id ?? null,
          claimedByName: claimer?.username ?? null,
          closedById: closer?.id ?? null,
          closedByName: closer?.username ?? null,
          closedAt: found.closedAt,
          transcriptId,
          createdAt: channel.createdAt ?? undefined,
          firstResponseAt: found.firstResponseAt,
          firstResponderId: found.firstResponderId,
          lastMemberMessageAt: found.lastMemberMessageAt,
          lastStaffMessageAt: found.lastStaffMessageAt,
          // Sans ces deux marques, chaque vieux ticket importé déclencherait une relance aussitôt.
          inactivityAlertSent: true,
          staffReminderSentAt: new Date(),
          tags: ['import'],
        },
      });
      forgetNonTicketChannel(channel.id);
      imported += 1;

      // Écrire dans un fil archivé le rouvrirait.
      if (options.postPanel && !(channel.isThread() && (channel.archived || channel.locked))) {
        const buttons = isClosed
          ? buildClosedTicketButtons(ticket, locale)
          : [
            new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(m.y3_ticket_btn_claim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️'),
            new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
            new ButtonBuilder().setCustomId(`ticket:macros:${ticket.id}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
            new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒'),
          ];
        await channel.send({
          embeds: [
            new EmbedBuilder()
              .setTitle(m.tkimport_title({}, { locale }))
              .setDescription(m.tkimport_desc({ user: opener.id }, { locale }))
              .setColor(COLORS.primary as ColorResolvable)
              .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` }),
          ],
          components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)],
          allowedMentions: { parse: [] },
        }).catch((err) => logger.warn('TicketImport', `Boutons non posés dans ${channel.id} : ${String(err)}`));
      }
    } catch (err) {
      logger.error('TicketImport', `Import du salon ${channelId} impossible :`, err);
      failed.push(channelId);
    }
  }

  return { imported, failed };
}
