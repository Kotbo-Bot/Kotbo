/**
 * Envoi des annonces globales Kotbo.
 *
 * Extrait de `routes/admin.ts`, ou la logique d'envoi vivait au milieu du
 * routeur et ne remontait que deux compteurs agreges. Le service ajoute :
 *   - un resultat serveur par serveur (salon retenu, raison d'echec) ;
 *   - un cycle de vie (brouillon, programme, en cours, envoye, annule) ;
 *   - la validation des URL d'image avant diffusion.
 */
import type { ButtonInteraction, Client, ModalSubmitInteraction } from 'discord.js';
import {
  ActionRowBuilder, ChannelType, EmbedBuilder, MessageFlags, ModalBuilder, LabelBuilder,
  PermissionFlagsBits, Routes, TextInputBuilder, TextInputStyle, WebhookType,
  type ColorResolvable,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import * as m from '../../lib/paraglide/messages.js';
import { getEffectiveLocale, type BotLocale } from '../../utils/i18n.js';
import { resolveEmojiShortcodes, resolveEmojiShortcodesToUnicode } from '../../utils/emojis.js';
import { checkEmbedImageUrl, markBroadcastMediaUsed } from './broadcastMediaService.js';
import { dashboardOrigin, notify } from '../notifications/notifyService.js';
import { UserFacingError } from '../../utils/userFacingError.js';

export type BroadcastTarget = 'ALL' | 'ACTIVATED' | 'CUSTOM';
export type BroadcastChannelPref = 'AUTO' | 'NEWS' | 'PUBLIC' | 'STAFF' | 'FALLBACK';
export type BroadcastStatus = 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'CANCELLED' | 'FAILED';

export interface BroadcastContent {
  title?: string;
  message: string;
  color?: string;
  thumbnailUrl?: string | null;
  imageUrl?: string | null;
  footerText?: string;
  target?: BroadcastTarget;
  targetGuilds?: string[];
  channelPref?: BroadcastChannelPref;
  /** 2 a 5 choix : un bouton par option, une rangee Discord n'en porte pas plus. */
  pollOptions?: string[];
  /** ISO 8601. Passe cette date, les votes sont refuses. */
  pollClosesAt?: string | null;
  /** Libelle du bouton : present = demande d'avis (bouton -> formulaire) au lieu d'un sondage. */
  feedbackLabel?: string | null;
  /** Variante anglaise ; le texte de base est en français. */
  translations?: BroadcastTranslations | null;
}

// `type` et non `interface` : Prisma exige une signature d'index pour les colonnes JSON.
export type BroadcastTranslation = { title?: string; message?: string; footerText?: string; imageUrl?: string };
export type BroadcastTranslations = { en?: BroadcastTranslation };
/** Textes d'une langue une fois resolus (rien d'optionnel). */
export interface BroadcastText { title: string; message: string; footerText: string }

export const POLL_MIN_OPTIONS = 2;
export const POLL_MAX_OPTIONS = 5;
export const POLL_BUTTON_PREFIX = 'bcpoll:';
export const FEEDBACK_BUTTON_PREFIX = 'bcfb:';
export const FEEDBACK_MODAL_PREFIX = 'bcfbm:';

export const DEFAULT_BROADCAST_TITLE = '📢 Annonce Globale Kotbo';
export const DEFAULT_BROADCAST_FOOTER = "Système d'annonce globale Kotbo";
export const DEFAULT_BROADCAST_TITLE_EN = '📢 Kotbo Global Announcement';
export const DEFAULT_BROADCAST_FOOTER_EN = 'Kotbo global announcement system';

/**
 * Langue d'un serveur : choix explicite (`Guild.language`), sinon langue
 * Discord du serveur, sinon anglais. Meme cascade que `resolveGuildLocale`.
 */
export function pickBroadcastLocale(language: string | null | undefined, preferredLocale: string | null | undefined): 'fr' | 'en' {
  if (language === 'fr' || language === 'en') return language;
  return (preferredLocale ?? '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

/** Contenu a envoyer a un serveur : la variante anglaise si elle existe, la base sinon (banniere comprise). */
export function pickBroadcastText(
  base: BroadcastText,
  translations: BroadcastTranslations | null | undefined,
  locale: 'fr' | 'en',
): BroadcastText & { imageUrl?: string | null } {
  const en = translations?.en;
  return locale === 'en' && en?.message
    ? { title: en.title || base.title, message: en.message, footerText: en.footerText || base.footerText, ...(en.imageUrl ? { imageUrl: en.imageUrl } : {}) }
    : base;
}

export interface DeliveryResult {
  guildId: string;
  guildName: string;
  channelId: string | null;
  channelName: string | null;
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  reason: string | null;
  messageId: string | null;
}

export class BroadcastValidationError extends UserFacingError {
  constructor(message: string, readonly field?: string) {
    super(message);
    this.name = 'BroadcastValidationError';
  }
}

/**
 * Normalise le contenu et refuse ce que Discord ne saura pas afficher.
 * Les URL d'image sont le point sensible : voir `checkEmbedImageUrl`.
 */
export function normalizeBroadcastContent(content: BroadcastContent): {
  title: string;
  message: string;
  color: string;
  thumbnailUrl: string | null;
  imageUrl: string | null;
  footerText: string;
  target: BroadcastTarget;
  targetGuilds: string[];
  channelPref: BroadcastChannelPref;
  pollOptions: string[];
  pollClosesAt: Date | null;
  feedbackLabel: string | null;
  translations: BroadcastTranslations | null;
  warnings: string[];
} {
  const message = content.message?.trim();
  if (!message) throw new BroadcastValidationError('Message requis', 'message');
  if (message.length > 4000) {
    throw new BroadcastValidationError('Le message dépasse la limite Discord de 4000 caractères.', 'message');
  }

  const title = resolveEmojiShortcodesToUnicode(content.title?.trim() || DEFAULT_BROADCAST_TITLE);
  if (title.length > 256) {
    throw new BroadcastValidationError('Le titre dépasse la limite Discord de 256 caractères.', 'title');
  }

  const footerText = resolveEmojiShortcodesToUnicode(content.footerText?.trim() || DEFAULT_BROADCAST_FOOTER);
  if (footerText.length > 2048) {
    throw new BroadcastValidationError('Le pied de page dépasse la limite Discord de 2048 caractères.', 'footerText');
  }

  const rawColor = (content.color || '#5865F2').trim();
  const color = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor.toUpperCase() : '#5865F2';

  const warnings: string[] = [];

  const thumbnail = checkEmbedImageUrl(content.thumbnailUrl);
  if (!thumbnail.ok) throw new BroadcastValidationError(thumbnail.message ?? 'Vignette invalide.', 'thumbnailUrl');
  if (thumbnail.message) warnings.push(`Vignette : ${thumbnail.message}`);

  const image = checkEmbedImageUrl(content.imageUrl);
  if (!image.ok) throw new BroadcastValidationError(image.message ?? 'Image invalide.', 'imageUrl');
  if (image.message) warnings.push(`Image : ${image.message}`);

  const target: BroadcastTarget = content.target ?? 'ALL';
  const targetGuilds = Array.isArray(content.targetGuilds) ? content.targetGuilds.filter((id) => /^\d{17,20}$/.test(id)) : [];
  if (target === 'CUSTOM' && targetGuilds.length === 0) {
    throw new BroadcastValidationError('Sélectionnez au moins un serveur pour un ciblage personnalisé.', 'targetGuilds');
  }

  const pollOptions = [...new Set((content.pollOptions ?? []).map((option) => option.trim()).filter(Boolean))];
  if (pollOptions.length > 0 && (pollOptions.length < POLL_MIN_OPTIONS || pollOptions.length > POLL_MAX_OPTIONS)) {
    throw new BroadcastValidationError(
      `Un sondage demande entre ${POLL_MIN_OPTIONS} et ${POLL_MAX_OPTIONS} options distinctes.`,
      'pollOptions',
    );
  }
  if (pollOptions.some((option) => option.length > 80)) {
    throw new BroadcastValidationError('Une option de sondage dépasse 80 caractères.', 'pollOptions');
  }

  const feedbackLabel = content.feedbackLabel?.trim() || null;
  if (feedbackLabel && feedbackLabel.length > 80) {
    throw new BroadcastValidationError('Le libellé du bouton dépasse 80 caractères.', 'feedbackLabel');
  }
  if (feedbackLabel && pollOptions.length > 0) {
    throw new BroadcastValidationError('Une annonce porte un sondage ou une demande d’avis, pas les deux.', 'feedbackLabel');
  }

  let pollClosesAt: Date | null = null;
  if ((pollOptions.length > 0 || feedbackLabel) && content.pollClosesAt) {
    pollClosesAt = new Date(content.pollClosesAt);
    if (Number.isNaN(pollClosesAt.getTime()) || pollClosesAt.getTime() <= Date.now()) {
      throw new BroadcastValidationError('La clôture du sondage doit être dans le futur.', 'pollClosesAt');
    }
  }

  // Variante anglaise : le message est requis des qu'un champ est rempli ;
  // titre et pied vides retombent sur le defaut anglais (si le base est le defaut) ou sur le base.
  const en = content.translations?.en;
  const enMessage = en?.message?.trim();
  const enTitle = en?.title?.trim();
  const enFooter = en?.footerText?.trim();
  const enImage = checkEmbedImageUrl(en?.imageUrl);
  if (!enImage.ok) throw new BroadcastValidationError(`Bannière anglaise : ${enImage.message ?? 'image invalide.'}`, 'translations');
  if (enImage.message) warnings.push(`Image anglaise : ${enImage.message}`);
  let translations: BroadcastTranslations | null = null;
  if (enMessage || enTitle || enFooter || enImage.value) {
    if (!enMessage) throw new BroadcastValidationError('Le message anglais est requis.', 'translations');
    if (enMessage.length > 4000) throw new BroadcastValidationError('Le message anglais dépasse 4000 caractères.', 'translations');
    if ((enTitle?.length ?? 0) > 256) throw new BroadcastValidationError('Le titre anglais dépasse 256 caractères.', 'translations');
    if ((enFooter?.length ?? 0) > 2048) throw new BroadcastValidationError('Le pied de page anglais dépasse 2048 caractères.', 'translations');
    translations = {
      en: {
        title: resolveEmojiShortcodesToUnicode(enTitle || (title === resolveEmojiShortcodesToUnicode(DEFAULT_BROADCAST_TITLE) ? DEFAULT_BROADCAST_TITLE_EN : title)),
        message: resolveEmojiShortcodes(enMessage),
        footerText: resolveEmojiShortcodesToUnicode(enFooter || (footerText === DEFAULT_BROADCAST_FOOTER ? DEFAULT_BROADCAST_FOOTER_EN : footerText)),
        ...(enImage.value ? { imageUrl: enImage.value } : {}),
      },
    };
  }

  return {
    title,
    message: resolveEmojiShortcodes(message),
    color,
    thumbnailUrl: thumbnail.value,
    imageUrl: image.value,
    footerText,
    target,
    targetGuilds,
    channelPref: content.channelPref ?? 'AUTO',
    pollOptions,
    pollClosesAt,
    feedbackLabel,
    translations,
    warnings,
  };
}

/**
 * Une annonce suivie par les salons abonnes est un message unique : pas de ciblage
 * serveur par serveur (les sondages et avis passent par le dashboard `/updates`).
 */
export function sourceModeConflict(content: {
  target: BroadcastTarget;
  pollOptions?: string[];
  feedbackLabel?: string | null;
}): string | null {
  if (content.target !== 'ALL') return 'Les annonces passent par le salon source : elles vont à tous les serveurs abonnés, le ciblage n’est plus possible.';
  return null;
}

export const NO_BROADCAST_SOURCE_MESSAGE = 'Aucun salon source configuré : choisis le serveur principal et son salon d’annonces avant d’envoyer.';

export interface PollResults {
  options: { label: string; votes: number }[];
  total: number;
  closesAt: Date | null;
  /** Votes par serveur, du plus au moins representatif. */
  byGuild: { guildId: string; votes: number }[];
}

export async function getPollResults(broadcastId: string): Promise<PollResults | null> {
  const broadcast = await prisma.broadcastLog.findUnique({
    where: { id: broadcastId },
    select: { pollOptions: true, pollClosesAt: true },
  });
  if (!broadcast || broadcast.pollOptions.length === 0) return null;

  const [byOption, byGuild] = await Promise.all([
    prisma.broadcastPollVote.groupBy({ by: ['optionIndex'], where: { broadcastId }, _count: { _all: true } }),
    prisma.broadcastPollVote.groupBy({ by: ['guildId'], where: { broadcastId }, _count: { _all: true } }),
  ]);
  const counts = new Map(byOption.map((row) => [row.optionIndex, row._count._all]));
  const options = broadcast.pollOptions.map((label, index) => ({ label, votes: counts.get(index) ?? 0 }));

  return {
    options,
    total: options.reduce((sum, option) => sum + option.votes, 0),
    closesAt: broadcast.pollClosesAt,
    byGuild: byGuild
      .map((row) => ({ guildId: row.guildId, votes: row._count._all }))
      .sort((a, b) => b.votes - a.votes),
  };
}

function formatPollResults(results: PollResults, chosen: number, locale: BotLocale): string {
  return results.options
    .map((option, index) => {
      const percent = results.total > 0 ? Math.round((option.votes / results.total) * 100) : 0;
      return `${index === chosen ? '▸' : '▫️'} **${option.label}** : ${m.x10_broadcast_poll_option_votes({ votes: option.votes, percent }, { locale })}`;
    })
    .join('\n');
}

/** Bouton `bcpoll:<broadcastId>:<index>` : enregistre le vote puis montre l'etat global, en prive. */
export async function handleBroadcastPollVote(interaction: ButtonInteraction): Promise<void> {
  const [, broadcastId, rawIndex] = interaction.customId.split(':');
  const optionIndex = Number.parseInt(rawIndex ?? '', 10);
  const locale = await getEffectiveLocale(interaction);
  const opt = { locale };
  const reply = (content: string) => interaction.reply({ content, flags: [MessageFlags.Ephemeral] });

  const broadcast = broadcastId
    ? await prisma.broadcastLog.findUnique({
      where: { id: broadcastId },
      select: { pollOptions: true, pollClosesAt: true },
    })
    : null;
  if (!broadcast || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= broadcast.pollOptions.length) {
    await reply(m.x10_broadcast_poll_gone({}, opt));
    return;
  }
  if (broadcast.pollClosesAt && broadcast.pollClosesAt.getTime() <= Date.now()) {
    const closed = await getPollResults(broadcastId);
    await reply(`${m.x10_broadcast_poll_closed({}, opt)}${closed ? `\n\n${formatPollResults(closed, -1, locale)}` : ''}`);
    return;
  }

  await prisma.broadcastPollVote.upsert({
    where: { broadcastId_userId: { broadcastId, userId: interaction.user.id } },
    update: { optionIndex, guildId: interaction.guildId ?? 'dm' },
    create: { broadcastId, userId: interaction.user.id, guildId: interaction.guildId ?? 'dm', optionIndex },
  });

  const results = await getPollResults(broadcastId);
  await reply(
    m.x10_broadcast_poll_vote_saved({ option: broadcast.pollOptions[optionIndex] ?? '' }, opt)
    + (results ? `\n\n${formatPollResults(results, optionIndex, locale)}\n_${m.x10_broadcast_poll_total({ total: results.total }, opt)}_` : ''),
  );
}

/** Annonce ouverte aux avis, ou `null` (inconnue, sans demande d'avis, ou close). */
async function findOpenFeedbackBroadcast(broadcastId: string | undefined) {
  if (!broadcastId) return { broadcast: null, closed: false };
  const broadcast = await prisma.broadcastLog.findUnique({
    where: { id: broadcastId },
    select: { feedbackLabel: true, pollClosesAt: true, title: true },
  });
  if (!broadcast?.feedbackLabel) return { broadcast: null, closed: false };
  const closed = Boolean(broadcast.pollClosesAt && broadcast.pollClosesAt.getTime() <= Date.now());
  return { broadcast: closed ? null : broadcast, closed };
}

/** Bouton `bcfb:<broadcastId>` : ouvre le formulaire d'avis. */
export async function handleBroadcastFeedbackButton(interaction: ButtonInteraction): Promise<void> {
  const broadcastId = interaction.customId.split(':')[1];
  const locale = await getEffectiveLocale(interaction);
  const opt = { locale };
  const { broadcast, closed } = await findOpenFeedbackBroadcast(broadcastId);
  if (!broadcast) {
    await interaction.reply({
      content: closed ? m.x10_broadcast_feedback_closed({}, opt) : m.x10_broadcast_feedback_gone({}, opt),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(`${FEEDBACK_MODAL_PREFIX}${broadcastId}`)
    .setTitle(broadcast.title.slice(0, 45))
    .addLabelComponents(new LabelBuilder().setLabel(m.x10_broadcast_feedback_label({}, opt)).setTextInputComponent(new TextInputBuilder()
      .setCustomId('content')
      .setStyle(TextInputStyle.Paragraph)
      .setMinLength(5)
      .setMaxLength(1500)
      .setRequired(true)));
  await interaction.showModal(modal);
}

/** Formulaire `bcfbm:<broadcastId>` : un avis par envoi, plusieurs par personne autorises. */
export async function handleBroadcastFeedbackSubmit(interaction: ModalSubmitInteraction): Promise<void> {
  const broadcastId = interaction.customId.split(':')[1];
  const locale = await getEffectiveLocale(interaction);
  const opt = { locale };
  const { broadcast, closed } = await findOpenFeedbackBroadcast(broadcastId);
  if (!broadcastId || !broadcast) {
    await interaction.reply({
      content: closed ? m.x10_broadcast_feedback_closed({}, opt) : m.x10_broadcast_feedback_gone({}, opt),
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  const content = interaction.fields.getTextInputValue('content').trim().slice(0, 1500);
  if (!content) {
    await interaction.reply({ content: m.x10_broadcast_feedback_empty({}, opt), flags: [MessageFlags.Ephemeral] });
    return;
  }
  await prisma.broadcastFeedback.create({
    data: { broadcastId, userId: interaction.user.id, guildId: interaction.guildId ?? 'dm', content },
  });
  await interaction.reply({ content: m.x10_broadcast_feedback_thanks({}, opt), flags: [MessageFlags.Ephemeral] });
}

/** Persiste le detail d'envoi et met le broadcast dans son etat final. */
export async function finalizeBroadcast(
  broadcastId: string,
  deliveries: DeliveryResult[],
  totalTargeted: number,
): Promise<{ successCount: number; failCount: number }> {
  const successCount = deliveries.filter((d) => d.status === 'SENT').length;
  const failCount = deliveries.length - successCount;

  if (deliveries.length > 0) {
    await prisma.broadcastDelivery.createMany({
      data: deliveries.map((delivery) => ({
        broadcastId,
        guildId: delivery.guildId,
        guildName: delivery.guildName.slice(0, 200),
        channelId: delivery.channelId,
        channelName: delivery.channelName?.slice(0, 200) ?? null,
        status: delivery.status,
        reason: delivery.reason?.slice(0, 500) ?? null,
        messageId: delivery.messageId,
      })),
      skipDuplicates: true,
    });
  }

  await prisma.broadcastLog.update({
    where: { id: broadcastId },
    data: {
      status: successCount === 0 && totalTargeted > 0 ? 'FAILED' : 'SENT',
      successCount,
      failCount,
      totalTargeted,
      finishedAt: new Date(),
    },
  });

  return { successCount, failCount };
}

export const BROADCAST_SOURCE_CHANNEL_KEY = 'BROADCAST_SOURCE_CHANNEL';
/** Salon source des serveurs non francophones ; absent = tout le monde suit le salon français. */
export const BROADCAST_SOURCE_CHANNEL_EN_KEY = 'BROADCAST_SOURCE_CHANNEL_EN';
export type BroadcastSourceLang = 'fr' | 'en';
const sourceKey = (lang: BroadcastSourceLang) => (lang === 'en' ? BROADCAST_SOURCE_CHANNEL_EN_KEY : BROADCAST_SOURCE_CHANNEL_KEY);

export interface BroadcastSourceConfig {
  guildId: string;
  channelId: string;
}

export interface BroadcastSubscribeResult {
  guildId: string;
  guildName: string;
  channelId: string | null;
  channelName: string | null;
  status: 'SUBSCRIBED' | 'ALREADY_SUBSCRIBED' | 'SKIPPED' | 'FAILED';
  reason: string | null;
}

export interface BroadcastSubscribeAllSummary {
  total: number;
  subscribed: number;
  alreadySubscribed: number;
  skipped: number;
  failed: number;
  pending?: number;
  results: BroadcastSubscribeResult[];
}

interface CachedSubscription {
  sourceChannelId: string;
  guildName: string;
  channelId: string;
  channelName: string | null;
  verifiedAt: number;
}

const SUBSCRIPTION_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const RETRY_COOLDOWN_MS = 30 * 60 * 1000;
const SYNC_BATCH_SIZE = 10;

const confirmedSubscriptions = new Map<string, CachedSubscription>();
const failedSubscriptionRetryAt = new Map<string, number>();
let subscriptionSyncRunning = false;

export function resetBroadcastSubscriptionCache(): void {
  confirmedSubscriptions.clear();
  failedSubscriptionRetryAt.clear();
}

export function invalidateGuildSubscriptionCache(guildId: string): void {
  confirmedSubscriptions.delete(guildId);
  failedSubscriptionRetryAt.delete(guildId);
}

async function collectAllGuildIds(client: Client): Promise<string[]> {
  const guildIds: string[] = client.shard
    ? (await client.shard.broadcastEval((c) => [...c.guilds.cache.keys()])).flat()
    : [...client.guilds.cache.keys()];
  return [...new Set(guildIds)];
}

/** Serveurs abonnables : tous sauf ceux qui portent un salon source. */
async function collectFollowerGuildIds(client: Client, sources: BroadcastSources): Promise<string[]> {
  const owners = new Set([sources.fr?.guildId, sources.en?.guildId]);
  return (await collectAllGuildIds(client)).filter((id) => !owners.has(id));
}

export async function countBroadcastGuilds(client: Client): Promise<number> {
  return (await collectAllGuildIds(client)).length;
}

export async function getBroadcastSourceConfig(lang: BroadcastSourceLang = 'fr'): Promise<BroadcastSourceConfig | null> {
  const row = await prisma.botGlobalConfig.findUnique({ where: { key: sourceKey(lang) } });
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(row.value) as Partial<BroadcastSourceConfig>;
    if (typeof parsed.guildId === 'string' && typeof parsed.channelId === 'string' && parsed.guildId && parsed.channelId) {
      return { guildId: parsed.guildId, channelId: parsed.channelId };
    }
  } catch {
    // Valeur corrompue en base : ignoree.
  }
  return null;
}

export interface BroadcastSources { fr: BroadcastSourceConfig | null; en: BroadcastSourceConfig | null }

export async function getBroadcastSources(): Promise<BroadcastSources> {
  const [fr, en] = await Promise.all([getBroadcastSourceConfig('fr'), getBroadcastSourceConfig('en')]);
  return { fr, en };
}

async function guildPreferredLocale(client: Client, guildId: string): Promise<string | null> {
  if (!client.shard) return client.guilds.cache.get(guildId)?.preferredLocale ?? null;
  const found = await client.shard.broadcastEval((c, ctx) => c.guilds.cache.get(ctx.guildId)?.preferredLocale ?? null, { context: { guildId } });
  return found.find((l) => l) ?? null;
}

/**
 * Salon source qu'un serveur doit suivre : l'anglais s'il n'est pas marque FR
 * (meme cascade que `pickBroadcastLocale`) et qu'un salon EN existe, le francais sinon.
 * `null` si le serveur est celui qui porte cette source (il ne se suit pas lui-meme).
 */
async function pickSourceForGuild(client: Client, guildId: string, sources: BroadcastSources): Promise<BroadcastSourceConfig | null> {
  let source = sources.fr;
  if (sources.en) {
    const language = (await prisma.guild.findUnique({ where: { id: guildId }, select: { language: true } }))?.language;
    const locale = pickBroadcastLocale(language, language === 'fr' || language === 'en' ? null : await guildPreferredLocale(client, guildId));
    if (locale === 'en') source = sources.en;
  }
  return source && source.guildId !== guildId ? source : null;
}

export async function getBroadcastSourceForGuild(client: Client, guildId: string): Promise<BroadcastSourceConfig | null> {
  return pickSourceForGuild(client, guildId, await getBroadcastSources());
}

export async function setBroadcastSourceConfig(config: BroadcastSourceConfig | null, lang: BroadcastSourceLang = 'fr'): Promise<void> {
  if (!config) {
    await prisma.botGlobalConfig.deleteMany({ where: { key: sourceKey(lang) } });
    resetBroadcastSubscriptionCache();
    return;
  }
  const value = JSON.stringify({ guildId: config.guildId, channelId: config.channelId });
  await prisma.botGlobalConfig.upsert({
    where: { key: sourceKey(lang) },
    update: { value },
    create: { key: sourceKey(lang), value },
  });
  resetBroadcastSubscriptionCache();
}

/** Verifie que le salon source existe, est un salon d'annonce (type 5) et reste accessible au bot. */
export async function validateBroadcastSourceChannel(
  client: Client,
  guildId: string,
  channelId: string,
): Promise<{ ok: true; guildName: string; channelName: string } | { ok: false; error: string }> {
  type CheckResult = { ok: true; guildName: string; channelName: string } | { ok: false; error: string } | null;

  let result: CheckResult = null;
  if (client.shard) {
    const results = await client.shard.broadcastEval<CheckResult, { guildId: string; channelId: string }>(
      (shardClient, ctx) => {
        const guild = shardClient.guilds.cache.get(ctx.guildId);
        if (!guild) return null;
        const ch = guild.channels.cache.get(ctx.channelId);
        if (!ch) return { ok: false, error: 'Salon introuvable sur ce serveur.' };
        if (ch.type !== 5) return { ok: false, error: "Le salon sélectionné doit être un salon d'annonces Discord." };
        const perms = shardClient.user ? ch.permissionsFor(shardClient.user) : null;
        if (!perms?.has(['ViewChannel', 'SendMessages', 'EmbedLinks'])) {
          return { ok: false, error: "Le bot n'a pas les permissions Voir, Envoyer et Intégrer des liens dans ce salon." };
        }
        return { ok: true, guildName: guild.name, channelName: ch.name };
      },
      { context: { guildId, channelId } },
    );
    result = results.find((r) => r !== null) ?? null;
  } else {
    const guild = client.guilds.cache.get(guildId);
    if (guild) {
      const ch = guild.channels.cache.get(channelId);
      if (!ch) result = { ok: false, error: 'Salon introuvable sur ce serveur.' };
      else if (ch.type !== ChannelType.GuildAnnouncement) result = { ok: false, error: "Le salon sélectionné doit être un salon d'annonces Discord." };
      else {
        const perms = client.user ? ch.permissionsFor(client.user) : null;
        if (!perms?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
          result = { ok: false, error: "Le bot n'a pas les permissions Voir, Envoyer et Intégrer des liens dans ce salon." };
        } else {
          result = { ok: true, guildName: guild.name, channelName: ch.name };
        }
      }
    }
  }

  return result ?? { ok: false, error: 'Serveur introuvable dans le cache du bot.' };
}

/** Construit l'URL publique de la page Mises a jour pour un broadcast donne. */
export function buildUpdatesPageUrl(broadcastId?: string): string {
  const origin = dashboardOrigin().replace(/\/$/, '');
  return broadcastId ? `${origin}/updates?id=${encodeURIComponent(broadcastId)}` : `${origin}/updates`;
}

/**
 * Publie l'annonce en Components V2 (avec repli sur Embed classique si refuse)
 * dans le salon d'annonces source puis la crossposte vers tous les abonnes.
 */
async function sendAndCrosspostSource(
  client: Client,
  source: BroadcastSourceConfig,
  params: {
    broadcastId?: string;
    title: string;
    message: string;
    color: string;
    thumbnailUrl: string | null;
    imageUrl: string | null;
    footerText: string;
    hasPoll?: boolean;
    feedbackLabel?: string | null;
  },
  updatesUrl: string,
  linkLabel: string,
): Promise<DeliveryResult> {
  if (client.shard) {
    const results = await client.shard.broadcastEval<DeliveryResult | null, {
      guildId: string;
      channelId: string;
      embed: typeof params;
      updatesUrl: string;
      linkLabel: string;
    }>(
      async (shardClient, ctx) => {
        const guild = shardClient.guilds.cache.get(ctx.guildId);
        if (!guild) return null;
        const ch = guild.channels.cache.get(ctx.channelId);
        if (!ch || ch.type !== 5) {
          return {
            guildId: guild.id,
            guildName: guild.name,
            channelId: ctx.channelId,
            channelName: ch?.name ?? null,
            status: 'FAILED',
            reason: "Salon d'annonces source introuvable ou invalide.",
            messageId: null,
          };
        }

        try {
          const {
            ActionRowBuilder: ShardRow,
            ButtonBuilder: ShardButton,
            ButtonStyle: ShardButtonStyle,
            ContainerBuilder: ShardContainer,
            EmbedBuilder: ShardEmbed,
            MediaGalleryBuilder: ShardGallery,
            MediaGalleryItemBuilder: ShardGalleryItem,
            MessageFlags: ShardFlags,
            SectionBuilder: ShardSection,
            SeparatorBuilder: ShardSeparator,
            SeparatorSpacingSize: ShardSpacing,
            TextDisplayBuilder: ShardText,
            ThumbnailBuilder: ShardThumb,
          } = await import('discord.js');

          const newsCh = ch as import('discord.js').NewsChannel;
          const colorInt = parseInt(ctx.embed.color.replace('#', ''), 16) || 0x5865f2;

          let sent: import('discord.js').Message;
          try {
            const container = new ShardContainer().setAccentColor(colorInt);
            if (ctx.embed.thumbnailUrl) {
              container.addSectionComponents(
                new ShardSection()
                  .addTextDisplayComponents(new ShardText().setContent(`## ${ctx.embed.title}`))
                  .setThumbnailAccessory(new ShardThumb({ media: { url: ctx.embed.thumbnailUrl } })),
              );
            } else {
              container.addTextDisplayComponents(new ShardText().setContent(`## ${ctx.embed.title}`));
            }
            container.addSeparatorComponents(new ShardSeparator().setDivider(true).setSpacing(ShardSpacing.Small));
            container.addTextDisplayComponents(new ShardText().setContent(ctx.embed.message));
            if (ctx.embed.imageUrl) {
              container.addMediaGalleryComponents(
                new ShardGallery().addItems(new ShardGalleryItem({ media: { url: ctx.embed.imageUrl } })),
              );
            }
            container.addActionRowComponents(
              new ShardRow<import('discord.js').ButtonBuilder>().addComponents(
                new ShardButton()
                  .setStyle(ShardButtonStyle.Link)
                  .setLabel(ctx.linkLabel)
                  .setURL(ctx.updatesUrl),
              ),
            );
            container.addSeparatorComponents(new ShardSeparator().setDivider(false).setSpacing(ShardSpacing.Small));
            container.addTextDisplayComponents(
              new ShardText().setContent(`-# ${ctx.embed.footerText} • <t:${Math.floor(Date.now() / 1000)}:d>`),
            );

            sent = await newsCh.send({ components: [container], flags: ShardFlags.IsComponentsV2 });
          } catch {
            // Repli sur l'embed classique si le salon ou Discord refuse Components V2.
            const embed = new ShardEmbed()
              .setTitle(ctx.embed.title)
              .setDescription(ctx.embed.message)
              .setColor(colorInt)
              .setFooter({ text: ctx.embed.footerText })
              .setTimestamp();
            if (ctx.embed.thumbnailUrl) embed.setThumbnail(ctx.embed.thumbnailUrl);
            if (ctx.embed.imageUrl) embed.setImage(ctx.embed.imageUrl);
            const row = new ShardRow<import('discord.js').ButtonBuilder>().addComponents(
              new ShardButton().setStyle(ShardButtonStyle.Link).setLabel(ctx.linkLabel).setURL(ctx.updatesUrl),
            );
            sent = await newsCh.send({ embeds: [embed], components: [row] });
          }

          await sent.crosspost().catch((err: unknown) => {
            throw new Error(`Message envoyé mais publication (crosspost) refusée : ${(err as Error).message}`);
          });
          return {
            guildId: guild.id,
            guildName: guild.name,
            channelId: ch.id,
            channelName: ch.name,
            status: 'SENT',
            reason: null,
            messageId: sent.id,
          };
        } catch (err) {
          return {
            guildId: guild.id,
            guildName: guild.name,
            channelId: ch.id,
            channelName: ch.name,
            status: 'FAILED',
            reason: (err as Error).message?.slice(0, 300) ?? 'Erreur inconnue',
            messageId: null,
          };
        }
      },
      { context: { guildId: source.guildId, channelId: source.channelId, embed: params, updatesUrl, linkLabel } },
    );

    const found = results.find((r) => r !== null);
    return found ?? {
      guildId: source.guildId,
      guildName: source.guildId,
      channelId: source.channelId,
      channelName: null,
      status: 'FAILED',
      reason: 'Serveur source introuvable sur les shards.',
      messageId: null,
    };
  }

  const guild = client.guilds.cache.get(source.guildId);
  if (!guild) {
    return {
      guildId: source.guildId,
      guildName: source.guildId,
      channelId: source.channelId,
      channelName: null,
      status: 'FAILED',
      reason: 'Serveur source introuvable.',
      messageId: null,
    };
  }

  const ch = guild.channels.cache.get(source.channelId);
  if (!ch || ch.type !== ChannelType.GuildAnnouncement) {
    return {
      guildId: guild.id,
      guildName: guild.name,
      channelId: source.channelId,
      channelName: ch?.name ?? null,
      status: 'FAILED',
      reason: "Salon d'annonces source introuvable ou invalide.",
      messageId: null,
    };
  }

  try {
    const {
      ButtonBuilder,
      ButtonStyle,
      ContainerBuilder,
      MediaGalleryBuilder,
      MediaGalleryItemBuilder,
      SectionBuilder,
      SeparatorBuilder,
      SeparatorSpacingSize,
      TextDisplayBuilder,
      ThumbnailBuilder,
    } = await import('discord.js');

    const colorInt = parseInt(params.color.replace('#', ''), 16) || 0x5865f2;
    let sent;
    try {
      const container = new ContainerBuilder().setAccentColor(colorInt);
      if (params.thumbnailUrl) {
        container.addSectionComponents(
          new SectionBuilder()
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${params.title}`))
            .setThumbnailAccessory(new ThumbnailBuilder({ media: { url: params.thumbnailUrl } })),
        );
      } else {
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${params.title}`));
      }
      container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(SeparatorSpacingSize.Small));
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(params.message));
      if (params.imageUrl) {
        container.addMediaGalleryComponents(
          new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder({ media: { url: params.imageUrl } })),
        );
      }
      container.addActionRowComponents(
        new ActionRowBuilder<InstanceType<typeof ButtonBuilder>>().addComponents(
          new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(linkLabel).setURL(updatesUrl),
        ),
      );
      container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small));
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(`-# ${params.footerText} • <t:${Math.floor(Date.now() / 1000)}:d>`),
      );

      sent = await ch.send({ components: [container], flags: MessageFlags.IsComponentsV2 });
    } catch (v2Err) {
      logger.warn('Broadcast', `Envoi Components V2 refuse sur ${ch.id}, repli sur embed classique: ${(v2Err as Error).message}`);
      const embed = new EmbedBuilder()
        .setTitle(params.title)
        .setDescription(params.message)
        .setColor(params.color as ColorResolvable)
        .setFooter({ text: params.footerText })
        .setTimestamp();
      if (params.thumbnailUrl) embed.setThumbnail(params.thumbnailUrl);
      if (params.imageUrl) embed.setImage(params.imageUrl);
      const row = new ActionRowBuilder<InstanceType<typeof ButtonBuilder>>().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(linkLabel).setURL(updatesUrl),
      );
      sent = await ch.send({ embeds: [embed], components: [row] });
    }

    await sent.crosspost();
    return {
      guildId: guild.id,
      guildName: guild.name,
      channelId: ch.id,
      channelName: ch.name,
      status: 'SENT',
      reason: null,
      messageId: sent.id,
    };
  } catch (err) {
    return {
      guildId: guild.id,
      guildName: guild.name,
      channelId: ch.id,
      channelName: ch.name,
      status: 'FAILED',
      reason: (err as Error).message?.slice(0, 300) ?? 'Erreur inconnue',
      messageId: null,
    };
  }
}

export async function deliverBroadcastViaSource(
  client: Client,
  source: BroadcastSourceConfig,
  params: {
    broadcastId?: string;
    title: string;
    message: string;
    color: string;
    thumbnailUrl: string | null;
    imageUrl: string | null;
    footerText: string;
    hasPoll?: boolean;
    feedbackLabel?: string | null;
    translations?: BroadcastTranslations | null;
  },
  sourceEn: BroadcastSourceConfig | null = null,
): Promise<DeliveryResult[]> {
  const updatesUrl = buildUpdatesPageUrl(params.broadcastId);
  const linkLabel = params.hasPoll
    ? '📊 Voter sur le dashboard'
    : params.feedbackLabel
      ? `💬 ${params.feedbackLabel}`.slice(0, 80)
      : '📋 Voir sur le dashboard';

  // S'assurer avant le crosspost que chaque serveur connu est abonne au salon source.
  const followerDeliveries = await ensureFollowerDeliveries(client, { fr: source, en: sourceEn });
  const sourceDelivery = await sendAndCrosspostSource(client, source, params, updatesUrl, linkLabel);

  // Salon EN : la variante anglaise (le texte de base si elle manque) ; son echec ne bloque pas le francais.
  const enDelivery = sourceEn
    ? await sendAndCrosspostSource(client, sourceEn, { ...params, ...pickBroadcastText(params, params.translations, 'en') }, updatesUrl, linkLabel)
    : null;
  const sent = enDelivery ? [sourceDelivery, enDelivery] : [sourceDelivery];

  if (sourceDelivery.status === 'SENT') return [...sent, ...followerDeliveries];
  return [
    ...sent,
    ...followerDeliveries.map((d) => ({ ...d, status: 'FAILED' as const, reason: sourceDelivery.reason })),
  ];
}

/**
 * Envoie une notification dans la boite du dashboard (sans MP) a chaque
 * membre du staff distinct connu de Kotbo pour l'informer d'une MAJ ou d'un sondage.
 */
export async function notifyBroadcastToDashboardUsers(broadcast: {
  id: string;
  title: string;
  message: string;
  pollOptions: string[];
  feedbackLabel: string | null;
}): Promise<{ notified: number }> {
  const staffRows = await prisma.staffMember.findMany({
    distinct: ['userId'],
    select: { userId: true, guildId: true },
  });
  if (staffRows.length === 0) return { notified: 0 };

  const hasPoll = broadcast.pollOptions.length > 0;
  const hasFeedback = Boolean(broadcast.feedbackLabel);
  const plainPreview = resolveEmojiShortcodesToUnicode(broadcast.message)
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .replace(/[#*_`~>|]/g, '')
    .trim()
    .slice(0, 180);
  const suffix = hasPoll
    ? ' — Sondage ouvert sur la page Mises à jour.'
    : hasFeedback
      ? ' — Donnez votre avis sur la page Mises à jour.'
      : '';
  const notifMessage = `${plainPreview}${broadcast.message.length > 180 ? '…' : ''}${suffix}`;
  const link = `/updates?id=${broadcast.id}`;

  let notified = 0;
  for (let i = 0; i < staffRows.length; i += 25) {
    const batch = staffRows.slice(i, i + 25);
    const settled = await Promise.allSettled(
      batch.map((row) =>
        notify({
          guildId: row.guildId,
          userId: row.userId,
          kind: 'system.announcement',
          title: broadcast.title,
          message: notifMessage,
          severity: 'INFO',
          link,
          data: { broadcastId: broadcast.id, hasPoll, hasFeedback },
          // Jamais de MP pour les annonces globales.
          dm: false,
        }),
      ),
    );
    notified += settled.filter((r) => r.status === 'fulfilled' && r.value.notification !== null).length;
  }

  logger.info('Broadcast', `Notifications dashboard envoyées pour ${broadcast.id} : ${notified}/${staffRows.length} utilisateur(s).`);
  return { notified };
}

interface TargetChannelResolution {
  guildId: string;
  guildName: string;
  channelId: string | null;
  channelName: string | null;
  alreadySubscribed: boolean;
  preferredLocale?: string;
  skipReason?: string;
}

/**
 * Resout le salon cible d'un serveur et verifie s'il suit deja `sourceChannelId`.
 * Execute cote shard (ou localement) pour acceder au cache des salons et aux webhooks.
 */
async function resolveTargetChannelForFollow(
  client: Client,
  guildId: string,
  sourceChannelId: string,
  candidateIds: (string | null | undefined)[],
): Promise<TargetChannelResolution | null> {
  const candidates = candidateIds.filter((id): id is string => Boolean(id));

  if (client.shard) {
    const results = await client.shard.broadcastEval<TargetChannelResolution | null, {
      guildId: string;
      sourceChannelId: string;
      candidates: string[];
    }>(
      async (shardClient, ctx) => {
        const guild = shardClient.guilds.cache.get(ctx.guildId);
        if (!guild || !shardClient.user) return null;

        const hasWebhookPerms = (ch: import('discord.js').GuildBasedChannel) =>
          (ch.type === 0 || ch.type === 5)
          && ch.id !== ctx.sourceChannelId
          && Boolean(ch.permissionsFor(shardClient.user!)?.has(['ViewChannel', 'ManageWebhooks']));

        let target: import('discord.js').TextChannel | import('discord.js').NewsChannel | null = null;
        for (const id of ctx.candidates) {
          const ch = guild.channels.cache.get(id);
          if (ch && hasWebhookPerms(ch)) {
            target = ch as import('discord.js').TextChannel | import('discord.js').NewsChannel;
            break;
          }
        }

        if (!target && guild.systemChannelId) {
          const sys = guild.channels.cache.get(guild.systemChannelId);
          if (sys && hasWebhookPerms(sys)) {
            target = sys as import('discord.js').TextChannel | import('discord.js').NewsChannel;
          }
        }

        if (!target) {
          const everyoneRole = guild.roles.everyone;
          const eligible = guild.channels.cache
            .filter((ch): ch is import('discord.js').TextChannel | import('discord.js').NewsChannel => hasWebhookPerms(ch))
            .sort((a, b) => a.rawPosition - b.rawPosition);
          target = eligible.find((ch) => Boolean(ch.permissionsFor(everyoneRole)?.has('ViewChannel')))
            ?? eligible.first()
            ?? null;
        }

        if (!target) {
          return {
            guildId: guild.id,
            guildName: guild.name,
            channelId: null,
            channelName: null,
            alreadySubscribed: false,
            skipReason: 'Aucun salon avec la permission Gérer les webhooks.',
          };
        }

        try {
          const webhooks = await target.fetchWebhooks();
          const already = webhooks.some((w) => w.type === 2 && w.sourceChannel?.id === ctx.sourceChannelId);
          return {
            guildId: guild.id,
            guildName: guild.name,
            channelId: target.id,
            channelName: target.name,
            alreadySubscribed: already,
            preferredLocale: guild.preferredLocale,
          };
        } catch (err) {
          return {
            guildId: guild.id,
            guildName: guild.name,
            channelId: target.id,
            channelName: target.name,
            alreadySubscribed: false,
            skipReason: (err as Error).message?.slice(0, 200) ?? 'Lecture des webhooks impossible.',
          };
        }
      },
      { context: { guildId, sourceChannelId, candidates } },
    );
    return results.find((r) => r !== null) ?? null;
  }

  const guild = client.guilds.cache.get(guildId);
  if (!guild || !client.user) return null;

  const hasWebhookPerms = (ch: import('discord.js').GuildBasedChannel): ch is import('discord.js').TextChannel | import('discord.js').NewsChannel =>
    (ch.type === ChannelType.GuildText || ch.type === ChannelType.GuildAnnouncement)
    && ch.id !== sourceChannelId
    && Boolean(ch.permissionsFor(client.user!)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageWebhooks]));

  let target = candidates
    .map((id) => guild.channels.cache.get(id))
    .find((ch) => ch && hasWebhookPerms(ch));

  if (!target && guild.systemChannelId) {
    const sys = guild.channels.cache.get(guild.systemChannelId);
    if (sys && hasWebhookPerms(sys)) target = sys;
  }

  if (!target) {
    const everyoneRole = guild.roles.everyone;
    const eligible = guild.channels.cache
      .filter((ch) => hasWebhookPerms(ch))
      .sort((a, b) => a.rawPosition - b.rawPosition);
    target = eligible.find((ch) => Boolean(ch.permissionsFor(everyoneRole)?.has(PermissionFlagsBits.ViewChannel)))
      ?? eligible.first();
  }

  if (!target || (target.type !== ChannelType.GuildText && target.type !== ChannelType.GuildAnnouncement)) {
    return {
      guildId: guild.id,
      guildName: guild.name,
      channelId: null,
      channelName: null,
      alreadySubscribed: false,
      skipReason: 'Aucun salon avec la permission Gérer les webhooks.',
    };
  }

  try {
    const webhooks = await target.fetchWebhooks();
    const already = webhooks.some((w) => w.type === WebhookType.ChannelFollower && w.sourceChannel?.id === sourceChannelId);
    return {
      guildId: guild.id,
      guildName: guild.name,
      channelId: target.id,
      channelName: target.name,
      alreadySubscribed: already,
      preferredLocale: guild.preferredLocale,
    };
  } catch (err) {
    return {
      guildId: guild.id,
      guildName: guild.name,
      channelId: target.id,
      channelName: target.name,
      alreadySubscribed: false,
      skipReason: (err as Error).message?.slice(0, 200) ?? 'Lecture des webhooks impossible.',
    };
  }
}

const CHANNEL_PERMS_MESSAGE = 'Le bot a besoin des permissions Voir le salon et Gérer les webhooks dans ce salon.';

async function announceDefaultChannel(client: Client, channelId: string, locale: 'fr' | 'en'): Promise<void> {
  const url = buildUpdatesPageUrl();
  const content = m.x10_broadcast_default_channel_notice({ url }, { locale });
  await client.rest.post(Routes.channelMessages(channelId), { body: { content } })
    .catch((err: unknown) => logger.warn('Broadcast', `Message du salon par défaut non envoyé dans ${channelId} : ${(err as Error).message}`));
}

/** Retire l'abonnement au salon source dans un salon ; `false` si Discord refuse. */
async function unfollowChannel(client: Client, channelId: string, sourceChannelId: string): Promise<boolean> {
  try {
    const webhooks = await client.rest.get(Routes.channelWebhooks(channelId)) as { id: string; type: number; source_channel?: { id: string } }[];
    for (const webhook of webhooks) {
      if (webhook.type === WebhookType.ChannelFollower && webhook.source_channel?.id === sourceChannelId) {
        await client.rest.delete(Routes.webhook(webhook.id), { reason: 'Salon des notes de mise à jour déplacé' });
      }
    }
    return true;
  } catch (err) {
    // Salon supprime : plus rien a retirer.
    if ((err as { status?: number }).status === 404) return true;
    logger.warn('Broadcast', `Ancien abonnement non retiré dans ${channelId} : ${(err as Error).message}`);
    return false;
  }
}

/** Choix du salon des notes de mise a jour par un administrateur du serveur. */
export async function changeGuildBroadcastChannel(
  client: Client,
  guildId: string,
  channelId: string,
): Promise<{ ok: true; oldFollowKept: boolean } | { ok: false; error: string }> {
  const sources = await getBroadcastSources();
  const source = await pickSourceForGuild(client, guildId, sources);
  if (!source && sources.fr) {
    return { ok: false, error: 'Ce serveur publie les annonces : son salon source se règle côté administration.' };
  }
  const previous = (await prisma.guild.findUnique({ where: { id: guildId }, select: { broadcastChannelId: true } }))?.broadcastChannelId;

  if (source) {
    const result = await subscribeGuildToBroadcastSource(client, guildId, source.channelId, channelId);
    if (result.status !== 'SUBSCRIBED' && result.status !== 'ALREADY_SUBSCRIBED') {
      return { ok: false, error: result.reason ?? 'Abonnement impossible.' };
    }
  } else {
    const resolved = await resolveTargetChannelForFollow(client, guildId, '', [channelId]);
    if (resolved?.channelId !== channelId || resolved.skipReason) return { ok: false, error: CHANNEL_PERMS_MESSAGE };
  }

  await prisma.guild.upsert({
    where: { id: guildId },
    update: { broadcastChannelId: channelId },
    create: { id: guildId, broadcastChannelId: channelId },
  });

  if (!source || !previous || previous === channelId) return { ok: true, oldFollowKept: false };
  return { ok: true, oldFollowKept: !(await unfollowChannel(client, previous, source.channelId)) };
}

/**
 * Abonne un serveur au salon d'annonces source via Discord Channel Following.
 * Enregistre le salon retenu dans `Guild.broadcastChannelId` s'il n'etait pas encore defini.
 */
export async function subscribeGuildToBroadcastSource(
  client: Client,
  guildId: string,
  sourceChannelId: string,
  explicitChannelId?: string | null,
): Promise<BroadcastSubscribeResult> {
  const dbGuild = await prisma.guild.findUnique({
    where: { id: guildId },
    select: {
      broadcastChannelId: true,
      broadcastFollowedSourceId: true,
      newsChannelId: true,
      publicChannelId: true,
      staffAnnouncementChannelId: true,
      language: true,
    },
  });

  const candidates = explicitChannelId
    ? [explicitChannelId]
    : [
        dbGuild?.broadcastChannelId,
        dbGuild?.newsChannelId,
        dbGuild?.publicChannelId,
        dbGuild?.staffAnnouncementChannelId,
      ];

  const resolved = await resolveTargetChannelForFollow(client, guildId, sourceChannelId, candidates);
  if (!resolved) {
    confirmedSubscriptions.delete(guildId);
    failedSubscriptionRetryAt.set(guildId, Date.now() + RETRY_COOLDOWN_MS);
    return {
      guildId,
      guildName: guildId,
      channelId: null,
      channelName: null,
      status: 'SKIPPED',
      reason: 'Serveur introuvable dans le cache du bot.',
    };
  }

  // Un salon demande explicitement ne doit jamais retomber en silence sur un autre.
  const wrongChannel = Boolean(explicitChannelId) && resolved.channelId !== explicitChannelId;

  if (!resolved.channelId || resolved.skipReason || wrongChannel) {
    confirmedSubscriptions.delete(guildId);
    failedSubscriptionRetryAt.set(guildId, Date.now() + RETRY_COOLDOWN_MS);
    return {
      guildId: resolved.guildId,
      guildName: resolved.guildName,
      channelId: resolved.channelId,
      channelName: resolved.channelName,
      status: 'SKIPPED',
      reason: wrongChannel
        ? CHANNEL_PERMS_MESSAGE
        : resolved.skipReason ?? 'Aucun salon compatible.',
    };
  }

  if (resolved.alreadySubscribed) {
    if (!dbGuild?.broadcastChannelId || dbGuild.broadcastFollowedSourceId !== sourceChannelId) {
      const update = {
        ...(dbGuild?.broadcastChannelId ? {} : { broadcastChannelId: resolved.channelId }),
        broadcastFollowedSourceId: sourceChannelId,
      };
      await prisma.guild.upsert({
        where: { id: guildId },
        update,
        create: { id: guildId, broadcastChannelId: resolved.channelId, broadcastFollowedSourceId: sourceChannelId },
      }).catch(() => {});
    }
    confirmedSubscriptions.set(guildId, {
      sourceChannelId,
      guildName: resolved.guildName,
      channelId: resolved.channelId,
      channelName: resolved.channelName,
      verifiedAt: Date.now(),
    });
    failedSubscriptionRetryAt.delete(guildId);
    return {
      guildId: resolved.guildId,
      guildName: resolved.guildName,
      channelId: resolved.channelId,
      channelName: resolved.channelName,
      status: 'ALREADY_SUBSCRIBED',
      reason: null,
    };
  }

  // Déjà abonné à cette source et plus d'abonnement : le serveur l'a retiré sur Discord.
  // Seul un salon choisi au dashboard (ou une nouvelle source) le réabonne.
  if (!explicitChannelId && dbGuild?.broadcastFollowedSourceId === sourceChannelId) {
    confirmedSubscriptions.delete(guildId);
    failedSubscriptionRetryAt.set(guildId, Date.now() + RETRY_COOLDOWN_MS);
    return {
      guildId: resolved.guildId,
      guildName: resolved.guildName,
      channelId: resolved.channelId,
      channelName: resolved.channelName,
      status: 'SKIPPED',
      reason: 'Abonnement retiré par le serveur.',
    };
  }

  try {
    await client.rest.post(Routes.channelFollowers(sourceChannelId), {
      body: { webhook_channel_id: resolved.channelId },
      reason: 'Abonnement aux annonces globales Kotbo',
    });

    // Changement de langue : on quitte l'ancien salon source, sinon l'annonce arrive dans les deux langues.
    const previousSource = dbGuild?.broadcastFollowedSourceId;
    if (previousSource && previousSource !== sourceChannelId) {
      await unfollowChannel(client, resolved.channelId, previousSource);
    }

    await prisma.guild.upsert({
      where: { id: guildId },
      update: {
        ...(dbGuild?.broadcastChannelId ? {} : { broadcastChannelId: resolved.channelId }),
        broadcastFollowedSourceId: sourceChannelId,
      },
      create: { id: guildId, broadcastChannelId: resolved.channelId, broadcastFollowedSourceId: sourceChannelId },
    }).catch(() => {});
    if (!dbGuild?.broadcastChannelId) {
      // Salon choisi par defaut : on le signale une fois, avec le lien pour en changer.
      if (!explicitChannelId) {
        await announceDefaultChannel(client, resolved.channelId, pickBroadcastLocale(dbGuild?.language, resolved.preferredLocale));
      }
    }

    confirmedSubscriptions.set(guildId, {
      sourceChannelId,
      guildName: resolved.guildName,
      channelId: resolved.channelId,
      channelName: resolved.channelName,
      verifiedAt: Date.now(),
    });
    failedSubscriptionRetryAt.delete(guildId);

    return {
      guildId: resolved.guildId,
      guildName: resolved.guildName,
      channelId: resolved.channelId,
      channelName: resolved.channelName,
      status: 'SUBSCRIBED',
      reason: null,
    };
  } catch (err) {
    confirmedSubscriptions.delete(guildId);
    failedSubscriptionRetryAt.set(guildId, Date.now() + RETRY_COOLDOWN_MS);
    return {
      guildId: resolved.guildId,
      guildName: resolved.guildName,
      channelId: resolved.channelId,
      channelName: resolved.channelName,
      status: 'FAILED',
      reason: (err as Error).message?.slice(0, 300) ?? "Échec de l'abonnement Discord.",
    };
  }
}

async function ensureFollowerDeliveries(
  client: Client,
  sources: BroadcastSources,
): Promise<DeliveryResult[]> {
  const guildIds = await collectFollowerGuildIds(client, sources);
  const now = Date.now();
  const out: DeliveryResult[] = [];

  for (const guildId of guildIds) {
    const source = await pickSourceForGuild(client, guildId, sources);
    if (!source) continue;
    const cached = confirmedSubscriptions.get(guildId);
    if (cached && cached.sourceChannelId === source.channelId && now - cached.verifiedAt < SUBSCRIPTION_CACHE_TTL_MS) {
      out.push({
        guildId,
        guildName: cached.guildName,
        channelId: cached.channelId,
        channelName: cached.channelName,
        status: 'SENT',
        reason: null,
        messageId: null,
      });
      continue;
    }

    const sub = await subscribeGuildToBroadcastSource(client, guildId, source.channelId);
    out.push({
      guildId: sub.guildId,
      guildName: sub.guildName,
      channelId: sub.channelId,
      channelName: sub.channelName,
      status: sub.status === 'SUBSCRIBED' || sub.status === 'ALREADY_SUBSCRIBED'
        ? 'SENT'
        : sub.status === 'SKIPPED'
          ? 'SKIPPED'
          : 'FAILED',
      reason: sub.reason,
      messageId: null,
    });
  }

  return out;
}

/** Abonne tous les serveurs connus du bot au salon d'annonces source configure. */
export async function subscribeAllGuildsToBroadcastSource(
  client: Client,
  options?: { maxImmediate?: number },
): Promise<BroadcastSubscribeAllSummary> {
  const sources = await getBroadcastSources();
  const targetIds = await collectFollowerGuildIds(client, sources);
  const batch = options?.maxImmediate && targetIds.length > options.maxImmediate
    ? targetIds.slice(0, options.maxImmediate)
    : targetIds;
  const pending = targetIds.length - batch.length;
  const results: BroadcastSubscribeResult[] = [];

  // Traitement sequentiel : `client.rest` gere le rate-limit Discord sans saturer les webhooks.
  for (const guildId of batch) {
    const source = await pickSourceForGuild(client, guildId, sources);
    if (source) results.push(await subscribeGuildToBroadcastSource(client, guildId, source.channelId));
  }

  return {
    total: results.length,
    subscribed: results.filter((r) => r.status === 'SUBSCRIBED').length,
    alreadySubscribed: results.filter((r) => r.status === 'ALREADY_SUBSCRIBED').length,
    skipped: results.filter((r) => r.status === 'SKIPPED').length,
    failed: results.filter((r) => r.status === 'FAILED').length,
    ...(pending > 0 ? { pending } : {}),
    results,
  };
}

/** Abonne automatiquement un serveur nouvellement rejoint si un salon source est configure. */
export async function subscribeGuildIfBroadcastSourceConfigured(client: Client, guildId: string): Promise<void> {
  const source = await pickSourceForGuild(client, guildId, await getBroadcastSources());
  if (!source) return;
  const res = await subscribeGuildToBroadcastSource(client, guildId, source.channelId);
  if (res.status === 'SUBSCRIBED') {
    logger.info('Broadcast', `Serveur ${res.guildName} (${guildId}) abonné automatiquement au salon source (${res.channelName ?? res.channelId}).`);
  } else if (res.status === 'FAILED') {
    logger.warn('Broadcast', `Abonnement auto échoué pour ${res.guildName} (${guildId}) : ${res.reason}`);
  }
}

/**
 * Rattrape progressivement les serveurs non encore abonnes au salon source
 * (nouveaux droits accordes, redemarrage, ou lot differe apres selection de la source).
 */
export async function syncPendingBroadcastSubscriptions(
  client: Client,
  batchSize = SYNC_BATCH_SIZE,
): Promise<{ checked: number; subscribed: number }> {
  if (subscriptionSyncRunning) return { checked: 0, subscribed: 0 };
  subscriptionSyncRunning = true;
  try {
    const sources = await getBroadcastSources();
    if (!sources.fr) return { checked: 0, subscribed: 0 };

    const now = Date.now();
    const pendingIds = (await collectFollowerGuildIds(client, sources)).filter((id) => {
      const cached = confirmedSubscriptions.get(id);
      if (cached && now - cached.verifiedAt < SUBSCRIPTION_CACHE_TTL_MS) return false;
      const retryAt = failedSubscriptionRetryAt.get(id);
      if (retryAt && now < retryAt) return false;
      return true;
    });

    let subscribed = 0;
    const batch = pendingIds.slice(0, batchSize);
    for (const guildId of batch) {
      const source = await pickSourceForGuild(client, guildId, sources);
      if (!source) continue;
      const res = await subscribeGuildToBroadcastSource(client, guildId, source.channelId);
      if (res.status === 'SUBSCRIBED') subscribed++;
    }

    if (subscribed > 0) {
      logger.info('Broadcast', `Synchronisation progressive : ${subscribed} serveur(s) abonné(s) au salon source (${batch.length} vérifié(s)).`);
    }
    return { checked: batch.length, subscribed };
  } finally {
    subscriptionSyncRunning = false;
  }
}

/**
 * Reprend les annonces programmees arrivees a echeance.
 *
 * Le scheduler tourne dans le processus qui porte l'API : un redemarrage ne
 * perd rien puisque l'etat vit en base, l'envoi est simplement repris au tick
 * suivant.
 */
export function startBroadcastScheduler(client: Client): () => void {
  const TICK_MS = 60_000;

  const tick = async () => {
    try {
      const due = await prisma.broadcastLog.findMany({
        where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() } },
        orderBy: { scheduledAt: 'asc' },
        take: 5,
      });

      for (const broadcast of due) {
        // Verrou optimiste : seul le tick qui reussit la transition envoie.
        const claimed = await prisma.broadcastLog.updateMany({
          where: { id: broadcast.id, status: 'SCHEDULED' },
          data: { status: 'SENDING', startedAt: new Date() },
        });
        if (claimed.count === 0) continue;

        try {
          const { fr: sourceConfig, en: sourceEn } = await getBroadcastSources();
          if (!sourceConfig) throw new Error(NO_BROADCAST_SOURCE_MESSAGE);
          const conflict = sourceModeConflict({
            target: broadcast.target as BroadcastTarget,
            pollOptions: broadcast.pollOptions,
            feedbackLabel: broadcast.feedbackLabel,
          });
          if (conflict) throw new Error(conflict);

          const deliveries = await deliverBroadcastViaSource(client, sourceConfig, {
            broadcastId: broadcast.id,
            title: broadcast.title,
            message: resolveEmojiShortcodes(broadcast.message),
            color: broadcast.color,
            thumbnailUrl: broadcast.thumbnailUrl,
            imageUrl: broadcast.imageUrl,
            footerText: broadcast.footerText ?? DEFAULT_BROADCAST_FOOTER,
            hasPoll: broadcast.pollOptions.length > 0,
            feedbackLabel: broadcast.feedbackLabel,
            translations: broadcast.translations as BroadcastTranslations | null,
          }, sourceEn);
          const { successCount } = await finalizeBroadcast(broadcast.id, deliveries, deliveries.length);
          await markBroadcastMediaUsed([broadcast.imageUrl, broadcast.thumbnailUrl, (broadcast.translations as BroadcastTranslations | null)?.en?.imageUrl]);
          if (successCount > 0) {
            void notifyBroadcastToDashboardUsers({
              id: broadcast.id,
              title: broadcast.title,
              message: resolveEmojiShortcodes(broadcast.message),
              pollOptions: broadcast.pollOptions,
              feedbackLabel: broadcast.feedbackLabel,
            }).catch((err) => logger.warn('Broadcast', `Notifications dashboard en échec pour ${broadcast.id}: ${(err as Error).message}`));
          }
          logger.info('Broadcast', `Annonce programmee ${broadcast.id} publiee sur le salon source ${sourceConfig.channelId}`);
        } catch (err) {
          await prisma.broadcastLog.update({
            where: { id: broadcast.id },
            data: { status: 'FAILED', finishedAt: new Date() },
          }).catch(() => {});
          logger.error('Broadcast', `Annonce programmee ${broadcast.id} en echec:`, err);
        }
      }

      if (client.shard || client.isReady()) {
        await syncPendingBroadcastSubscriptions(client);
      }
    } catch (err) {
      logger.warn('Broadcast', `Tick du planificateur en echec: ${(err as Error).message}`);
    }
  };

  const timer = setInterval(() => { void tick(); }, TICK_MS);
  timer.unref?.();
  void tick();

  return () => clearInterval(timer);
}
