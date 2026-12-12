/**
 * discordAutoModMarks.ts - Mémoire courte de ce que l'AutoMod de Discord a déjà
 * fait à un membre, pour que les filtres de Kotbo ne doublent ni la
 * suppression ni la sanction.
 *
 * Un message bloqué par Discord n'existe plus : le supprimer de nouveau
 * produirait une erreur « Unknown Message » et un second journal. Et si Discord
 * a déjà averti ou mis en timeout le membre, un filtre Kotbo ne sanctionne que
 * s'il va plus loin.
 */

import type { Message } from 'discord.js';
import type { AutoSanction } from './autoSanction.js';

/** Lourdeur croissante : DELETE < WARN < TIMEOUT < KICK < SOFTBAN < JAIL < BAN. */
export const SANCTION_ORDER: readonly AutoSanction[] = ['DELETE', 'WARN', 'TIMEOUT', 'KICK', 'SOFTBAN', 'JAIL', 'BAN'];

export function sanctionWeight(action: AutoSanction): number {
  return SANCTION_ORDER.indexOf(action);
}

/** Vrai si `candidate` est strictement plus lourde que `existing`. */
export function isHeavier(candidate: AutoSanction, existing: AutoSanction): boolean {
  return sanctionWeight(candidate) > sanctionWeight(existing);
}

export const MARK_TTL_MS = 30_000;
const MAX_MARKS = 2000;

type Mark = { action: AutoSanction; blocked: boolean; channelId: string | null; messageId: string | null; at: number };
const marks = new Map<string, Mark>();

const keyOf = (guildId: string, userId: string) => `${guildId}:${userId}`;

function prune(now: number): void {
  for (const [k, m] of marks) if (now - m.at > MARK_TTL_MS) marks.delete(k);
  // Borné : au pire on oublie les plus anciennes (Map garde l'ordre d'insertion).
  while (marks.size > MAX_MARKS) marks.delete(marks.keys().next().value as string);
}

/** Note ce que Discord vient de faire : `action` est la plus lourde sanction déjà reçue, `blocked` si le message a été bloqué. */
export function markDiscordAutoMod(params: { guildId: string; userId: string; action: AutoSanction; blocked: boolean; channelId?: string | null; messageId?: string | null }, now = Date.now()): void {
  prune(now);
  const key = keyOf(params.guildId, params.userId);
  const prev = marks.get(key);
  const keep = prev && now - prev.at <= MARK_TTL_MS ? prev : null;
  marks.delete(key); // réinsère en fin de Map
  marks.set(key, {
    action: keep && isHeavier(keep.action, params.action) ? keep.action : params.action,
    blocked: params.blocked || !!keep?.blocked,
    channelId: params.channelId ?? keep?.channelId ?? null,
    messageId: params.messageId ?? keep?.messageId ?? null,
    at: now,
  });
}

function live(guildId: string, userId: string, now: number): Mark | null {
  const m = marks.get(keyOf(guildId, userId));
  return m && now - m.at <= MARK_TTL_MS ? m : null;
}

/** Sanction la plus lourde déjà posée par Discord pour ce membre, ou null. */
export function discordSanctionFor(guildId: string, userId: string, now = Date.now()): AutoSanction | null {
  return live(guildId, userId, now)?.action ?? null;
}

/** La sanction du filtre doit-elle être appliquée ? Oui sans passage de Discord, ou si elle est plus lourde. */
export function shouldApplyAfterDiscord(guildId: string, userId: string, action: AutoSanction, now = Date.now()): boolean {
  const existing = discordSanctionFor(guildId, userId, now);
  return existing === null || isHeavier(action, existing);
}

/** Discord a-t-il déjà bloqué (donc supprimé) ce message ? Sans id de message connu, on compare le salon. */
export function isBlockedByDiscord(message: Pick<Message, 'id' | 'channelId' | 'guildId' | 'author'>, now = Date.now()): boolean {
  if (!message.guildId) return false;
  const m = live(message.guildId, message.author.id, now);
  if (!m?.blocked) return false;
  if (m.messageId) return m.messageId === message.id;
  return !m.channelId || m.channelId === message.channelId;
}

/** Supprime le message d'un filtre sauf si Discord l'a déjà bloqué. Ne lève jamais. */
export async function deleteFilteredMessage(message: Message): Promise<void> {
  if (isBlockedByDiscord(message)) return;
  await message.delete().catch(() => null);
}

export function resetDiscordAutoModMarks(): void {
  marks.clear();
}
