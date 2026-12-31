/**
 * Spam à plusieurs : quand plusieurs membres déclenchent l'anti-spam AutoMod
 * dans le même salon en peu de temps, le salon passe en mode lent au lieu de
 * sanctionner chacun. Un fou rire collectif ou une vague de raid se calment
 * mieux ainsi qu'avec une pluie d'avertissements.
 */

import { EmbedBuilder, type Client, type Guild, type Message } from 'discord.js';
import { getRedis } from '../../infra/redis.js';
import { setBounded } from '../../utils/boundedMap.js';
import { getCurrentInstance } from '../../utils/instanceContext.js';
import { logger } from '../../utils/logger.js';
import { mirrorModlogToStaffServer } from '../staff/staffServerService.js';
import { resolveEventLogChannel } from '../../utils/logDispatch.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale } from '../../utils/i18n.js';

/** Membres distincts qui doivent déclencher l'anti-spam dans la fenêtre. */
export const GROUP_SPAM_MIN_USERS = 3;
export const GROUP_SPAM_WINDOW_MS = 15_000;

const MAX_TRACKED_CHANNELS = 5000;

const spammersByChannel = new Map<string, Map<string, number>>();
/** Salons en mode lent « spam à plusieurs », avec leur échéance. */
const slowedUntil = new Map<string, number>();
/** Suivi du débit global d'un salon pour le mode lent préventif. */
const preventiveWindowByChannel = new Map<string, { userId: string; at: number }[]>();
const preventiveSlowedUntil = new Map<string, number>();

type SlowmodeKind = 'group' | 'preventive';

/** Mode lent posé par l'AutoMod : ce qu'il faut pour le lever, même après un redémarrage. */
interface AutoSlowmode {
  previous: number;
  applied: number;
  until: number;
  kind: SlowmodeKind;
}

interface SlowableChannel {
  id: string;
  guild: Guild;
  rateLimitPerUser: number | null;
  setRateLimitPerUser(seconds: number, reason?: string): Promise<unknown>;
}

const activeSlowmodes = new Map<string, AutoSlowmode & { timer: ReturnType<typeof setTimeout> }>();
const redisKey = () => `kotbo:automod-slowmodes:${getCurrentInstance().slug}`;
const FORGET_AFTER_MS = 24 * 3600 * 1000;

/** Valeur à rendre au salon : si un mode lent automatique y court déjà, celle d'avant lui. */
export function slowmodeToRestore(current: number, running?: Pick<AutoSlowmode, 'previous' | 'applied'>): number {
  return running && running.applied === current ? running.previous : current;
}

/** Sans Redis, le mode lent reste levé par le minuteur, mais pas après un redémarrage. */
async function saveSlowmode(channelId: string, slowmode: AutoSlowmode | null): Promise<void> {
  try {
    const redis = getRedis();
    if (!redis) return;
    if (slowmode) await redis.hset(redisKey(), channelId, JSON.stringify(slowmode));
    else await redis.hdel(redisKey(), channelId);
  } catch (err) {
    logger.warn('AutoModService', `Mode lent de ${channelId} non enregistré :`, err);
  }
}

async function liftSlowmode(channel: SlowableChannel, slowmode: AutoSlowmode): Promise<void> {
  activeSlowmodes.delete(channel.id);
  try {
    // Un modérateur qui a retouché le mode lent entre-temps garde la main.
    if (channel.rateLimitPerUser === slowmode.applied) {
      const o = { locale: await resolveGuildLocale(channel.guild.id, channel.guild.preferredLocale) };
      const reason = slowmode.kind === 'group' ? m.x7_slowmode_group_end_reason({}, o) : m.x7_slowmode_preventive_end_reason({}, o);
      await channel.setRateLimitPerUser(slowmode.previous, reason);
    }
    await saveSlowmode(channel.id, null);
  } catch (err) {
    // Gardé dans Redis : le prochain démarrage réessaie.
    logger.warn('AutoModService', `Mode lent non levé sur ${channel.id} :`, err);
  }
}

function trackSlowmode(channel: SlowableChannel, slowmode: AutoSlowmode): void {
  clearTimeout(activeSlowmodes.get(channel.id)?.timer);
  const timer = setTimeout(() => void liftSlowmode(channel, slowmode), Math.max(0, slowmode.until - Date.now()));
  activeSlowmodes.set(channel.id, { ...slowmode, timer });
}

/** Pose le mode lent et programme sa levée ; `false` si Discord refuse. */
async function startSlowmode(channel: SlowableChannel, seconds: number, durationMs: number, kind: SlowmodeKind, reason: string): Promise<boolean> {
  const running = activeSlowmodes.get(channel.id);
  const previous = slowmodeToRestore(channel.rateLimitPerUser ?? 0, running);
  const applied = await channel.setRateLimitPerUser(seconds, reason).then(() => true).catch(() => false);
  if (!applied) return false;
  const slowmode: AutoSlowmode = { previous, applied: seconds, until: Math.max(Date.now() + durationMs, running?.until ?? 0), kind };
  trackSlowmode(channel, slowmode);
  await saveSlowmode(channel.id, slowmode);
  return true;
}

/** Au démarrage : reprend la levée des modes lents posés avant l'arrêt. */
export async function restoreAutoSlowmodes(client: Client): Promise<void> {
  const saved = await getRedis()?.hgetall(redisKey());
  for (const [channelId, raw] of Object.entries(saved ?? {})) {
    const slowmode = JSON.parse(raw) as AutoSlowmode;
    const channel = client.channels.cache.get(channelId);
    if (!channel || !('setRateLimitPerUser' in channel) || !('rateLimitPerUser' in channel)) {
      // Salon supprimé, ou suivi par un autre shard : l'entrée n'est effacée qu'une fois bien périmée.
      if (slowmode.until < Date.now() - FORGET_AFTER_MS) await saveSlowmode(channelId, null);
      continue;
    }
    if (activeSlowmodes.has(channelId)) continue;
    if (slowmode.until > Date.now()) (slowmode.kind === 'group' ? slowedUntil : preventiveSlowedUntil).set(channelId, slowmode.until);
    trackSlowmode(channel, slowmode);
  }
}

/** Enregistre un déclenchement et rend le nombre de membres distincts récents du salon. */
export function noteSpammer(channelId: string, userId: string, now: number): number {
  const spammers = spammersByChannel.get(channelId) ?? new Map<string, number>();
  for (const [id, at] of spammers) if (at <= now - GROUP_SPAM_WINDOW_MS) spammers.delete(id);
  spammers.set(userId, now);
  setBounded(spammersByChannel, channelId, spammers, MAX_TRACKED_CHANNELS);
  return spammers.size;
}

export function resetGroupSpam(): void {
  spammersByChannel.clear();
  slowedUntil.clear();
  preventiveWindowByChannel.clear();
  preventiveSlowedUntil.clear();
}

/**
 * Enregistre un message dans la fenêtre du salon et retourne le nombre total
 * de messages et le nombre d'auteurs distincts sur `windowSec`.
 */
export function notePreventiveActivity(
  channelId: string,
  userId: string,
  windowSec: number,
  now: number,
): { messageCount: number; distinctUsers: number; userIds: string[] } {
  const cutoff = now - windowSec * 1000;
  const list = (preventiveWindowByChannel.get(channelId) ?? []).filter((e) => e.at > cutoff);
  list.push({ userId, at: now });
  setBounded(preventiveWindowByChannel, channelId, list, MAX_TRACKED_CHANNELS);
  const users = [...new Set(list.map((e) => e.userId))];
  return { messageCount: list.length, distinctUsers: users.length, userIds: users };
}

/**
 * Mode lent préventif : s'active avant même qu'un membre dépasse sa limite
 * individuelle lorsque le débit global du salon (au moins `msgThreshold`
 * messages envoyés par au moins `minUsers` membres en `windowSec`) s'emballe.
 */
export async function handlePreventiveSlowmode(
  message: Message,
  opts: {
    msgThreshold: number;
    minUsers: number;
    windowSec: number;
    slowmodeSec: number;
    durationMin: number;
  },
): Promise<boolean> {
  const now = Date.now();
  const channelId = message.channelId;
  const until = preventiveSlowedUntil.get(channelId);
  if (until !== undefined) {
    if (until > now) return false;
    preventiveSlowedUntil.delete(channelId);
  }

  const activity = notePreventiveActivity(channelId, message.author.id, opts.windowSec, now);
  if (activity.messageCount < opts.msgThreshold || activity.distinctUsers < opts.minUsers) {
    return false;
  }

  const channel = message.channel;
  if (!('setRateLimitPerUser' in channel) || !('rateLimitPerUser' in channel)) return false;

  const durationMs = opts.durationMin * 60_000;
  // Salon réservé avant toute attente : un second message au même instant annoncerait aussi.
  setBounded(preventiveSlowedUntil, channelId, now + durationMs, MAX_TRACKED_CHANNELS);
  preventiveWindowByChannel.delete(channelId);

  const o = { locale: await resolveGuildLocale(message.guild?.id, message.guild?.preferredLocale) };
  const previous = channel.rateLimitPerUser ?? 0;
  if (previous < opts.slowmodeSec) {
    if (!(await startSlowmode(channel, opts.slowmodeSec, durationMs, 'preventive', m.x7_slowmode_preventive_reason({}, o)))) {
      preventiveSlowedUntil.delete(channelId);
      return false;
    }

    if (channel.isSendable()) {
      await channel
        .send(m.x7_slowmode_preventive_notice({ seconds: opts.slowmodeSec, minutes: opts.durationMin }, o))
        .catch(() => null);
    }
  }

  void logPreventiveSlowmode(message, activity.userIds, activity.messageCount, opts.windowSec, opts.slowmodeSec, opts.durationMin);
  return true;
}

async function logPreventiveSlowmode(
  message: Message,
  userIds: string[],
  messageCount: number,
  windowSec: number,
  slowmodeSec: number,
  durationMin: number,
): Promise<void> {
  try {
    const guild = message.guild!;
    const o = { locale: await resolveGuildLocale(message.guild?.id, message.guild?.preferredLocale) };
    const embed = new EmbedBuilder()
      .setTitle(m.x7_slowmode_preventive_title({}, o))
      .setDescription(m.x7_slowmode_preventive_description({ count: messageCount, seconds: windowSec }, o))
      .addFields(
        { name: m.x7_slowmode_field_channel({}, o), value: `<#${message.channelId}>`, inline: true },
        { name: m.x7_slowmode_field_slowmode({}, o), value: m.x7_slowmode_field_slowmode_value({ seconds: slowmodeSec, minutes: durationMin }, o), inline: true },
        { name: m.x7_slowmode_field_recent({}, o), value: userIds.slice(0, 15).map((id) => `<@${id}>`).join(', ') || '-', inline: false },
      )
      .setColor('#FEE75C')
      .setTimestamp();

    const logChannel = await resolveEventLogChannel(guild, 'automod_slowmode', 'AutoModService');
    if (logChannel) await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
    await mirrorModlogToStaffServer(message.client, guild.id, embed);
  } catch (err) {
    logger.warn('AutoModService', "Impossible d'envoyer le log de mode lent préventif :", err);
  }
}

/**
 * @returns true si le salon est (ou vient d'être mis) en mode lent : l'appelant
 *          supprime le message sans sanctionner l'auteur.
 */
export async function handleGroupSpam(message: Message, slowmodeSec: number, durationMin: number): Promise<boolean> {
  const now = Date.now();
  const channelId = message.channelId;
  const until = slowedUntil.get(channelId);
  if (until !== undefined) {
    if (until > now) return true;
    slowedUntil.delete(channelId);
  }
  if (noteSpammer(channelId, message.author.id, now) < GROUP_SPAM_MIN_USERS) return false;

  const channel = message.channel;
  if (!('setRateLimitPerUser' in channel) || !('rateLimitPerUser' in channel)) return false;

  const durationMs = durationMin * 60_000;
  // Salon réservé avant toute attente : un second message au même instant annoncerait aussi.
  setBounded(slowedUntil, channelId, now + durationMs, MAX_TRACKED_CHANNELS);
  const spammers = [...(spammersByChannel.get(channelId)?.keys() ?? [])];
  spammersByChannel.delete(channelId);

  const o = { locale: await resolveGuildLocale(message.guild?.id, message.guild?.preferredLocale) };
  const previous = channel.rateLimitPerUser ?? 0;
  // Un mode lent déjà plus strict est laissé tel quel.
  if (previous < slowmodeSec) {
    // Sans la permission, on retombe sur les sanctions individuelles.
    if (!(await startSlowmode(channel, slowmodeSec, durationMs, 'group', m.x7_slowmode_group_reason({}, o)))) {
      slowedUntil.delete(channelId);
      return false;
    }

    if (channel.isSendable()) {
      await channel
        .send(m.x7_slowmode_group_notice({ seconds: slowmodeSec, minutes: durationMin }, o))
        .catch(() => null);
    }
  }

  void logGroupSpam(message, spammers, slowmodeSec, durationMin);
  return true;
}

async function logGroupSpam(message: Message, spammers: string[], slowmodeSec: number, durationMin: number): Promise<void> {
  try {
    const guild = message.guild!;
    const o = { locale: await resolveGuildLocale(message.guild?.id, message.guild?.preferredLocale) };
    const embed = new EmbedBuilder()
      .setTitle(m.x7_slowmode_group_title({}, o))
      .setDescription(m.x7_slowmode_group_description({}, o))
      .addFields(
        { name: m.x7_slowmode_field_channel({}, o), value: `<#${message.channelId}>`, inline: true },
        { name: m.x7_slowmode_field_slowmode({}, o), value: m.x7_slowmode_field_slowmode_value({ seconds: slowmodeSec, minutes: durationMin }, o), inline: true },
        { name: m.x7_slowmode_field_members({}, o), value: spammers.map((id) => `<@${id}>`).join(', ') || '-', inline: false }
      )
      .setColor('#FEE75C')
      .setTimestamp();

    const logChannel = await resolveEventLogChannel(guild, 'automod_slowmode', 'AutoModService');
    if (logChannel) await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
    await mirrorModlogToStaffServer(message.client, guild.id, embed);
  } catch (err) {
    logger.warn('AutoModService', "Impossible d'envoyer le log de spam à plusieurs :", err);
  }
}
