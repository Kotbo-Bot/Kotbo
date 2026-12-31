/**
 * Sticky bot : maintient un message en dernière position d'un salon.
 *
 * Principe : on compte les messages postés dans le salon depuis le dernier
 * envoi du sticky. Au-delà du seuil configuré, l'ancien envoi est supprimé et
 * le message est republié - il redevient donc le dernier message visible.
 *
 * Le compteur vit en mémoire (un write DB par message serait ruineux) ; seul
 * `lastMessageId` est persisté, pour pouvoir nettoyer l'ancien sticky après un
 * redémarrage du bot.
 */

import {
  ChannelType,
  DiscordAPIError,
  EmbedBuilder,
  PermissionFlagsBits,
  WebhookClient,
  type APIEmbed,
  type Client,
  type GuildTextBasedChannel,
  type MessageCreateOptions,
  type NewsChannel,
  type TextChannel,
} from 'discord.js';
import type { StickyMessage } from '@prisma/client';
import * as m from '../../lib/paraglide/messages.js';
import prisma from '../../utils/db.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { cache } from '../../utils/cache.js';
import { logger } from '../../utils/logger.js';
import { withLock } from '../../utils/keyedLock.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { resolvePlaceholders } from '../../utils/placeholders.js';
import { openSecret, sealSecret } from '../../utils/secretBox.js';

/** TTL du cache de configuration. Invalidé explicitement par le dashboard. */
const CONFIG_TTL_SECONDS = 300;

/** Compteur de messages depuis le dernier envoi, par salon. */
const pendingCounts = new Map<string, number>();
/**
 * Renvoi après inactivité, par salon : chaque message réarme le minuteur.
 * shortcut: perdu au redémarrage (comme le compteur), le prochain message le réarme.
 */
const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * Renvoi en cours, par salon : évite les doublons sur les rafales.
 * shortcut: par processus ; un salon n'est servi que par celui de son shard, un verrou Redis s'impose si cela change.
 */
const reposting = new Map<string, Promise<string | null>>();
/**
 * Envoi sticky en place, par salon, pour que l'autothread ne lui ouvre pas de
 * fil : le sticky remonte à chaque seuil, chaque renvoi laisserait sinon un fil
 * vide derrière lui.
 *
 * Indexé par salon et non par message : un salon n'a qu'un sticky à la fois, et
 * un ensemble d'identifiants grossissait à chaque renvoi sans jamais se vider.
 */
const stickyMessageByChannel = new Map<string, string>();

function trackStickyMessage(channelId: string, messageId: string | null): void {
  if (messageId) stickyMessageByChannel.set(channelId, messageId);
  else stickyMessageByChannel.delete(channelId);
}

/**
 * Ce message est-il le sticky actuellement affiché dans son salon ?
 *
 * La carte mémoire n'est celle que du processus qui a posté. En mode distribué
 * l'autothread peut tourner ailleurs, d'où le repli sur la configuration
 * persistée, qui porte `lastMessageId`. Un renvoi en cours est attendu : Discord
 * peut annoncer le message avant de rendre son identifiant.
 */
export async function isStickyMessage(
  guildId: string,
  channelId: string,
  messageId: string,
): Promise<boolean> {
  await reposting.get(channelId)?.catch(() => null);
  if (stickyMessageByChannel.get(channelId) === messageId) return true;

  const stickies = await getGuildStickies(guildId);
  return stickies.some((sticky) => sticky.channelId === channelId && sticky.lastMessageId === messageId);
}

function cacheKey(guildId: string): string {
  return `guild:${guildId}:sticky`;
}

/** Configurations sticky d'une guilde, indexées par salon. */
async function getGuildStickies(guildId: string): Promise<StickyMessage[]> {
  const cached = await cache.get<StickyMessage[]>(cacheKey(guildId));
  if (cached) return cached;

  const rows = await prisma.stickyMessage.findMany({ where: { guildId } }).catch((err) => {
    logger.error('Sticky', `Lecture des sticky de ${guildId} impossible`, err);
    return null;
  });
  if (!rows) return [];

  await cache.set(cacheKey(guildId), rows, CONFIG_TTL_SECONDS);
  return rows;
}

/** Date de fin dépassée ? Le cache Redis rend les dates en chaîne, d'où le passage par `Date`. */
export function isStickyExpired(sticky: Pick<StickyMessage, 'expiresAt'>, now = new Date()): boolean {
  return !!sticky.expiresAt && new Date(sticky.expiresAt) <= now;
}

/**
 * Lit la date de fin saisie. Une date passée n'est refusée que si le message
 * est actif : un message terminé doit pouvoir être modifié sans être relancé.
 */
export function parseStickyExpiry(
  value: string | Date | null | undefined,
  enabled: boolean,
  now = new Date(),
): { ok: true; expiresAt: Date | null } | { ok: false } {
  if (!value) return { ok: true, expiresAt: null };
  const expiresAt = new Date(value);
  if (Number.isNaN(expiresAt.getTime()) || (enabled && expiresAt <= now)) return { ok: false };
  return { ok: true, expiresAt };
}

/** À appeler après toute écriture depuis le dashboard ou une commande. */
export async function invalidateStickyCache(guildId: string): Promise<void> {
  await cache.delete(cacheKey(guildId));
}

/** Remet à zéro le compteur mémoire d'un salon (suppression, renvoi manuel). */
export function resetStickyCounter(channelId: string): void {
  pendingCounts.delete(channelId);
  clearTimeout(idleTimers.get(channelId));
  idleTimers.delete(channelId);
}

// ── Payload JSON Discord ────────────────────────────────────────────────────

/** Taille maximale du JSON saisi : de quoi écrire dix embeds complets. */
export const STICKY_JSON_MAX_LENGTH = 65536;

/** Drapeau « composants v2 » : seul drapeau de message qu'on laisse passer. */
const IS_COMPONENTS_V2 = 1 << 15;

export type StickyJsonPayload = {
  content?: string;
  embeds?: APIEmbed[];
  components?: unknown[];
  flags?: number;
};

/**
 * Lit le JSON saisi dans le dashboard et n'en garde que ce qu'un message peut
 * porter : texte, embeds, composants. Les mentions sont coupées à l'envoi,
 * quel que soit le JSON. Retourne une erreur lisible sinon.
 */
export function parseStickyJsonPayload(raw: string): { ok: true; payload: StickyJsonPayload } | { ok: false; error: string } {
  if (raw.length > STICKY_JSON_MAX_LENGTH) return { ok: false, error: 'JSON trop long (65 536 caractères au maximum).' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'JSON invalide : vérifie les guillemets et les virgules.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Le JSON doit être un objet, par exemple { "content": "…" }.' };
  }
  const input = parsed as Record<string, unknown>;
  const payload: StickyJsonPayload = {};

  if (input.content !== undefined) {
    if (typeof input.content !== 'string') return { ok: false, error: '« content » doit être du texte.' };
    if (input.content.length > 2000) return { ok: false, error: '« content » dépasse 2 000 caractères.' };
    payload.content = input.content;
  }
  if (input.embeds !== undefined) {
    if (!Array.isArray(input.embeds) || input.embeds.some((e) => !e || typeof e !== 'object')) {
      return { ok: false, error: '« embeds » doit être une liste d’objets.' };
    }
    if (input.embeds.length > 10) return { ok: false, error: 'Dix embeds au maximum.' };
    payload.embeds = input.embeds as APIEmbed[];
  }
  if (input.components !== undefined) {
    if (!Array.isArray(input.components)) return { ok: false, error: '« components » doit être une liste.' };
    if (input.components.length > 40) return { ok: false, error: 'Trop de composants (40 au maximum).' };
    payload.components = input.components;
  }
  if (input.flags !== undefined) {
    if (input.flags !== IS_COMPONENTS_V2) return { ok: false, error: 'Seul le drapeau 32768 (composants v2) est accepté.' };
    payload.flags = IS_COMPONENTS_V2;
  }
  if (!payload.content && !payload.embeds?.length && !payload.components?.length) {
    return { ok: false, error: 'Le JSON ne contient rien à publier (content, embeds ou components).' };
  }
  return { ok: true, payload };
}

function buildPayload(sticky: StickyMessage, channel: GuildTextBasedChannel): MessageCreateOptions {
  const resolve = (text: string) => resolvePlaceholders(text, { guild: channel.guild });
  const allowedMentions = { parse: [] as never[] };

  if (sticky.jsonEnabled && sticky.jsonPayload) {
    const parsed = parseStickyJsonPayload(sticky.jsonPayload);
    if (parsed.ok) {
      const { payload } = parsed;
      return {
        content: payload.content ? resolve(payload.content) : undefined,
        embeds: payload.embeds?.map((embed) => ({
          ...embed,
          title: embed.title ? resolve(embed.title).slice(0, 256) : embed.title,
          description: embed.description ? resolve(embed.description).slice(0, 4096) : embed.description,
        })),
        components: payload.components as MessageCreateOptions['components'],
        flags: payload.flags as MessageCreateOptions['flags'],
        allowedMentions,
      };
    }
    logger.warn('Sticky', `JSON du sticky de ${sticky.channelId} illisible, repli sur le texte.`);
  }

  const content = resolve(sticky.content ?? '');
  if (!sticky.embedEnabled) {
    return { content, allowedMentions };
  }

  const embed = new EmbedBuilder().setDescription(content || '​');
  if (sticky.embedTitle) {
    embed.setTitle(resolve(sticky.embedTitle).slice(0, 256));
  }
  if (/^#[0-9a-fA-F]{6}$/.test(sticky.embedColor)) {
    embed.setColor(Number.parseInt(sticky.embedColor.slice(1), 16));
  }
  return { embeds: [embed], allowedMentions };
}

// ── Identité par webhook ────────────────────────────────────────────────────

/**
 * Webhook du salon par lequel le sticky publie. Repris s'il existe encore,
 * recréé sinon ; le jeton est stocké scellé. Null si le bot n'a pas la
 * permission Gérer les webhooks : le sticky repasse alors par le bot.
 */
async function ensureStickyWebhook(
  channel: TextChannel | NewsChannel,
  sticky: StickyMessage,
): Promise<WebhookClient | null> {
  const me = channel.guild.members.me;
  if (!me?.permissionsIn(channel).has(PermissionFlagsBits.ManageWebhooks)) return null;

  if (sticky.webhookId && sticky.webhookToken) {
    const token = openSecret(sticky.webhookToken);
    const hooks = await channel.fetchWebhooks().catch(() => null);
    if (token && hooks?.has(sticky.webhookId)) return new WebhookClient({ id: sticky.webhookId, token });
  }

  const hook = await channel.createWebhook({ name: 'Kotbo · sticky', reason: m.y4_sticky_webhook_create_reason({}, { locale: await resolveGuildLocale(channel.guild.id, channel.guild.preferredLocale) }) }).catch(() => null);
  if (!hook?.token) return null;
  await prisma.stickyMessage.update({
    where: { id: sticky.id },
    data: { webhookId: hook.id, webhookToken: sealSecret(hook.token) },
  }).catch(() => null);
  sticky.webhookId = hook.id;
  return new WebhookClient({ id: hook.id, token: hook.token });
}

function resolveChannel(client: Client, channelId: string): GuildTextBasedChannel | null {
  const channel = client.channels.cache.get(channelId);
  if (!channel) return null;
  if (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement) return null;
  return channel as GuildTextBasedChannel;
}

/**
 * Retire l'envoi précédent. Un message du webhook se supprime par le webhook
 * (le bot n'a pas forcément Gérer les messages) ; un message du bot, par le
 * bot - cas d'un sticky qui vient de changer d'identité.
 */
async function deletePreviousSticky(
  channel: GuildTextBasedChannel,
  sticky: StickyMessage,
  webhook: WebhookClient | null,
): Promise<void> {
  if (!sticky.lastMessageId) return;
  const previous = await channel.messages.fetch(sticky.lastMessageId).catch(() => null);
  if (!previous) return;
  if (webhook && previous.webhookId === webhook.id) {
    await webhook.deleteMessage(previous.id).catch(() => null);
    return;
  }
  await previous.delete().catch(() => null);
}

/**
 * Republie le sticky d'un salon : suppression de l'ancien envoi puis nouvel
 * envoi. Retourne l'id du nouveau message, ou null si l'envoi a échoué.
 */
export async function repostSticky(
  client: Client,
  sticky: StickyMessage,
  options: { force?: boolean; onRejected?: (detail: string) => void } = {},
): Promise<string | null> {
  const channel = resolveChannel(client, sticky.channelId);
  if (!channel) return null;

  const me = channel.guild.members.me ?? (await channel.guild.members.fetchMe().catch(() => null));
  if (!me) return null;
  const perms = me.permissionsIn(channel);
  if (!perms.has(PermissionFlagsBits.ViewChannel) || !perms.has(PermissionFlagsBits.SendMessages)) {
    return null;
  }
  if ((sticky.embedEnabled || sticky.jsonEnabled) && !perms.has(PermissionFlagsBits.EmbedLinks)) return null;

  // Cooldown : protège des rate limits quand un salon s'emballe. Le compteur
  // n'est pas remis à zéro, le renvoi aura donc lieu au message suivant.
  // `lastPostedAt` revient en chaîne ISO quand la config sort du cache Redis :
  // on repasse systématiquement par le constructeur Date.
  if (!options.force && sticky.lastPostedAt) {
    const elapsed = Date.now() - new Date(sticky.lastPostedAt as unknown as string).getTime();
    if (elapsed < sticky.cooldownSeconds * 1000) return null;
  }

  // Renvoi automatique : celui en cours suffit. Demandé par le staff : il attend son tour, avec son nouveau texte.
  if (!options.force && reposting.has(sticky.channelId)) return null;

  const run = withLock(`sticky:${sticky.channelId}`, async () => {
    // L'envoi précédent a pu changer depuis la lecture : c'est lui qu'il faut retirer.
    const fresh = await prisma.stickyMessage.findUnique({ where: { id: sticky.id }, select: { lastMessageId: true } });
    if (!fresh) return null;
    sticky.lastMessageId = fresh.lastMessageId;

    const payload = buildPayload(sticky, channel);
    const webhook = sticky.webhookEnabled
      ? await ensureStickyWebhook(channel as TextChannel | NewsChannel, sticky)
      : null;

    const failed = (err: unknown) => {
      logger.error('Sticky', `Envoi du sticky impossible dans ${sticky.channelId}`, err);
      // Message vide ou champ invalide : l'erreur porte sur le JSON saisi, on la rend à son auteur.
      if (err instanceof DiscordAPIError && (err.code === 50006 || err.code === 50035)) {
        options.onRejected?.(err.message.slice(0, 500));
      }
      return null;
    };

    const sent = webhook
      ? await webhook.send({
        ...payload,
        // Sans ce paramètre, Discord ignore les composants d'un envoi par webhook.
        withComponents: !!payload.components?.length,
        username: sticky.webhookName || channel.guild.members.me?.displayName || undefined,
        avatarURL: sticky.webhookAvatarUrl || undefined,
      } as Parameters<WebhookClient['send']>[0]).catch(failed)
      : await channel.send(payload).catch(failed);
    // Un envoi non enregistré ne serait jamais retiré : dans ce cas, c'est lui qui repart.
    const saved = !!sent && await prisma.stickyMessage.update({
      where: { id: sticky.id },
      data: { lastMessageId: sent.id, lastPostedAt: new Date() },
    }).then(() => true, (err: unknown) => {
      logger.error('Sticky', `Envoi du sticky non enregistré dans ${sticky.channelId}`, err);
      return false;
    });
    // L'ancien envoi ne part qu'une fois le nouveau accepté : un refus ne vide pas le salon.
    if (sent) await deletePreviousSticky(channel, saved ? sticky : { ...sticky, lastMessageId: sent.id }, webhook);
    webhook?.destroy();
    if (!sent || !saved) return null;
    trackStickyMessage(sticky.channelId, sent.id);
    await invalidateStickyCache(sticky.guildId);

    pendingCounts.delete(sticky.channelId);
    return sent.id;
  });
  reposting.set(sticky.channelId, run);
  try {
    return await run;
  } finally {
    if (reposting.get(sticky.channelId) === run) reposting.delete(sticky.channelId);
  }
}

/**
 * Compte un message dans le salon et déclenche le renvoi au franchissement du
 * seuil. Appelé pour chaque message de guilde, hors messages du bot lui-même.
 */
export async function handleStickyMessage(
  client: Client,
  guildId: string,
  channelId: string,
  authorId: string,
): Promise<void> {
  // Ne jamais compter nos propres envois : le sticky se relancerait lui-même.
  if (authorId === client.user?.id) return;

  const stickies = await getGuildStickies(guildId);
  if (stickies.length === 0) return;

  const sticky = stickies.find((s) => s.channelId === channelId);
  if (!sticky || !sticky.enabled || isStickyExpired(sticky)) return;
  if (!(sticky.jsonEnabled ? sticky.jsonPayload?.trim() : sticky.content.trim())) return;
  // Un message de webhook a pour auteur le webhook : sans ce garde-fou, chaque
  // renvoi du sticky compterait comme un message et le relancerait.
  if (sticky.webhookId && authorId === sticky.webhookId) return;

  if (sticky.idleRepostMinutes > 0) {
    clearTimeout(idleTimers.get(channelId));
    idleTimers.set(channelId, setTimeout(() => {
      idleTimers.delete(channelId);
      void repostAfterIdle(client, guildId, channelId);
    }, sticky.idleRepostMinutes * 60_000));
    return;
  }

  const count = (pendingCounts.get(channelId) ?? 0) + 1;
  pendingCounts.set(channelId, count);
  if (count < Math.max(1, sticky.messageThreshold)) return;

  await repostSticky(client, sticky);
}

/**
 * Fin du délai d'inactivité : relit la configuration, qui a pu changer depuis
 * l'armement. Le délai espace déjà les renvois, d'où le `force`.
 */
async function repostAfterIdle(client: Client, guildId: string, channelId: string): Promise<void> {
  try {
    const sticky = (await getGuildStickies(guildId)).find((s) => s.channelId === channelId);
    if (!sticky?.enabled || isStickyExpired(sticky) || sticky.idleRepostMinutes <= 0) return;
    if (!(await isModuleEnabled(guildId, 'auto_thread'))) return;
    await repostSticky(client, sticky, { force: true });
  } catch (err) {
    logger.error('Sticky', `Renvoi après inactivité impossible dans ${channelId}`, err);
  }
}

/** Client du webhook enregistré, sans appel à Discord. Null s'il n'y en a pas. */
function storedWebhook(sticky: StickyMessage): WebhookClient | null {
  if (!sticky.webhookId || !sticky.webhookToken) return null;
  const token = openSecret(sticky.webhookToken);
  return token ? new WebhookClient({ id: sticky.webhookId, token }) : null;
}

/**
 * Supprime le sticky encore affiché dans un salon (désactivation, suppression
 * de la configuration depuis le dashboard).
 */
export async function clearStickyMessage(client: Client, sticky: StickyMessage): Promise<void> {
  resetStickyCounter(sticky.channelId);
  trackStickyMessage(sticky.channelId, null);
  if (!sticky.lastMessageId) return;

  const channel = resolveChannel(client, sticky.channelId);
  if (!channel) return;

  const webhook = storedWebhook(sticky);
  await deletePreviousSticky(channel, sticky, webhook);
  webhook?.destroy();
}

/**
 * Retire les messages collants arrivés à leur date de fin, pour les serveurs
 * que ce processus voit. Appelé chaque minute. La configuration reste, inactive.
 */
export async function expireStickies(client: Client, now = new Date()): Promise<void> {
  const expired = await prisma.stickyMessage.findMany({
    where: { guildId: { in: [...client.guilds.cache.keys()] }, enabled: true, expiresAt: { lte: now } },
  });
  for (const sticky of expired) {
    try {
      // Réservé avant de retirer : une date repoussée entre-temps par le staff l'emporte.
      const { count } = await prisma.stickyMessage.updateMany({
        where: { id: sticky.id, enabled: true, expiresAt: { lte: now } },
        data: { enabled: false },
      });
      if (!count) continue;
      await invalidateStickyCache(sticky.guildId);
      await clearStickyMessage(client, sticky);
      await prisma.stickyMessage.update({ where: { id: sticky.id }, data: { lastMessageId: null } });
      await invalidateStickyCache(sticky.guildId);
    } catch (err) {
      logger.error('Sticky', `Retrait du sticky terminé de ${sticky.channelId} impossible`, err);
    }
  }
}

/**
 * Supprime le webhook créé pour le sticky (suppression de la configuration ou
 * retour à l'identité du bot) : il ne servirait plus qu'à encombrer la liste
 * des intégrations du salon.
 */
export async function deleteStickyWebhook(sticky: StickyMessage): Promise<void> {
  const webhook = storedWebhook(sticky);
  if (!webhook) return;
  const locale = await resolveGuildLocale(sticky.guildId);
  await webhook.delete(m.y4_sticky_webhook_delete_reason({}, { locale })).catch(() => null);
  webhook.destroy();
}

export type StickyInput = {
  channelId?: string;
  enabled?: boolean;
  content?: string;
  embedEnabled?: boolean;
  embedTitle?: string | null;
  embedColor?: string;
  messageThreshold?: number;
  cooldownSeconds?: number;
  idleRepostMinutes?: number;
  /** Date de fin ; vide, le message reste sans limite. */
  expiresAt?: string | Date | null;
  jsonEnabled?: boolean;
  jsonPayload?: string | null;
  webhookEnabled?: boolean;
  webhookName?: string | null;
  webhookAvatarUrl?: string | null;
};

export type StickySaveResult =
  | { ok: false; error: string; code: string; params?: Record<string, string> }
  | { ok: true; sticky: Omit<StickyMessage, 'webhookToken'>; channelName: string; posted: boolean; rejection: string };

/**
 * Valide, enregistre et publie le sticky d'un salon. Partagé par le dashboard et
 * le MCP. Remplace toute la configuration : un champ absent reprend son défaut.
 */
export async function saveSticky(client: Client, guildId: string, body: StickyInput): Promise<StickySaveResult> {
  const channelId = (body?.channelId || '').trim();
  if (!channelId) {
    return { ok: false, error: 'Salon manquant', code: 'tv_sticky_channel_missing' };
  }

  const discordGuild = client.guilds.cache.get(guildId);
  const channel = discordGuild?.channels.cache.get(channelId);
  if (!channel || (channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)) {
    return { ok: false, error: 'Salon textuel introuvable sur ce serveur', code: 'tv_sticky_channel_invalid' };
  }

  const content = (body?.content ?? '').slice(0, 2000);
  const jsonEnabled = !!body?.jsonEnabled;
  const jsonPayload = typeof body?.jsonPayload === 'string' ? body.jsonPayload.slice(0, STICKY_JSON_MAX_LENGTH) : '';
  if (jsonEnabled) {
    const parsed = parseStickyJsonPayload(jsonPayload);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error, code: 'tv_sticky_json_invalid', params: { detail: parsed.error } };
    }
  } else if (!content.trim()) {
    return { ok: false, error: 'Le message sticky ne peut pas être vide', code: 'tv_sticky_empty' };
  }

  // Discord refuse un nom de webhook qui contient « discord » ou « clyde ».
  const webhookEnabled = !!body?.webhookEnabled;
  const webhookName = (body?.webhookName ?? '').trim().slice(0, 80) || null;
  if (webhookName && /discord|clyde/i.test(webhookName)) {
    return { ok: false, error: 'Le nom du webhook ne peut pas contenir « discord » ni « clyde ».', code: 'tv_sticky_webhook_name' };
  }
  const avatarRaw = (body?.webhookAvatarUrl ?? '').trim();
  if (avatarRaw && (!/^https:\/\/\S+$/i.test(avatarRaw) || avatarRaw.length > 512)) {
    return { ok: false, error: 'L’avatar doit être une adresse https (512 caractères au maximum).', code: 'tv_sticky_avatar_invalid' };
  }
  const webhookAvatarUrl = avatarRaw || null;

  const threshold = Math.min(200, Math.max(1, Math.floor(Number(body?.messageThreshold ?? 5) || 5)));
  const cooldown = Math.min(3600, Math.max(0, Math.floor(Number(body?.cooldownSeconds ?? 10) || 0)));
  // Une semaine au plus : setTimeout plafonne vers 24 jours.
  const idleRepostMinutes = Math.min(10080, Math.max(0, Math.floor(Number(body?.idleRepostMinutes ?? 0) || 0)));
  const embedColor = /^#[0-9a-fA-F]{6}$/.test(body?.embedColor ?? '') ? body!.embedColor! : '#5865F2';

  const enabled = body?.enabled ?? true;
  const expiry = parseStickyExpiry(body?.expiresAt, enabled);
  if (!expiry.ok) {
    return { ok: false, error: 'La date de fin doit être valide et dans le futur', code: 'tv_sticky_expiry_invalid' };
  }

  const payload = {
    enabled,
    content,
    embedEnabled: !!body?.embedEnabled,
    embedTitle: (body?.embedTitle || '').slice(0, 256) || null,
    embedColor,
    messageThreshold: threshold,
    cooldownSeconds: cooldown,
    idleRepostMinutes,
    expiresAt: expiry.expiresAt,
    jsonEnabled,
    jsonPayload: jsonPayload || null,
    webhookEnabled,
    webhookName,
    webhookAvatarUrl,
  };

  const previous = await prisma.stickyMessage.findUnique({
    where: { guildId_channelId: { guildId, channelId } },
  });

  const sticky = await prisma.stickyMessage.upsert({
    where: { guildId_channelId: { guildId, channelId } },
    create: { guildId, channelId, ...payload },
    update: payload,
  });

  // Retour à l'identité du bot : le message affiché appartient au webhook,
  // que seul le webhook peut retirer. On le retire, puis le webhook.
  let current = sticky;
  if (previous?.webhookEnabled && !sticky.webhookEnabled) {
    await clearStickyMessage(client, previous);
    await deleteStickyWebhook(previous);
    current = await prisma.stickyMessage.update({
      where: { id: sticky.id },
      data: { lastMessageId: null, webhookId: null, webhookToken: null },
    });
  }

  await invalidateStickyCache(guildId);
  resetStickyCounter(channelId);

  let posted = true;
  let rejection = '';
  if (!current.enabled) {
    // Désactivation : on retire le message encore affiché.
    await clearStickyMessage(client, current);
    await prisma.stickyMessage.update({
      where: { id: current.id },
      data: { lastMessageId: null },
    }).catch(() => null);
    await invalidateStickyCache(guildId);
  } else {
    // Publication immédiate : sans ça, rien n'apparaît avant le prochain
    // franchissement de seuil, ce qui donne l'impression d'un module cassé.
    const contentChanged = !previous
      || previous.content !== current.content
      || previous.embedEnabled !== current.embedEnabled
      || previous.embedTitle !== current.embedTitle
      || previous.embedColor !== current.embedColor
      || previous.jsonEnabled !== current.jsonEnabled
      || previous.jsonPayload !== current.jsonPayload
      || previous.webhookEnabled !== current.webhookEnabled
      || previous.webhookName !== current.webhookName
      || previous.webhookAvatarUrl !== current.webhookAvatarUrl
      || !previous.enabled;
    if (contentChanged) {
      posted = !!(await repostSticky(client, current, { force: true, onRejected: (detail) => { rejection = detail; } }));
    }
  }

  const { webhookToken: _token, ...publicSticky } = current;
  return { ok: true, sticky: publicSticky, channelName: channel.name, posted, rejection };
}

/** Retire le message affiché, son webhook et la configuration. */
export async function removeSticky(client: Client, sticky: StickyMessage): Promise<void> {
  await clearStickyMessage(client, sticky);
  await deleteStickyWebhook(sticky);
  await prisma.stickyMessage.delete({ where: { id: sticky.id } });
  await invalidateStickyCache(sticky.guildId);
}
