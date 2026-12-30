/**
 * Détection des mots bannis déguisés dans un pseudo.
 *
 * Complète `findBannedWord`, qui lit le texte tel quel. Réservé aux
 * pseudos : ces lectures larges conviennent à un nom court, pas à un message.
 *
 * Aucun accès Discord ni base : testable seul.
 */
import { DIGIT_LOOKALIKES, LETTER_LOOKALIKES } from '../../utils/confusables.js';
import { findBannedWord } from './bannedWordsService.js';

// Petites capitales : `normalize` ne les ramène pas à leur lettre.
const SMALL_CAPS: Record<string, string> = {
  'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ꜰ': 'f', 'ɢ': 'g', 'ʜ': 'h', 'ɪ': 'i', 'ᴊ': 'j', 'ᴋ': 'k',
  'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p', 'ʀ': 'r', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w',
  'ʏ': 'y', 'ᴢ': 'z',
};

// Lettres blanches sur fond noir (cercles puis carrés), rangées de A à Z.
const BOXED_ALPHABETS = [0x1f150, 0x1f170];

function plainLetter(char: string): string {
  const mapped = LETTER_LOOKALIKES[char] ?? SMALL_CAPS[char];
  if (mapped) return mapped;
  const code = char.codePointAt(0)!;
  const start = BOXED_ALPHABETS.find((first) => code >= first && code < first + 26);
  return start === undefined ? char : String.fromCharCode(97 + code - start);
}

/** Minuscules latines, sans accents, traits ajoutés ni caractères invisibles. */
function toPlainLetters(value: string): string {
  const cleaned = value
    .normalize('NFKD')
    // Blancs qui ne comptent pas comme des espaces : remplissage hangul, braille vide.
    .replace(/[\u115F\u1160\u3164\u2800]/g, ' ')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .toLowerCase();
  return Array.from(cleaned, plainLetter).join('');
}

/** « c o n » et « c.o.n » deviennent « con ». Les mots entiers ne sont pas recollés. */
function joinSpacedLetters(value: string): string {
  return value.replace(
    /(?<![\p{L}\p{N}])[\p{L}\p{N}](?:[\s\p{P}\p{S}]+[\p{L}\p{N}](?![\p{L}\p{N}])){2,}/gu,
    (run) => run.replace(/[\s\p{P}\p{S}]+/gu, ''),
  );
}

/**
 * Chiffres et symboles lus comme des lettres. Un chiffre ne compte qu'entre
 * deux lettres : sinon « chat73 » se lirait « chatte ».
 */
function readDigitsAsLetters(value: string, one: 'i' | 'l'): string {
  const read = (char: string) => (char === '1' ? one : DIGIT_LOOKALIKES[char] ?? char);
  return value
    .replace(/[@$]/g, read)
    .replace(/(?<=\p{L})[\d!|]{1,2}(?=\p{L})/gu, (run) => Array.from(run, read).join(''));
}

/** Toutes les lectures plausibles d'un pseudo. */
function readings(text: string): string[] {
  const plain = toPlainLetters(text);
  const joined = joinSpacedLetters(plain);
  return [...new Set([plain, joined, readDigitsAsLetters(joined, 'i'), readDigitsAsLetters(joined, 'l')])];
}

const STRETCHED_LETTER = /(\p{L})\1\1/u;

/**
 * Ramène chaque lettre étirée du texte au nombre qu'en porte le mot :
 * « connnnard » se lit « connard ». `null` si le mot n'y figure pas.
 */
function unstretch(text: string, word: string): string | null {
  const runs = word.match(/(.)\1*/gu) ?? [];
  // « kkk » allongé est un rire, pas un déguisement.
  if (runs.length < 2) return null;
  const pattern = runs
    .map((run) => {
      const [letter] = Array.from(run);
      return `${letter!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}{${Array.from(run).length},}`;
    })
    .join('');
  const stretched = new RegExp(pattern, 'gu');
  return stretched.test(text) ? text.replace(stretched, () => word) : null;
}

function findStretchedWord(reading: string, plainWords: readonly string[]): string | null {
  return plainWords.find((word) => {
    const restored = unstretch(reading, word);
    return restored !== null && findBannedWord(restored, [word]) !== null;
  }) ?? null;
}

type PlainWords = {
  /** Mots ramenés en lettres simples. */
  plain: string[];
  /** Mot de la liste d'où vient chaque mot simple. */
  sources: Map<string, string>;
};

// Un rescan relit la même liste pour chaque membre : elle n'est ramenée en
// lettres simples qu'une fois.
const plainWordLists = new WeakMap<readonly string[], PlainWords>();

function toPlainWords(words: readonly string[]): PlainWords {
  const known = plainWordLists.get(words);
  if (known) return known;
  const sources = new Map<string, string>();
  for (const word of words) {
    const plain = toPlainLetters(word).trim();
    if (plain && !sources.has(plain)) sources.set(plain, word);
  }
  const result = { plain: [...sources.keys()], sources };
  plainWordLists.set(words, result);
  return result;
}

/** Cherche un mot banni une fois les déguisements retirés. Rend le mot de la liste, sinon `null`. */
export function findDisguisedBannedWord(text: string, words: readonly string[]): string | null {
  const { plain, sources } = toPlainWords(words);
  if (plain.length === 0) return null;

  for (const reading of readings(text)) {
    // Tri préalable : seuls les mots présents valent la vérification des frontières.
    const found = findBannedWord(reading, plain.filter((word) => reading.includes(word)))
      ?? (STRETCHED_LETTER.test(reading) ? findStretchedWord(reading, plain) : null);
    if (found !== null) return sources.get(found) ?? found;
  }
  return null;
}
