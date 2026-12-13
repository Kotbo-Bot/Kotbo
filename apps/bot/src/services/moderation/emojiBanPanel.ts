/**
 * emojiBanPanel.ts - Panneau « Interdire des emojis / stickers » du clic droit.
 *
 * Étape 1 : liste des emojis (natifs et personnalisés), stickers et serveurs
 * d'origine du message, choix multiple de ce qu'il faut interdire.
 * Étape 2 : une sanction par élément choisi, un élément à la fois.
 *
 * L'état du panneau vit en mémoire 15 min (jeton dans le customId) : il est
 * éphémère et propre à celui qui l'a ouvert.
 */

import { randomBytes } from 'node:crypto';
import { PermissionFlagsBits, StringSelectMenuBuilder, type Message, type StringSelectMenuInteraction } from 'discord.js';
import { actionRow, separator, v2Message } from '@arcscord/components';
import { kotboContainer, truncate } from '../../utils/embeds.js';
import { logger } from '../../utils/logger.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import prisma from '../../utils/db.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import { autoSanctionLabel, type AutoSanction } from './autoSanction.js';
import {
  customEmojiUrl,
  emojiSourceGuildId,
  extractCustomEmojis,
  extractUnicodeEmojis,
  isPublicGuildRecord,
  stickerSourceGuildId,
  upsertEmojiBan,
  type EmojiBanKind,
} from './emojiBanService.js';

const SESSION_TTL_MS = 15 * 60_000;
export const EMOJI_BAN_PERMISSION = PermissionFlagsBits.ManageGuild;

type Item = { kind: EmojiBanKind; key: string; name: string; iconUrl: string | null; display: string };
type Session = {
  guildId: string;
  locale: BotLocale;
  invokerId: string;
  items: Item[];
  queue: number[];
  results: string[];
  at: number;
};

const sessions = new Map<string, Session>();

function newSession(session: Omit<Session, 'at'>): string {
  for (const [token, s] of sessions) if (Date.now() - s.at > SESSION_TTL_MS) sessions.delete(token);
  const token = randomBytes(6).toString('hex');
  sessions.set(token, { ...session, at: Date.now() });
  return token;
}

/** Sanctions proposées : action + durée en minutes. */
function presets(locale: BotLocale): { value: string; action: AutoSanction; durationMin: number | null; label: string }[] {
  const o = { locale };
  return [
    { value: 'DELETE', action: 'DELETE', durationMin: null, label: m.x7_emojiban_preset_delete({}, o) },
    { value: 'WARN', action: 'WARN', durationMin: null, label: m.x7_emojiban_preset_warn({}, o) },
    { value: 'TIMEOUT:10', action: 'TIMEOUT', durationMin: 10, label: m.x7_emojiban_preset_timeout_10m({}, o) },
    { value: 'TIMEOUT:60', action: 'TIMEOUT', durationMin: 60, label: m.x7_emojiban_preset_timeout_1h({}, o) },
    { value: 'TIMEOUT:1440', action: 'TIMEOUT', durationMin: 1440, label: m.x7_emojiban_preset_timeout_1d({}, o) },
    { value: 'JAIL', action: 'JAIL', durationMin: null, label: m.x7_emojiban_preset_jail({}, o) },
    { value: 'KICK', action: 'KICK', durationMin: null, label: m.x7_emojiban_preset_kick({}, o) },
    { value: 'SOFTBAN', action: 'SOFTBAN', durationMin: null, label: m.x7_emojiban_preset_softban({}, o) },
    { value: 'BAN', action: 'BAN', durationMin: null, label: m.x7_emojiban_preset_ban({}, o) },
  ];
}

async function collectItems(message: Message<true>, locale: BotLocale): Promise<Item[]> {
  const o = { locale };
  const items: Item[] = [];
  const sources = new Map<string, number>();
  const addSource = (guildId: string | null) => {
    if (!guildId || guildId === message.guildId) return;
    sources.set(guildId, (sources.get(guildId) ?? 0) + 1);
  };

  for (const e of extractCustomEmojis(message.content)) {
    items.push({ kind: 'EMOJI', key: e.id, name: e.name, iconUrl: customEmojiUrl(e.id, e.animated), display: `<${e.animated ? 'a' : ''}:${e.name}:${e.id}> \`:${e.name}:\`` });
    addSource(emojiSourceGuildId(message.client, e.id));
  }
  for (const char of extractUnicodeEmojis(message.content)) {
    items.push({ kind: 'UNICODE', key: char, name: char, iconUrl: null, display: m.x7_emojiban_display_unicode({ char }, o) });
  }
  for (const s of message.stickers.values()) {
    items.push({ kind: 'STICKER', key: s.id, name: s.name, iconUrl: s.url, display: m.x7_emojiban_display_sticker({ name: s.name }, o) });
    addSource(await stickerSourceGuildId(message, s.id));
  }

  if (sources.size > 0) {
    const known = await prisma.discordExternalGuild.findMany({ where: { guildId: { in: [...sources.keys()] } }, select: { guildId: true, name: true, source: true } });
    const records = new Map(known.map((g) => [g.guildId, g]));
    for (const guildId of sources.keys()) {
      const live = message.client.guilds.cache.get(guildId);
      // Sans fiche, le serveur n'est connu que par la présence de Kotbo : même règle qu'une fiche `cache`.
      const record = records.get(guildId) ?? { guildId, name: live?.name ?? guildId, source: 'cache' };
      const shown = isPublicGuildRecord(message.client, record);
      const name = shown ? record.name : guildId;
      const iconUrl = shown ? live?.iconURL() ?? null : null;
      items.push({ kind: 'SOURCE_GUILD', key: guildId, name, iconUrl, display: m.x7_emojiban_display_source({ name }, o) });
    }
  }
  return items.slice(0, 25);
}

function errorPanel(text: string, locale: BotLocale) {
  return kotboContainer({ color: 'danger', title: m.x7_emojiban_error_title({}, { locale }), fields: [text] });
}

/** Étape 1, appelée par l'action du registre. */
export async function buildEmojiBanPicker(message: Message<true>, invokerId: string) {
  const locale = await resolveGuildLocale(message.guildId, message.guild.preferredLocale);
  const o = { locale };
  const items = await collectItems(message, locale);
  if (items.length === 0) {
    return kotboContainer({ color: 'warning', title: m.x7_emojiban_empty_title({}, o), fields: [m.x7_emojiban_empty_body({}, o)] });
  }

  const token = newSession({ guildId: message.guildId, locale, invokerId, items, queue: [], results: [] });
  const select = new StringSelectMenuBuilder()
    .setCustomId(`emojiban:pick:${token}`)
    .setPlaceholder(m.x7_emojiban_pick_placeholder({}, o))
    .setMinValues(1)
    .setMaxValues(items.length)
    .addOptions(items.map((item, i) => ({
      label: truncate(item.kind === 'SOURCE_GUILD' ? m.x7_emojiban_label_server({ name: item.name }, o) : item.kind === 'STICKER' ? m.x7_emojiban_label_sticker({ name: item.name }, o) : item.kind === 'EMOJI' ? `:${item.name}:` : item.name, 100),
      value: String(i),
      description: { EMOJI: m.x7_emojiban_desc_emoji({}, o), UNICODE: m.x7_emojiban_desc_unicode({}, o), STICKER: m.x7_emojiban_desc_sticker({}, o), SOURCE_GUILD: m.x7_emojiban_desc_source({}, o) }[item.kind],
    })));

  return kotboContainer({
    color: 'primary',
    title: m.x7_emojiban_picker_title({}, o),
    fields: [
      items.map((item, i) => `**${i + 1}.** ${item.display}`).join('\n'),
      separator({ divider: true, spacing: 'small' }),
      actionRow(select),
      m.x7_emojiban_picker_hint({}, o),
    ],
  });
}

async function sanctionStep(session: Session, token: string) {
  const index = session.queue[0]!;
  const item = session.items[index]!;
  const o = { locale: session.locale };
  const existing = await prisma.emojiBanRule.findUnique({
    where: { guildId_kind_key: { guildId: session.guildId, kind: item.kind, key: item.key } },
    select: { action: true, durationMin: true },
  });
  const select = new StringSelectMenuBuilder()
    .setCustomId(`emojiban:act:${token}`)
    .setPlaceholder(m.x7_emojiban_sanction_placeholder({}, o))
    .addOptions([
      ...presets(session.locale).map((p) => ({ label: p.label, value: p.value })),
      { label: m.x7_emojiban_skip({}, o), value: 'SKIP' },
    ]);

  return kotboContainer({
    color: 'primary',
    title: m.x7_emojiban_sanction_title({}, o),
    fields: [
      `${item.display}`,
      existing ? m.x7_emojiban_already({ sanction: autoSanctionLabel(existing.action as AutoSanction, existing.durationMin) }, o) : '',
      separator({ divider: true, spacing: 'small' }),
      actionRow(select),
      m.x7_emojiban_progress({ index: session.results.length + 1, total: session.results.length + session.queue.length }, o),
    ].filter(Boolean),
  });
}

function summary(session: Session) {
  const o = { locale: session.locale };
  return kotboContainer({
    color: 'success',
    title: m.x7_emojiban_summary_title({}, o),
    fields: [
      session.results.join('\n') || m.x7_emojiban_summary_none({}, o),
      m.x7_emojiban_summary_hint({}, o),
    ],
  });
}

/** Route `emojiban:<pick|act>:<token>`. */
export async function handleEmojiBanSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  if (!interaction.inCachedGuild()) return;
  const [, step, token] = interaction.customId.split(':');
  const session = token ? sessions.get(token) : undefined;

  await interaction.deferUpdate();
  if (!session || Date.now() - session.at > SESSION_TTL_MS || session.guildId !== interaction.guildId) {
    await interaction.editReply(v2Message(errorPanel(m.x7_emojiban_expired({}, { locale: session?.locale ?? 'en' }), session?.locale ?? 'en')));
    return;
  }
  if (session.invokerId !== interaction.user.id || !interaction.member.permissions.has(EMOJI_BAN_PERMISSION)) {
    await interaction.editReply(v2Message(errorPanel(m.x7_emojiban_no_permission({}, { locale: session.locale }), session.locale)));
    return;
  }
  session.at = Date.now();

  try {
    if (step === 'pick') {
      session.queue = interaction.values.map(Number).filter((i) => session.items[i]);
      session.results = [];
    } else if (step === 'act') {
      const index = session.queue.shift();
      const item = index === undefined ? undefined : session.items[index];
      const preset = presets(session.locale).find((p) => p.value === interaction.values[0]);
      if (item && preset) {
        const rule = await upsertEmojiBan(session.guildId, {
          kind: item.kind, key: item.key, name: item.name, iconUrl: item.iconUrl,
          action: preset.action, durationMin: preset.durationMin, createdBy: interaction.user.id,
        }, session.locale);
        session.results.push('error' in rule ? `❌ ${item.display} : ${rule.error}` : m.x7_emojiban_result_banned({ display: item.display, label: preset.label }, { locale: session.locale }));
      } else if (item) {
        session.results.push(m.x7_emojiban_result_skipped({ display: item.display }, { locale: session.locale }));
      }
    }

    if (session.queue.length > 0) {
      await interaction.editReply(v2Message(await sanctionStep(session, token!)));
    } else {
      sessions.delete(token!);
      await interaction.editReply(v2Message(summary(session)));
    }
  } catch (error) {
    logger.error('EmojiBan', 'Panneau en échec', error);
    await interaction.editReply(v2Message(errorPanel(publicErrorMessage(error, m.x7_emojiban_unexpected({}, { locale: session.locale })), session.locale)));
  }
}
