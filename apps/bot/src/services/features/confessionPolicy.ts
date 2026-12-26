import type { AutoModConfig } from '@prisma/client';
import { containsBannedWord } from '../moderation/bannedWordsService.js';
import { findKeywordRanges } from '../moderation/censorship.js';

/**
 * Règles d'acceptation d'une confession, sans accès à Discord ni à la base :
 * le service charge la dernière confession du membre et les mots interdits,
 * puis décide ici.
 */

export const CONFESSION_MAX_LENGTH = 1500;
export const CONFESSION_DEFAULT_COOLDOWN_SECONDS = 60;
const CONFESSION_MAX_COOLDOWN_SECONDS = 86_400;

export type ConfessionRefusal = 'empty' | 'too_long' | 'cooldown' | 'blocked' | 'mention';

export type ConfessionCheck =
  | { ok: true; content: string }
  | { ok: false; reason: ConfessionRefusal; retryInSeconds?: number };

const MENTION_PATTERN = /@(?:everyone|here)\b|<@[!&]?\d+>/i;

export function containsMention(content: string): boolean {
  return MENTION_PATTERN.test(content);
}

export type ConfessionPenalty = { type: 'WARN' } | { type: 'TIMEOUT'; durationMs: number };

type AutoModWords = Pick<AutoModConfig,
  'customWordsEnabled' | 'customWords' | 'customWordsAllowList' | 'customWordsAction' | 'customWordsTimeoutSec'>;

/** Sanction due pour un mot interdit par le serveur lui-même ; la liste globale de Kotbo bloque sans sanctionner. */
export function matchServerWords(content: string, serverWords: string[], automod: AutoModWords | null): ConfessionPenalty | null {
  if (automod?.customWordsEnabled
    && findKeywordRanges(content, automod.customWords, automod.customWordsAllowList, 'word').length > 0) {
    return automod.customWordsAction === 'TIMEOUT'
      ? { type: 'TIMEOUT', durationMs: automod.customWordsTimeoutSec * 1000 }
      : { type: 'WARN' };
  }
  return containsBannedWord(content, serverWords) ? { type: 'WARN' } : null;
}

export function checkConfession(input: {
  content: string;
  bannedWords: string[];
  /** Date de la dernière confession du membre sur ce serveur. */
  lastSentAt: Date | null;
  cooldownSeconds: number;
  now: number;
}): ConfessionCheck {
  const content = input.content.trim();
  if (!content) return { ok: false, reason: 'empty' };
  if (content.length > CONFESSION_MAX_LENGTH) return { ok: false, reason: 'too_long' };

  if (containsBannedWord(content, input.bannedWords)) return { ok: false, reason: 'blocked' };
  if (containsMention(content)) return { ok: false, reason: 'mention' };

  if (input.lastSentAt) {
    const wait = input.lastSentAt.getTime() + input.cooldownSeconds * 1000 - input.now;
    if (wait > 0) return { ok: false, reason: 'cooldown', retryInSeconds: Math.ceil(wait / 1000) };
  }

  return { ok: true, content };
}

/** Délai saisi par le staff, ramené en secondes entières entre 0 et 24 h. */
export function normalizeConfessionCooldown(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(CONFESSION_MAX_COOLDOWN_SECONDS, Math.max(0, Math.round(value)));
}

const MASK_ANIMALS = [
  ['Renard', 'Fox'], ['Hibou', 'Owl'], ['Loutre', 'Otter'], ['Panda', 'Panda'], ['Koala', 'Koala'],
  ['Tortue', 'Turtle'], ['Lynx', 'Lynx'], ['Dauphin', 'Dolphin'], ['Hérisson', 'Hedgehog'], ['Moineau', 'Sparrow'],
  ['Castor', 'Beaver'], ['Lapin', 'Rabbit'], ['Tigre', 'Tiger'], ['Baleine', 'Whale'], ['Cygne', 'Swan'],
  ['Loup', 'Wolf'], ['Chouette', 'Barn Owl'], ['Phoque', 'Seal'], ['Girafe', 'Giraffe'], ['Papillon', 'Butterfly'],
] as const;

const MASK_COLORS = [
  ['turquoise', 'Turquoise'], ['indigo', 'Indigo'], ['orange', 'Orange'], ['corail', 'Coral'], ['émeraude', 'Emerald'],
  ['ivoire', 'Ivory'], ['lavande', 'Lavender'], ['olive', 'Olive'], ['saumon', 'Salmon'], ['cannelle', 'Cinnamon'],
] as const;

const MASK_COUNT = MASK_ANIMALS.length * MASK_COLORS.length;

export function pickMask(used: number[], random: () => number = Math.random): number {
  const taken = new Set(used);
  const free = Array.from({ length: MASK_COUNT }, (_, index) => index).filter((index) => !taken.has(index));
  if (free.length > 0) return free[Math.floor(random() * free.length)];
  return Math.max(...used) + 1;
}

export function maskName(mask: number, locale: 'fr' | 'en'): string {
  const index = mask % MASK_COUNT;
  const animal = MASK_ANIMALS[index % MASK_ANIMALS.length];
  const color = MASK_COLORS[Math.floor(index / MASK_ANIMALS.length)];
  const name = locale === 'fr' ? `${animal[0]} ${color[0]}` : `${color[1]} ${animal[1]}`;
  const round = Math.floor(mask / MASK_COUNT);
  return round > 0 ? `${name} ${round + 1}` : name;
}
