import type { NewsChannel } from 'discord.js';
import { type TextChannel, type Message, type Guild, type Embed } from 'discord.js';
import type { MessageLog, Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { buildTranscriptData } from './transcriptData.js';
import { beginTicketArchive } from './ticketTranscriptStorageService.js';
import * as m from '../../lib/paraglide/messages.js';
import { normalizeLocale, type BotLocale } from '../../utils/i18n.js';

export interface ParsedTranscriptEmbed {
  color: string | null;
  authorName: string | null;
  authorIconUrl: string | null;
  authorUrl: string | null;
  title: string | null;
  url: string | null;
  description: string | null;
  fields: { name: string; value: string; inline: boolean }[];
  thumbnailUrl: string | null;
  imageUrl: string | null;
  footerText: string | null;
  footerIconUrl: string | null;
}

export interface ParsedTranscriptMessage {
  avatarUrl: string;
  username: string;
  isBot: boolean;
  /** Horodatage tel qu'affiché à la capture (« 16 juil. 2022, 09:14 » dans l'historique). */
  timestamp: string;
  /** Date du message en ISO 8601, `null` si illisible. */
  createdAt: string | null;
  content: string;
  embeds: ParsedTranscriptEmbed[];
  imageUrls: string[];
}

function unescapeHtml(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'");
}

function stripHtmlTags(html: string): string {
  return html
    .replace(/<span class="mention">(@[^<]*)<\/span>/g, '$1')
    .replace(/<span class="mention">(#[^<]*)<\/span>/g, '$1')
    .replace(/<code class="inline-code">([^<]*)<\/code>/g, '`$1`')
    .replace(/<pre><code[^>]*>([\s\S]*?)<\/code><\/pre>/g, '```\n$1```')
    .replace(/<strong>(.*?)<\/strong>/g, '**$1**')
    .replace(/<em>(.*?)<\/em>/g, '*$1*')
    .replace(/<u>(.*?)<\/u>/g, '__$1__')
    .replace(/<del>(.*?)<\/del>/g, '~~$1~~')
    .replace(/<a[^>]*href="([^"]*)"[^>]*>[^<]*<\/a>/g, '$1')
    .replace(/<img[^>]*class="discord-emoji"[^>]*alt="([^"]*)"[^>]*\/?>/g, '$1')
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();
}

/**
 * Texte d'un conteneur Components V2 tel que l'écrivait l'ancien générateur :
 * blocs `v2-text` (titres `v2-heading v2-hN`, sous-texte `v2-subtext`) dans
 * l'embed, sans `discord-embed-description`. Rendu en Markdown Discord.
 */
function parseV2TextFromHtml(embedHtml: string): string | null {
  const blocks = [...embedHtml.matchAll(/<div class="v2-text">([\s\S]*?)<\/div>/g)].map((match) => {
    const markdown = match[1]
      .replace(/<span class="v2-heading v2-h(\d)">([\s\S]*?)<\/span>/g, (_, level: string, text: string) => `${'#'.repeat(Number(level))} ${text}`)
      .replace(/<span class="v2-subtext">([\s\S]*?)<\/span>/g, '-# $1');
    return unescapeHtml(stripHtmlTags(markdown));
  });
  const text = blocks.filter(Boolean).join('\n\n');
  return text || null;
}

function parseEmbedFromHtml(embedHtml: string): ParsedTranscriptEmbed {
  const colorMatch = embedHtml.match(/border-left-color:\s*([^"]+)/);

  const authorIconMatch = embedHtml.match(/<img class="discord-embed-author-icon" src="([^"]*?)"/);
  const authorLinkMatch = embedHtml.match(/<a class="discord-embed-author-link" href="([^"]*?)"[^>]*>([^<]*)<\/a>/);
  const authorSpanMatch = !authorLinkMatch ? embedHtml.match(/<div class="discord-embed-author">[^]*?<span>([^<]*)<\/span>/) : null;

  const titleLinkMatch = embedHtml.match(/<div class="discord-embed-title">\s*<a href="([^"]*?)"[^>]*>([^<]*)<\/a>/);
  const titlePlainMatch = !titleLinkMatch ? embedHtml.match(/<div class="discord-embed-title">\s*([^<]+)/) : null;

  const descMatch = embedHtml.match(/<div class="discord-embed-description">([\s\S]*?)<\/div>/);

  const fields: { name: string; value: string; inline: boolean }[] = [];
  const fieldRegex = /<div class="discord-embed-field\s*(inline)?\s*">\s*<div class="discord-embed-field-name">([^<]*)<\/div>\s*<div class="discord-embed-field-value">([\s\S]*?)<\/div>/g;
  let fieldMatch;
  while ((fieldMatch = fieldRegex.exec(embedHtml)) !== null) {
    fields.push({
      name: unescapeHtml(fieldMatch[2]),
      value: unescapeHtml(stripHtmlTags(fieldMatch[3])),
      inline: !!fieldMatch[1]
    });
  }

  const thumbnailMatch = embedHtml.match(/<img class="discord-embed-thumbnail" src="([^"]*?)"/);
  const imageMatch = embedHtml.match(/<img class="discord-embed-image" src="([^"]*?)"/);
  const footerTextMatch = embedHtml.match(/<span class="discord-embed-footer-text">\s*([\s\S]*?)\s*<\/span>/);
  const footerIconMatch = embedHtml.match(/<img class="discord-embed-footer-icon" src="([^"]*?)"/);

  return {
    color: colorMatch ? colorMatch[1].trim() : null,
    authorName: authorLinkMatch ? unescapeHtml(authorLinkMatch[2]) : (authorSpanMatch ? unescapeHtml(authorSpanMatch[1]) : null),
    authorIconUrl: authorIconMatch ? authorIconMatch[1] : null,
    authorUrl: authorLinkMatch ? authorLinkMatch[1] : null,
    title: titleLinkMatch ? unescapeHtml(titleLinkMatch[2]) : (titlePlainMatch ? unescapeHtml(titlePlainMatch[1].trim()) : null),
    url: titleLinkMatch ? titleLinkMatch[1] : null,
    description: descMatch ? unescapeHtml(stripHtmlTags(descMatch[1])) : parseV2TextFromHtml(embedHtml),
    fields,
    thumbnailUrl: thumbnailMatch ? thumbnailMatch[1] : null,
    imageUrl: imageMatch ? imageMatch[1] : null,
    footerText: footerTextMatch ? unescapeHtml(footerTextMatch[1].replace(/\s*•\s*.*$/, '').trim()) : null,
    footerIconUrl: footerIconMatch ? footerIconMatch[1] : null,
  };
}

/**
 * Les transcriptions générées avant le correctif posaient un fond bleu sous
 * chaque avatar, visible à travers les avatars transparents (celui de Kotbo
 * en tête). Le HTML étant stocké tel quel, on retire ce fond au service.
 */
export function stripLegacyAvatarBackground(html: string): string {
  return html.replace(/(\.avatar\s*\{[^}]*?)background-color:\s*#5865F2;\s*/i, '$1');
}

const FRENCH_MONTHS: Record<string, number> = {
  janv: 0, 'févr': 1, mars: 2, avr: 3, mai: 4, juin: 5, juil: 6, 'août': 7, sept: 8, oct: 9, nov: 10, 'déc': 11,
};

/**
 * Date d'une transcription historique, écrite par `Intl.DateTimeFormat('fr-FR')`
 * (« 16 juil. 2022, 09:14 » ou « 16 juil. 2022 à 09:14 ») : `new Date()` ne la
 * lit pas. Le serveur tournait en UTC, l'heure est donc lue en UTC.
 */
export function parseLegacyTimestamp(value: string): string | null {
  const match = value.trim().match(/^(\d{1,2})\s+([a-zéû]+)\.?\s+(\d{4})(?:,|\s+à)?\s+(\d{1,2}):(\d{2})$/i);
  if (!match) return null;
  const month = FRENCH_MONTHS[match[2].toLowerCase()];
  if (month === undefined) return null;
  const date = new Date(Date.UTC(Number(match[3]), month, Number(match[1]), Number(match[4]), Number(match[5])));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function parseTranscriptHtml(html: string): ParsedTranscriptMessage[] {
  const messages: ParsedTranscriptMessage[] = [];

  // Split on message-group boundaries to get each message block
  const blocks = html.split(/<div class="message-group">/);
  blocks.shift(); // remove content before first message

  for (const rawBlock of blocks) {
    // Re-add the opening tag for consistency
    const block = `<div class="message-group">${rawBlock}`;

    const avatarMatch = block.match(/<img class="avatar" src="([^"]*?)"/);
    const usernameMatch = block.match(/<span class="username"[^>]*>([^<]*)<\/span>/);
    const isBotMatch = block.match(/<span class="bot-tag">BOT<\/span>/);
    const timestampMatch = block.match(/<span class="timestamp">([^<]*)<\/span>/);
    const textMatch = block.match(/<div class="message-text">([\s\S]*?)<\/div>/);

    if (!usernameMatch) continue;

    const rawContent = textMatch ? stripHtmlTags(textMatch[1]) : '';
    const content = unescapeHtml(rawContent);

    // Extract embeds
    const embeds: ParsedTranscriptEmbed[] = [];
    const embedRegex = /<div class="discord-embed"[\s\S]*?(?=<div class="discord-embed"|<div class="message-group">|<div class="reactions-list">|$)/g;
    let embedMatch;
    while ((embedMatch = embedRegex.exec(block)) !== null) {
      embeds.push(parseEmbedFromHtml(embedMatch[0]));
    }

    // Extract standalone images (attachments)
    const imageUrls: string[] = [];
    const imgRegex = /<img src="([^"]*?)" class="discord-img"/g;
    let imgMatch;
    while ((imgMatch = imgRegex.exec(block)) !== null) {
      imageUrls.push(imgMatch[1]);
    }

    messages.push({
      avatarUrl: avatarMatch ? avatarMatch[1] : '',
      username: unescapeHtml(usernameMatch[1]),
      isBot: !!isBotMatch,
      timestamp: timestampMatch ? timestampMatch[1] : '',
      createdAt: timestampMatch ? parseLegacyTimestamp(timestampMatch[1]) : null,
      content,
      embeds,
      imageUrls
    });
  }

  return messages;
}

/**
 * Resolves Discord mentions (<@id>, <#id>, <@&id>) in raw (non-escaped) message
 * text into plain readable text (@Pseudo, #salon, @Rôle) - no HTML produced.
 * Used by API responses that are rendered client-side without {@html}.
 */
export function resolveMentionsToText(text: string, guild?: Guild, locale?: BotLocale): string {
  const loc: BotLocale = locale ?? normalizeLocale(guild?.preferredLocale) ?? 'fr';
  if (!guild) {
    return text
      .replace(/<@!?(\d+)>/g, `@${m.x6_transcript_user({}, { locale: loc })}`)
      .replace(/<#(\d+)>/g, `#${m.x6_transcript_channel({}, { locale: loc })}`)
      .replace(/<@&(\d+)>/g, `@${m.x6_transcript_role({}, { locale: loc })}`);
  }

  return text
    .replace(/<@!?(\d+)>/g, (_, id) => {
      const member = guild.members.cache.get(id);
      const user = guild.client.users.cache.get(id);
      return `@${member?.displayName || user?.username || m.x6_transcript_unknown_user({}, { locale: loc })}`;
    })
    .replace(/<#(\d+)>/g, (_, id) => `#${guild.channels.cache.get(id)?.name || m.x6_transcript_unknown_channel({}, { locale: loc })}`)
    .replace(/<@&(\d+)>/g, (_, id) => `@${guild.roles.cache.get(id)?.name || m.x6_transcript_unknown_role({}, { locale: loc })}`);
}

/**
 * Builds a plain-data representation of a Discord embed (no HTML), suitable
 * for client-side Svelte rendering without {@html}.
 */
export function embedToApiShape(embed: Embed, guild?: Guild): ParsedTranscriptEmbed {
  return {
    color: embed.hexColor,
    authorName: embed.author?.name ?? null,
    authorIconUrl: embed.author?.iconURL ?? null,
    authorUrl: embed.author?.url ?? null,
    title: embed.title,
    url: embed.url,
    description: embed.description ? resolveMentionsToText(embed.description, guild) : null,
    fields: (embed.fields ?? []).map((f) => ({
      name: f.name,
      value: resolveMentionsToText(f.value, guild),
      inline: f.inline ?? false,
    })),
    thumbnailUrl: embed.thumbnail?.url ?? null,
    imageUrl: embed.image?.url ?? null,
    footerText: embed.footer?.text ?? null,
    footerIconUrl: embed.footer?.iconURL ?? null,
  };
}

/** Transcrit l'historique d'un salon (ou la part que `keep` retient) et l'enregistre en base. */
export async function generateTranscript(
  channel: TextChannel,
  keep?: (message: Message) => boolean,
  kind: 'messages' | 'ticket' = 'messages',
): Promise<{ id: string; url: string; count: number }> {
  logger.info('Transcript', `Génération de la transcription pour #${channel.name} (${channel.id})...`);
  
  // 1. Fetch ALL messages in chronological order
  const allMessages: Message[] = [];
  let lastId: string | undefined;

  for (;;) {
    const options = { limit: 100, before: lastId };
    const messages = await channel.messages.fetch(options);
    if (messages.size === 0) break;
    allMessages.push(...messages.values());
    lastId = messages.last()?.id;
  }

  // Reverse so they are in chronological order (oldest to newest)
  allMessages.reverse();

  return generateTranscriptFromMessages(channel, keep ? allMessages.filter(keep) : allMessages, [], kind);
}

/**
 * Enregistre la transcription JSON (`TranscriptDataV1`) d'une suite de
 * messages, dans l'ordre donné, complétée des messages supprimés relus dans
 * le journal (`deletedLogs`, triés avec les autres). Les transcriptions HTML
 * historiques restent lisibles via `parseTranscriptHtml`.
 */
export async function generateTranscriptFromMessages(
  channel: TextChannel | NewsChannel,
  allMessages: Message[],
  deletedLogs: MessageLog[] = [],
  kind: 'messages' | 'ticket' = 'messages',
): Promise<{ id: string; url: string; count: number }> {
  const data = await buildTranscriptData(channel, allMessages, deletedLogs);
  const totalCount = data.messages.length;
  const firstMsg = allMessages[0];
  const lastMsg = allMessages[allMessages.length - 1];

  const transcript = await prisma.transcript.create({
    data: {
      guildId: channel.guild.id,
      channelId: channel.id,
      channelName: channel.name,
      format: 'json',
      kind,
      data: data as unknown as Prisma.InputJsonValue,
      messageCount: totalCount,
      startMessageId: firstMsg?.id || null,
      endMessageId: lastMsg?.id || null,
      startTime: data.messages.length ? new Date(data.messages[0].timestamp) : null,
      endTime: data.messages.length ? new Date(data.messages[data.messages.length - 1].timestamp) : null,
    },
  });

  // Copie chez le serveur : le ticket s'identifie par son salon, que la fermeture vide dès le retour d'ici.
  const archive = await beginTicketArchive(channel.guild.id, channel.id).catch(() => null);
  if (archive) void archive.upload(transcript.id, data, transcript.createdAt);

  logger.success('Transcript', `Transcription générée pour #${channel.name} (${totalCount} messages) : ID ${transcript.id}`);
  return { id: transcript.id, url: `/transcripts/${transcript.id}`, count: totalCount };
}
