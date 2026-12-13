/**
 * Cartes envoyées au staff par le module : message à vérifier, action
 * automatique, harcèlement, escalade, détresse. Chaque carte porte les
 * boutons qui tranchent (`aegis:<geste>:<id de détection>`).
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type ColorResolvable,
  type Guild,
  type SendableChannels,
} from 'discord.js';
import type { AegisDetection } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { COLORS, truncate } from '../../../utils/embeds.js';
import type { AegisEmotion } from './aegisClient.js';
import { isLogEventEnabled, resolveEventLogChannel } from '../../../utils/logDispatch.js';
import { type BotLocale, resolveGuildLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';

export const AEGIS_BUTTON_PREFIX = 'aegis:';
export type AegisButtonAction = 'confirm' | 'dismiss' | 'unslow';

export function parseAegisButton(customId: string): { action: AegisButtonAction; detectionId: string } | null {
  if (!customId.startsWith(AEGIS_BUTTON_PREFIX)) return null;
  const [, action, detectionId] = customId.split(':');
  if (!detectionId || (action !== 'confirm' && action !== 'dismiss' && action !== 'unslow')) return null;
  return { action, detectionId };
}

export const EMOTION_LABELS: Record<AegisEmotion, (locale: BotLocale) => string> = {
  joy: (locale) => m.y3_aegis_emo_joy({}, { locale }),
  sad: (locale) => m.y3_aegis_emo_sad({}, { locale }),
  anger: (locale) => m.y3_aegis_emo_anger({}, { locale }),
  fear: (locale) => m.y3_aegis_emo_fear({}, { locale }),
  surprise: (locale) => m.y3_aegis_emo_surprise({}, { locale }),
  neutral: (locale) => m.y3_aegis_emo_neutral({}, { locale }),
};

export const pct = (score: number) => `${Math.round(score * 100)} %`;

export function messageUrl(guildId: string, channelId: string, messageId: string): string {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

const FOOTER = 'Kotbo × AegisAI';

const SOURCE_LABELS: Record<string, (locale: BotLocale) => string> = {
  MESSAGE: () => 'Message',
  EDIT: (locale) => m.y3_aegis_src_edit({}, { locale }),
  NICKNAME: (locale) => m.y3_aegis_src_nickname({}, { locale }),
  TICKET: () => 'Ticket',
};

const ACTION_LABELS: Record<string, (locale: BotLocale) => string> = {
  DELETE: (locale) => m.y3_aegis_act_delete({}, { locale }),
  WARN: (locale) => m.y3_aegis_act_warn({}, { locale }),
  TIMEOUT: (locale) => m.y3_aegis_act_timeout({}, { locale }),
  NICKNAME_RESET: (locale) => m.y3_aegis_act_nick({}, { locale }),
  NICKNAME_WARN: (locale) => m.y3_aegis_act_nick_warn({}, { locale }),
  NICKNAME_TIMEOUT: (locale) => m.y3_aegis_act_nick_timeout({}, { locale }),
  SLOWMODE: (locale) => m.y3_aegis_act_slowmode({}, { locale }),
  ALERT: (locale) => m.y3_aegis_act_alert({}, { locale }),
  REVIEW: (locale) => m.y3_aegis_act_review({}, { locale }),
  NONE: (locale) => m.y3_aegis_act_none({}, { locale }),
};

type CardDetection = Pick<
  AegisDetection,
  'id' | 'guildId' | 'channelId' | 'messageId' | 'authorId' | 'targetUserId' | 'kind' | 'source' | 'toxicity' | 'emotion' | 'emotionScore' | 'excerpt' | 'action' | 'status' | 'late'
>;

function scoreFields(detection: CardDetection, locale: BotLocale): Array<{ name: string; value: string; inline: boolean }> {
  const fields: Array<{ name: string; value: string; inline: boolean }> = [];
  fields.push({
    name: m.y3_aegis_toxicity({}, { locale }),
    value: detection.toxicity === null ? m.y3_aegis_unavailable({}, { locale }) : pct(detection.toxicity),
    inline: true,
  });
  if (detection.emotion) {
    const label = EMOTION_LABELS[detection.emotion as AegisEmotion]?.(locale) ?? detection.emotion;
    fields.push({ name: m.y3_aegis_emotion({}, { locale }), value: detection.emotionScore !== null ? `${label} (${pct(detection.emotionScore)})` : label, inline: true });
  }
  return fields;
}

function excerptField(excerpt: string | null, locale: BotLocale): { name: string; value: string; inline: boolean } | null {
  if (!excerpt) return null;
  // Bloc de code : une insulte reste lisible sans être rendue en mentions ou en liens.
  return { name: m.y3_aegis_excerpt({}, { locale }), value: `\`\`\`\n${truncate(excerpt.replace(/`/g, 'ˋ'), 900)}\n\`\`\``, inline: false };
}

/** Carte d'une détection de message ou de pseudo toxique. */
export function buildToxicEmbed(detection: CardDetection, note?: string, locale: BotLocale = 'fr'): EmbedBuilder {
  const auto = detection.status === 'AUTO';
  const embed = new EmbedBuilder()
    .setColor((auto ? COLORS.danger : COLORS.warning) as ColorResolvable)
    .setTitle(
      detection.source === 'NICKNAME'
        ? (auto ? m.y3_aegis_t_nick_auto({}, { locale }) : m.y3_aegis_t_nick_review({}, { locale }))
        : (auto ? m.y3_aegis_t_msg_auto({}, { locale }) : m.y3_aegis_t_msg_review({}, { locale })),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp()
    .addFields(
      { name: m.y3_aegis_member({}, { locale }), value: `<@${detection.authorId}> (\`${detection.authorId}\`)`, inline: true },
      { name: SOURCE_LABELS[detection.source]?.(locale) ?? 'Source', value: detection.source === 'NICKNAME' ? '—' : `<#${detection.channelId}>`, inline: true },
      { name: 'Action', value: ACTION_LABELS[detection.action]?.(locale) ?? detection.action, inline: true },
      ...scoreFields(detection, locale),
    );
  if (detection.targetUserId) embed.addFields({ name: m.y3_aegis_target({}, { locale }), value: `<@${detection.targetUserId}>`, inline: true });
  const excerpt = excerptField(detection.excerpt, locale);
  if (excerpt) embed.addFields(excerpt);
  const notes = [
    detection.late ? m.y3_aegis_late({}, { locale }) : null,
    note ?? null,
  ].filter(Boolean);
  if (notes.length) embed.setDescription(notes.join('\n'));
  return embed;
}

export function buildHarassmentEmbed(detection: CardDetection, count: number, excerpts: string[], locale: BotLocale = 'fr'): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.danger)
    .setTitle(m.y3_aegis_harass_title({}, { locale }))
    .setDescription(m.y3_aegis_harass_desc({ author: detection.authorId, target: detection.targetUserId ?? '', count }, { locale }))
    .addFields(
      { name: m.y3_aegis_channel({}, { locale }), value: `<#${detection.channelId}>`, inline: true },
      { name: 'Action', value: ACTION_LABELS[detection.action]?.(locale) ?? detection.action, inline: true },
      ...(excerpts.length
        ? [{ name: m.y3_aegis_last_messages({}, { locale }), value: truncate(excerpts.map((e) => `• ${e.replace(/`/g, 'ˋ')}`).join('\n'), 1000), inline: false }]
        : []),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
}

export function buildLongHarassmentEmbed(
  detection: CardDetection,
  count: number,
  authors: { id: string; count: number }[],
  since: Date,
  excerpts: string[],
  proofs: string[],
  locale: BotLocale = 'fr',
): EmbedBuilder {
  const group = authors.length > 1;
  return new EmbedBuilder()
    .setColor(COLORS.danger)
    .setTitle(group ? m.y3_aegis_group_title({}, { locale }) : m.y3_aegis_repeat_title({}, { locale }))
    .setDescription(group
      ? m.y3_aegis_long_desc_group({ target: detection.targetUserId ?? '', count, authors: authors.length, ts: Math.floor(since.getTime() / 1000) }, { locale })
      : m.y3_aegis_long_desc({ target: detection.targetUserId ?? '', count, ts: Math.floor(since.getTime() / 1000) }, { locale }))
    .addFields(
      { name: group ? m.y3_aegis_authors({}, { locale }) : m.y3_aegis_author({}, { locale }), value: truncate(authors.map((a) => `<@${a.id}> ×${a.count}`).join('\n'), 1000), inline: true },
      { name: 'Action', value: ACTION_LABELS[detection.action]?.(locale) ?? detection.action, inline: true },
      ...(excerpts.length
        ? [{ name: m.y3_aegis_last_messages({}, { locale }), value: truncate(excerpts.map((e) => `• ${e.replace(/`/g, 'ˋ')}`).join('\n'), 1000), inline: false }]
        : []),
      ...(proofs.length
        ? [{ name: m.y3_aegis_proofs({}, { locale }), value: truncate(proofs.map((url, i) => `[${i + 1}](${url})`).join(' · '), 1000), inline: false }]
        : []),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
}

export function buildConflictEmbed(detection: CardDetection, authors: string[], count: number, slowmodeSec: number | null, durationMin: number, locale: BotLocale = 'fr'): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(COLORS.warning)
    .setTitle(m.y3_aegis_conflict_title({}, { locale }))
    .setDescription(
      `${m.y3_aegis_conflict_desc({ count, channel: detection.channelId }, { locale })}\n${slowmodeSec
        ? m.y3_aegis_slowmode_set({ sec: slowmodeSec, min: durationMin }, { locale })
        : m.y3_aegis_slowmode_failed({}, { locale })}`,
    )
    .addFields({ name: m.y3_aegis_involved({}, { locale }), value: truncate(authors.map((id) => `<@${id}>`).join(' '), 1000), inline: false })
    .setFooter({ text: FOOTER })
    .setTimestamp();
}

export function buildDistressEmbed(detection: CardDetection, locale: BotLocale = 'fr'): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle(m.y3_aegis_distress_title({}, { locale }))
    .setDescription(
      `${m.y3_aegis_distress_desc({ author: detection.authorId, channel: detection.channelId, emotion: detection.emotion === 'fear' ? m.y3_aegis_fear_word({}, { locale }) : m.y3_aegis_sad_word({}, { locale }) }, { locale })}\n`
      + m.y3_aegis_distress_hint({}, { locale }),
    )
    .setFooter({ text: FOOTER })
    .setTimestamp();
  const excerpt = excerptField(detection.excerpt, locale);
  if (excerpt) embed.addFields(excerpt);
  return embed;
}

/** Boutons d'une carte selon ce qu'il reste à trancher. */
export function buildButtons(
  detection: Pick<CardDetection, 'id' | 'kind' | 'status' | 'guildId' | 'channelId' | 'messageId' | 'source'> & { evidenceUrl?: string | null },
  opts: { canUnslow?: boolean } = {},
  locale: BotLocale = 'fr',
): ActionRowBuilder<ButtonBuilder>[] {
  const row = new ActionRowBuilder<ButtonBuilder>();
  if (detection.status === 'PENDING') {
    const confirmLabel = detection.kind === 'TOXIC' ? m.y3_aegis_btn_confirm({}, { locale }) : m.y3_aegis_btn_handled({}, { locale });
    row.addComponents(
      new ButtonBuilder().setCustomId(`aegis:confirm:${detection.id}`).setLabel(confirmLabel).setStyle(detection.kind === 'TOXIC' ? ButtonStyle.Danger : ButtonStyle.Primary),
    );
  }
  if (opts.canUnslow) {
    row.addComponents(new ButtonBuilder().setCustomId(`aegis:unslow:${detection.id}`).setLabel(m.y3_aegis_btn_unslow({}, { locale })).setStyle(ButtonStyle.Secondary));
  }
  if (detection.status === 'PENDING' || detection.status === 'AUTO') {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId(`aegis:dismiss:${detection.id}`)
        .setLabel(detection.kind === 'DISTRESS' ? m.y3_aegis_btn_false_alarm({}, { locale }) : m.y3_aegis_btn_false_positive({}, { locale }))
        .setStyle(ButtonStyle.Secondary),
    );
  }
  // Le message n'existe plus quand le bot l'a retiré : pas de lien mort.
  if (detection.messageId && detection.status !== 'AUTO' && detection.source !== 'NICKNAME') {
    row.addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(m.y3_aegis_btn_view({}, { locale })).setURL(messageUrl(detection.guildId, detection.channelId, detection.messageId)),
    );
  }
  // La transcription survit au retrait du message : c'est elle qui fait foi.
  if (detection.evidenceUrl && /^https?:\/\//.test(detection.evidenceUrl)) {
    row.addComponents(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(m.y3_aegis_btn_proof({}, { locale })).setURL(detection.evidenceUrl));
  }
  return row.components.length ? [row] : [];
}

/** Salon des cartes : celui demandé, sinon le salon de logs du serveur. */
export async function resolveAlertChannel(guild: Guild, preferredId: string | null): Promise<SendableChannels | null> {
  return resolveEventLogChannel(guild, 'aegis_alert', 'AegisAI', { moduleChannelId: preferredId });
}

/** Envoie une carte et la rattache à sa détection. */
export async function postAlert(
  guild: Guild,
  channelId: string | null,
  detectionId: string,
  payload: { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] },
): Promise<void> {
  // Type coupé depuis la page Journaux : un choix, pas une panne. Pas
  // d'avertissement, sinon chaque détection en écrirait un.
  if (!(await isLogEventEnabled(guild.id, 'aegis_alert'))) return;
  const channel = await resolveAlertChannel(guild, channelId);
  if (!channel) {
    logger.warn('AegisAI', `Aucun salon pour la carte ${detectionId} sur ${guild.id}`);
    return;
  }
  const sent = await channel.send({ ...payload, allowedMentions: { parse: [] } }).catch((err) => {
    logger.warn('AegisAI', `Carte ${detectionId} non envoyée :`, err);
    return null;
  });
  if (sent) {
    await prisma.aegisDetection.update({
      where: { id: detectionId },
      data: { alertChannelId: sent.channelId, alertMessageId: sent.id },
    }).catch(() => null);
  }
}

/** Ajoute la décision à la carte et retire les boutons devenus sans objet. */
export async function closeAlert(
  guild: Guild,
  detection: Pick<AegisDetection, 'alertChannelId' | 'alertMessageId'>,
  decision: string,
  keepComponents: ActionRowBuilder<ButtonBuilder>[] = [],
): Promise<void> {
  if (!detection.alertChannelId || !detection.alertMessageId) return;
  const channel = await guild.channels.fetch(detection.alertChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  const message = await channel.messages.fetch(detection.alertMessageId).catch(() => null);
  if (!message) return;
  const [first] = message.embeds;
  const embed = first ? EmbedBuilder.from(first) : new EmbedBuilder();
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  embed.addFields({ name: m.y3_aegis_decision({}, { locale }), value: decision, inline: false });
  await message.edit({ embeds: [embed], components: keepComponents }).catch(() => null);
}
