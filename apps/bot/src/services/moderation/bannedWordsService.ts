/**
 * Service générique de gestion des mots bannis.
 *
 * Utilisable par plusieurs modules :
 *  - Modération des pseudos (nicknameModeration.ts)
 *  - Modération des messages (future automod)
 *  - Tout autre système nécessitant un filtre de contenu
 *
 * Les mots sont stockés en BDD (table `banned_words`) :
 *  - guildId = null → mots globaux (liste de base, read-only côté dashboard serveur)
 *  - guildId = <id> → mots personnalisés par serveur
 */

import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';

// ---------------------------------------------------------------------------
// Regex - caractères invisibles/non affichables
// ---------------------------------------------------------------------------

/**
 * Regex partagée pour détecter les textes composés uniquement de caractères
 * invisibles ou non affichables (espaces zero-width, soft hyphen, BOM,
 * remplissage hangul, braille vide, etc.)
 */
export const INVISIBLE_ONLY_REGEX =
  // eslint-disable-next-line no-misleading-character-class
  /^[\s\p{Cf}\u00A0\u034F\u115F\u1160\u180E\u2000-\u200A\u202F\u205F\u2800\u3000\u3164\uFE00-\uFE0F\uFFA0]+$/u;

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

type BannedWordEntry = { word: string; category: string };

type CacheEntry = {
  entries: BannedWordEntry[];
  expiresAt: number;
};

/** Cache par guildId (ou '__global__' pour les mots globaux) */
const cache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 60_000;

const GLOBAL_KEY = '__global__';

/** Catégories de la liste globale, qu'un serveur peut couper une à une pour ses pseudos. */
export const GLOBAL_WORD_CATEGORIES = ['racism', 'threat', 'sexual', 'lgbtphobia', 'hate', 'insult'] as const;

/** Ne garde que les catégories connues, sans doublon. */
export function cleanWordCategories(values: readonly string[]): string[] {
  return GLOBAL_WORD_CATEGORIES.filter((category) => values.includes(category));
}

/**
 * Invalide le cache pour un serveur donné.
 * Si aucun guildId n'est fourni, vide entièrement le cache.
 */
export function invalidateBannedWordsCache(guildId?: string): void {
  if (guildId) {
    cache.delete(guildId);
    cache.delete(GLOBAL_KEY); // les mots globaux font partie du résultat, on les re-fetch aussi
    return;
  }
  cache.clear();
}

// ---------------------------------------------------------------------------
// Chargement
// ---------------------------------------------------------------------------

/** Lit les mots actifs d'une liste (`null` = liste globale), avec cache de 60 secondes. */
async function loadEntries(guildId: string | null, throwOnError = false): Promise<BannedWordEntry[]> {
  const key = guildId ?? GLOBAL_KEY;
  const cached = cache.get(key);
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.entries;

  try {
    const rows = await prisma.bannedWord.findMany({
      where: { guildId, enabled: true },
      select: { word: true, category: true },
    });
    const entries = rows.map((row) => ({ word: row.word.toLowerCase(), category: row.category }));
    cache.set(key, { entries, expiresAt: now + CACHE_TTL_MS });
    return entries;
  } catch (err) {
    logger.error('BannedWords', `Erreur lors du chargement des mots bannis (${guildId ?? 'liste globale'}) :`, err);
    if (throwOnError) throw err;
    return [];
  }
}

export type BannedWordSelection = {
  checkGlobal: boolean;
  checkCustom: boolean;
  /** Catégories de la liste globale à ignorer. Les mots du serveur ne sont pas concernés. */
  disabledCategories: readonly string[];
};

/** Mots bannis d'un serveur selon ses réglages, sans doublon. */
export async function loadSelectedWords(guildId: string, selection: BannedWordSelection, options: { throwOnError?: boolean } = {}): Promise<string[]> {
  const [globalEntries, customEntries] = await Promise.all([
    selection.checkGlobal ? loadEntries(null, options.throwOnError) : [],
    selection.checkCustom ? loadEntries(guildId, options.throwOnError) : [],
  ]);
  const kept = globalEntries.filter((entry) => !selection.disabledCategories.includes(entry.category));
  return [...new Set([...kept, ...customEntries].map((entry) => entry.word))];
}

/** Tous les mots bannis d'un serveur : liste globale et mots personnalisés. */
export async function loadBannedWords(guildId: string): Promise<string[]> {
  return loadSelectedWords(guildId, { checkGlobal: true, checkCustom: true, disabledCategories: [] });
}

// ---------------------------------------------------------------------------
// Détection
// ---------------------------------------------------------------------------

/**
 * Caractères alphabétiques Unicode (latin de base + accents courants).
 * Utilisé pour construire des frontières de mots Unicode-aware.
 */
const ALPHA = 'a-zA-ZÀ-ÖØ-öø-ÿ\u0400-\u04FF';

/**
 * Séparateurs utilisés pour la tokenisation du pseudo :
 * espaces, ponctuation et symboles Unicode.
 * Les chiffres sont intentionnellement exclus pour préserver des pseudos
 * comme "r2d2" ou "super2man" en un seul token.
 */
const TOKEN_SPLIT_REGEX = /[\s\p{P}\p{S}]+/u;

/**
 * Longueur minimale d'un mot banni pour que la vérification par regex
 * (frontières de mot) soit appliquée.
 * Les mots plus courts passent uniquement par l'exact token match,
 * ce qui évite des faux positifs sur des abréviations de 1-3 lettres
 * qui pourraient se retrouver en bord de mot accidentellement.
 */
const MIN_REGEX_WORD_LENGTH = 4;

/**
 * Longueur minimale d'un mot banni pour déclencher le substring match
 * (présence directe dans le pseudo, même sans frontière de mot).
 * Seuil à 6 pour éviter les faux positifs sur des mots courts comme
 * "chier" (5c) présent dans "fichier" qui est un terme légitime.
 * Ex : "connerie" (8c) dans "connerieman", "putain" (6c) dans "leputaindetruc".
 */
const MIN_SUBSTRING_WORD_LENGTH = 6;

/**
 * Échappe les caractères spéciaux d'une chaîne pour l'utiliser dans une regex.
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Cherche un mot banni dans un texte.
 *
 * Stratégie à trois niveaux pour minimiser les faux positifs :
 *
 * 1. **Exact token match** : découpe le pseudo sur les séparateurs (espaces,
 *    tirets, underscores, points - chiffres exclus) et compare chaque token
 *    exactement au mot banni.
 *    → "le-caca_lol" → ["le","caca","lol"] → "caca" matche ✓
 *    → "cacao" → ["cacao"] ≠ "caca" → pas flaggé ✓
 *    → "r2d2" → ["r2d2"] → token préservé ✓
 *
 * 2. **Regex avec frontières Unicode** (mots ≥ 4 caractères) :
 *    vérifie que le mot banni n'est pas précédé ni suivi d'une lettre.
 *    Couvre les cas de mots collés à un non-lettre (ex : "caca!lol", "caca123").
 *    Les mots < 4c sont exclus pour éviter les faux positifs sur abréviations.
 *
 * 3. **Substring match pour mots longs** (mots ≥ 6 caractères) :
 *    un mot de 6+ lettres est assez spécifique pour être considéré intentionnel
 *    même au cœur d'un pseudo composé. Le seuil à 6 évite les faux positifs
 *    sur des mots de 5 lettres comme "chier" présent dans "fichier".
 *    → "connerieman" + "connerie" (8c) → flaggé ✓
 *    → "leputaindetruc" + "putain" (6c) → flaggé ✓
 *    → "fichier" + "chier" (5c) → non déclenché (< 6c) → pas flaggé ✓
 *    → "cacao" + "caca" (4c) → non déclenché (< 6c) → pas flaggé ✓
 *
 * @param text  Le texte à analyser (pseudo, message, etc.)
 * @param words Liste de mots bannis déjà chargée via `loadBannedWords`
 * @returns Le premier mot trouvé, tel qu'écrit dans la liste, sinon `null`.
 */
export function findBannedWord(text: string, words: readonly string[]): string | null {
  if (!text || text.trim().length === 0) return null;

  const normalized = text.toLowerCase();
  const tokens = normalized.split(TOKEN_SPLIT_REGEX).filter(Boolean);

  for (const word of words) {
    const trimmed = word.trim();
    if (!trimmed) continue;

    // 1. Exact token match (le pseudo découpé contient exactement ce mot)
    if (tokens.includes(trimmed)) return word;

    // 2. Regex avec frontières de caractères alphabétiques Unicode.
    //    Uniquement pour les mots de longueur suffisante (≥ 4c).
    if (trimmed.length >= MIN_REGEX_WORD_LENGTH) {
      const pattern = `(?<![${ALPHA}])${escapeRegex(trimmed)}(?![${ALPHA}])`;
      try {
        const regex = new RegExp(pattern, 'i');
        if (regex.test(normalized)) return word;
      } catch {
        // Fallback de sécurité si la regex échoue (mot avec caractères spéciaux)
        if (normalized.includes(trimmed)) return word;
      }
    }

    // 3. Substring match pour les mots bannis longs (≥ 5c).
    //    Un mot aussi long dans un pseudo composé est intentionnel.
    if (trimmed.length >= MIN_SUBSTRING_WORD_LENGTH && normalized.includes(trimmed)) return word;
  }

  return null;
}

/** Le texte contient-il un mot banni ? */
export function containsBannedWord(text: string, words: readonly string[]): boolean {
  return findBannedWord(text, words) !== null;
}
