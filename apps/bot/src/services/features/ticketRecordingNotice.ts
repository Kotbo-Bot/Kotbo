/**
 * Avertissement d'enregistrement avant la création d'un ticket.
 *
 * Le membre qui ouvre un ticket lit d'abord, dans une réponse que lui seul
 * voit, que l'échange sera conservé, transcrit à la fermeture et archivé, à
 * des fins de formation et de qualité de service. Le ticket n'est créé
 * qu'après le délai de lecture : l'information précède l'échange au lieu de
 * l'accompagner.
 */
import * as m from '../../lib/paraglide/messages.js';
import { EmbedBuilder, type ButtonInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction } from 'discord.js';
import { COLORS } from '../../utils/embeds.js';
import { sansConversionV2 } from '../../utils/patchV2.js';
import { getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';

export const MIN_NOTICE_SECONDS = 5;
export const MAX_NOTICE_SECONDS = 30;
export const DEFAULT_NOTICE_SECONDS = 10;

const defaultNoticeText = (locale: BotLocale) => [
  m.y6_notice_recorded({}, { locale }),
  m.y6_notice_transcript({}, { locale }),
  m.y6_notice_usage({}, { locale }),
].join('\n\n');

export const DEFAULT_NOTICE_TEXT = defaultNoticeText('fr');

export interface NoticeSettings {
  ticketRecordingNoticeEnabled: boolean;
  ticketRecordingNoticeSeconds: number;
  ticketRecordingNoticeText: string | null;
}

export function noticeSeconds(value: unknown): number {
  const seconds = Math.trunc(Number(value));
  if (!Number.isFinite(seconds)) return DEFAULT_NOTICE_SECONDS;
  return Math.min(MAX_NOTICE_SECONDS, Math.max(MIN_NOTICE_SECONDS, seconds));
}

export function buildNoticeEmbed(settings: NoticeSettings, readyAt: Date, locale: BotLocale = 'fr'): EmbedBuilder {
  const text = settings.ticketRecordingNoticeText?.trim() || defaultNoticeText(locale);
  // Horodatage relatif : Discord fait défiler le compte à rebours lui-même,
  // sans qu'on modifie le message chaque seconde.
  const countdown = m.y6_notice_countdown({ when: `<t:${Math.ceil(readyAt.getTime() / 1000)}:R>` }, { locale });
  return new EmbedBuilder()
    .setColor(COLORS.info)
    .setTitle(m.y6_notice_title({}, { locale }))
    .setDescription(`${text}\n\n${countdown}`.slice(0, 4096));
}

// ── Une seule ouverture à la fois par membre ────────────
//
// Pendant le délai de lecture, un second clic sur le panneau relancerait une
// création en parallèle : les contrôles « ticket déjà ouvert » ne voient rien
// tant que le premier n'est pas écrit en base.

const pending = new Set<string>();

export function beginTicketOpening(guildId: string, userId: string): boolean {
  const key = `${guildId}:${userId}`;
  if (pending.has(key)) return false;
  pending.add(key);
  return true;
}

export function endTicketOpening(guildId: string, userId: string): void {
  pending.delete(`${guildId}:${userId}`);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Affiche l'avertissement dans la réponse différée (éphémère) de
 * l'interaction, puis attend le délai de lecture. Sans effet si le serveur
 * l'a désactivé.
 */
export async function showRecordingNotice(
  interaction: ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction,
  settings: NoticeSettings,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<void> {
  if (!settings.ticketRecordingNoticeEnabled) return;
  const seconds = noticeSeconds(settings.ticketRecordingNoticeSeconds);
  const readyAt = new Date(Date.now() + seconds * 1000);
  const locale = await getEffectiveLocale(interaction);
  // Embed classique, sans conversion V2 : le drapeau IsComponentsV2 ne se
  // retire plus d'un message, et la suite de l'ouverture repond en `content`
  // dans cette meme reponse (MESSAGE_CANNOT_USE_LEGACY_FIELDS_WITH_COMPONENTS_V2).
  await interaction
    .editReply(sansConversionV2({ content: '', embeds: [buildNoticeEmbed(settings, readyAt, locale)] }))
    // Message déjà en conteneurs (« Ouvrir quand même ») : l'embed classique y est refusé.
    .catch(() => interaction.editReply({ embeds: [buildNoticeEmbed(settings, readyAt, locale)], components: [] }))
    .catch(() => null);
  await wait(seconds * 1000);
}
