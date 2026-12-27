/**
 * Cartes envoyées au staff par le module : message à vérifier, action
 * automatique, harcèlement, escalade, détresse. Chaque carte porte les
 * boutons qui tranchent (`aegis:<geste>:<id de détection>`) ; les liens vers
 * le message et sa transcription sont dans le menu « ... ».
 */
import {
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  ContainerBuilder,
  type APIContainerComponent,
  type APIMessageTopLevelComponent,
  type Guild,
  type SendableChannels,
} from 'discord.js';
import type { AegisDetection } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { actionCard, actionRows, staffGroup, type ActionCard, type StaffEntry } from '../../../utils/actionMenu.js';
import { COLORS_RAW, truncate, v2 } from '../../../utils/embeds.js';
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

type AlertRows = ActionCard['rows'];
type AlertCard = Omit<ActionCard, 'rows' | 'meta'>;

const fact = (name: string, value: string): string => `**${name}** ${value}`;
const block = (name: string, value: string): string => `**${name}**\n${value}`;

const actionFact = (detection: CardDetection, locale: BotLocale): string =>
  fact('Action', ACTION_LABELS[detection.action]?.(locale) ?? detection.action);

function scoreFacts(detection: CardDetection, locale: BotLocale): string[] {
  const facts = [fact(m.y3_aegis_toxicity({}, { locale }), detection.toxicity === null ? m.y3_aegis_unavailable({}, { locale }) : pct(detection.toxicity))];
  if (detection.emotion) {
    const label = EMOTION_LABELS[detection.emotion as AegisEmotion]?.(locale) ?? detection.emotion;
    facts.push(fact(m.y3_aegis_emotion({}, { locale }), detection.emotionScore !== null ? `${label} (${pct(detection.emotionScore)})` : label));
  }
  return facts;
}

function excerptBlock(excerpt: string | null, locale: BotLocale): string {
  if (!excerpt) return '';
  // Bloc de code : une insulte reste lisible sans être rendue en mentions ou en liens.
  return block(m.y3_aegis_excerpt({}, { locale }), `\`\`\`\n${truncate(excerpt.replace(/`/g, 'ˋ'), 900)}\n\`\`\``);
}

const lastMessages = (excerpts: string[], locale: BotLocale): string => (excerpts.length
  ? block(m.y3_aegis_last_messages({}, { locale }), truncate(excerpts.map((e) => `• ${e.replace(/`/g, 'ˋ')}`).join('\n'), 1000))
  : '');

/** Carte d'une détection de message ou de pseudo toxique. */
export function toxicCard(detection: CardDetection, note?: string, locale: BotLocale = 'fr'): AlertCard {
  const auto = detection.status === 'AUTO';
  const nickname = detection.source === 'NICKNAME';
  return {
    color: auto ? COLORS_RAW.danger : COLORS_RAW.warning,
    title: nickname
      ? (auto ? m.y3_aegis_t_nick_auto({}, { locale }) : m.y3_aegis_t_nick_review({}, { locale }))
      : (auto ? m.y3_aegis_t_msg_auto({}, { locale }) : m.y3_aegis_t_msg_review({}, { locale })),
    body: [
      [detection.late ? m.y3_aegis_late({}, { locale }) : '', note ?? ''].filter(Boolean).join('\n'),
      [
        fact(m.y3_aegis_member({}, { locale }), `<@${detection.authorId}> (\`${detection.authorId}\`)`),
        ...(detection.targetUserId ? [fact(m.y3_aegis_target({}, { locale }), `<@${detection.targetUserId}>`)] : []),
        ...(nickname ? [] : [fact(SOURCE_LABELS[detection.source]?.(locale) ?? 'Source', `<#${detection.channelId}>`)]),
        actionFact(detection, locale),
        ...scoreFacts(detection, locale),
      ].join('\n'),
      excerptBlock(detection.excerpt, locale),
    ],
  };
}

export function harassmentCard(detection: CardDetection, count: number, excerpts: string[], locale: BotLocale = 'fr'): AlertCard {
  return {
    color: COLORS_RAW.danger,
    title: m.y3_aegis_harass_title({}, { locale }),
    body: [
      m.y3_aegis_harass_desc({ author: detection.authorId, target: detection.targetUserId ?? '', count }, { locale }),
      [fact(m.y3_aegis_channel({}, { locale }), `<#${detection.channelId}>`), actionFact(detection, locale)].join('\n'),
      lastMessages(excerpts, locale),
    ],
  };
}

export function longHarassmentCard(
  detection: CardDetection,
  count: number,
  authors: { id: string; count: number }[],
  since: Date,
  excerpts: string[],
  proofs: string[],
  locale: BotLocale = 'fr',
): AlertCard {
  const group = authors.length > 1;
  const target = detection.targetUserId ?? '';
  const ts = Math.floor(since.getTime() / 1000);
  return {
    color: COLORS_RAW.danger,
    title: group ? m.y3_aegis_group_title({}, { locale }) : m.y3_aegis_repeat_title({}, { locale }),
    body: [
      group
        ? m.y3_aegis_long_desc_group({ target, count, authors: authors.length, ts }, { locale })
        : m.y3_aegis_long_desc({ target, count, ts }, { locale }),
      block(
        group ? m.y3_aegis_authors({}, { locale }) : m.y3_aegis_author({}, { locale }),
        truncate(authors.map((a) => `<@${a.id}> ×${a.count}`).join('\n'), 800),
      ),
      actionFact(detection, locale),
      lastMessages(excerpts, locale),
      proofs.length ? block(m.y3_aegis_proofs({}, { locale }), truncate(proofs.map((url, i) => `[${i + 1}](${url})`).join(' · '), 1000)) : '',
    ],
  };
}

export function conflictCard(detection: CardDetection, authors: string[], count: number, slowmodeSec: number | null, durationMin: number, locale: BotLocale = 'fr'): AlertCard {
  return {
    color: COLORS_RAW.warning,
    title: m.y3_aegis_conflict_title({}, { locale }),
    body: [
      `${m.y3_aegis_conflict_desc({ count, channel: detection.channelId }, { locale })}\n${slowmodeSec
        ? m.y3_aegis_slowmode_set({ sec: slowmodeSec, min: durationMin }, { locale })
        : m.y3_aegis_slowmode_failed({}, { locale })}`,
      block(m.y3_aegis_involved({}, { locale }), truncate(authors.map((id) => `<@${id}>`).join(' '), 1000)),
    ],
  };
}

export function distressCard(detection: CardDetection, locale: BotLocale = 'fr'): AlertCard {
  const emotion = detection.emotion === 'fear' ? m.y3_aegis_fear_word({}, { locale }) : m.y3_aegis_sad_word({}, { locale });
  return {
    color: COLORS_RAW.info,
    title: m.y3_aegis_distress_title({}, { locale }),
    body: [
      `${m.y3_aegis_distress_desc({ author: detection.authorId, channel: detection.channelId, emotion }, { locale })}\n${m.y3_aegis_distress_hint({}, { locale })}`,
      excerptBlock(detection.excerpt, locale),
    ],
  };
}

/** Actions d'une carte selon ce qu'il reste à trancher : les décisions en boutons, les liens dans le menu. */
export function alertRows(
  detection: Pick<CardDetection, 'id' | 'kind' | 'status' | 'guildId' | 'channelId' | 'messageId' | 'source'> & { evidenceUrl?: string | null },
  opts: { canUnslow?: boolean } = {},
  locale: BotLocale = 'fr',
): AlertRows {
  const button = (action: AegisButtonAction, label: string, style: ButtonStyle) =>
    new ButtonBuilder().setCustomId(`${AEGIS_BUTTON_PREFIX}${action}:${detection.id}`).setLabel(label).setStyle(style);
  const toxic = detection.kind === 'TOXIC';
  const buttons: ButtonBuilder[] = [];
  if (detection.status === 'PENDING') {
    buttons.push(button('confirm', toxic ? m.y3_aegis_btn_confirm({}, { locale }) : m.y3_aegis_btn_handled({}, { locale }), toxic ? ButtonStyle.Danger : ButtonStyle.Primary));
  } else if (opts.canUnslow) {
    // Un mode lent posé vaut action automatique : jamais à confirmer en plus.
    buttons.push(button('unslow', m.y3_aegis_btn_unslow({}, { locale }), ButtonStyle.Secondary));
  }
  if (detection.status === 'PENDING' || detection.status === 'AUTO') {
    buttons.push(button('dismiss', detection.kind === 'DISTRESS' ? m.y3_aegis_btn_false_alarm({}, { locale }) : m.y3_aegis_btn_false_positive({}, { locale }), ButtonStyle.Secondary));
  }

  const description = m.action_access_moderator({}, { locale });
  const links: StaffEntry[] = [];
  // Le message n'existe plus quand le bot l'a retiré : pas de lien mort.
  if (detection.messageId && detection.status !== 'AUTO' && detection.source !== 'NICKNAME') {
    links.push({ url: messageUrl(detection.guildId, detection.channelId, detection.messageId), label: m.y3_aegis_btn_view({}, { locale }), description });
  }
  // La transcription survit au retrait du message : c'est elle qui fait foi.
  if (detection.evidenceUrl && /^https?:\/\//.test(detection.evidenceUrl)) {
    links.push({ url: detection.evidenceUrl, label: m.y3_aegis_btn_proof({}, { locale }), description });
  }
  return actionRows(buttons, [staffGroup(locale, links)]);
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
  card: AlertCard,
  rows: AlertRows,
): Promise<void> {
  // Type coupé depuis la page Journaux : un choix, pas une panne. Pas
  // d'avertissement, sinon chaque détection en écrirait un.
  if (!(await isLogEventEnabled(guild.id, 'aegis_alert'))) return;
  const channel = await resolveAlertChannel(guild, channelId);
  if (!channel) {
    logger.warn('AegisAI', `Aucun salon pour la carte ${detectionId} sur ${guild.id}`);
    return;
  }
  const meta = [FOOTER, `<t:${Math.floor(Date.now() / 1000)}:R>`];
  const sent = await channel.send(actionCard({ ...card, meta, rows })).catch((err) => {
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

/**
 * Carte déjà publiée, complétée de la décision au-dessus de sa ligne discrète. Le contenu
 * vient du cadre lui-même : un message en Components V2 n'a plus d'embed à relire.
 */
export function decidedCard(container: APIContainerComponent, decision: string, rows: AlertRows = []) {
  const content = container.components.filter((component) => component.type !== ComponentType.ActionRow);
  const card = new ContainerBuilder({
    ...container,
    components: [...content.slice(0, -1), { type: ComponentType.TextDisplay, content: decision }, ...content.slice(-1)],
  });
  if (rows.length > 0) card.addActionRowComponents(...rows);
  return { ...v2(card), allowedMentions: { parse: [] } };
}

/** Ajoute la décision à la carte et retire les actions devenues sans objet. */
export async function closeAlert(
  guild: Guild,
  detection: Pick<AegisDetection, 'alertChannelId' | 'alertMessageId'>,
  decision: string,
  rows: AlertRows = [],
): Promise<void> {
  if (!detection.alertChannelId || !detection.alertMessageId) return;
  const channel = await guild.channels.fetch(detection.alertChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  const message = await channel.messages.fetch(detection.alertMessageId).catch(() => null);
  const container = message?.components
    .map((component) => component.toJSON() as APIMessageTopLevelComponent)
    .find((component) => component.type === ComponentType.Container);
  if (!message || !container) return;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  await message.edit(decidedCard(container, block(m.y3_aegis_decision({}, { locale }), decision), rows)).catch((err) => {
    logger.warn('AegisAI', `Carte ${message.id} non mise à jour :`, err);
  });
}
