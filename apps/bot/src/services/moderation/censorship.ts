/**
 * Censure d'un message : les passages interdits sont remplacés par des
 * symboles, le reste du message est conservé.
 *
 * Ce module ne fait que du calcul sur du texte. La republication sous
 * l'identité du membre vit dans `censorService.ts`.
 */

import * as m from '../../lib/paraglide/messages.js';
import type { BotLocale } from '../../utils/i18n.js';

export type CensorKind = 'word' | 'link' | 'invite';

export interface CensorRange {
  start: number;
  end: number;
  kind: CensorKind;
}

/** Limite Discord d'un message. */
const MAX_MESSAGE_LENGTH = 2000;

/** Pas d'accent grave : le masque est affiché dans un bloc de code en ligne. */
const GRAWLIX_CHARS = 'ß@?€£&%#!æ$§¤';
const GRAWLIX_MIN = 4;
const GRAWLIX_MAX = 16;

/** Une invitation l'emporte sur un lien, un lien sur un mot. */
const KIND_PRIORITY: Record<CensorKind, number> = { word: 0, link: 1, invite: 2 };

function kindLabel(kind: CensorKind, locale: BotLocale): string | null {
  if (kind === 'link') return m.x7_censorship_link_label({}, { locale });
  if (kind === 'invite') return m.x7_censorship_invite_label({}, { locale });
  return null;
}

/** Mots-clés des règles natives Kotbo, repris ici pour retrouver chaque occurrence. */
export const LINK_KEYWORDS = ['*http://*', '*https://*'];
export const INVITE_KEYWORDS = ['*discord.gg/*', '*discord.com/invite/*', '*discordapp.com/invite/*'];

/** Liens toujours tolérés au niveau « liens externes » : liens internes à Discord (salon, évènement, pièce jointe) et GIF. */
export const SAFE_LINK_ALLOW = [
  '*discord.com/channels/*', '*discordapp.com/channels/*', '*discord.com/events/*',
  '*cdn.discordapp.com*', '*media.discordapp.net*',
  '*tenor.com*', '*giphy.com*', '*klipy.com*',
];

const WORD_CHAR = '[\\p{L}\\p{N}]';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Traduit un mot-clé AutoMod Discord en expression régulière, avec la même
 * sémantique : sans astérisque le mot doit être entier, un astérisque en tête
 * ou en queue étend la correspondance au reste du mot.
 */
export function keywordToRegex(keyword: string): RegExp | null {
  const trimmed = keyword.trim().toLowerCase();
  const core = trimmed.replace(/^\*+|\*+$/g, '');
  if (!core) return null;

  const start = trimmed.startsWith('*') ? '\\S*' : `(?<!${WORD_CHAR})`;
  const end = trimmed.endsWith('*') ? '\\S*' : `(?!${WORD_CHAR})`;
  try {
    return new RegExp(start + escapeRegex(core) + end, 'giu');
  } catch {
    return null;
  }
}

/**
 * Toutes les occurrences des mots-clés dans le contenu, en écartant celles
 * couvertes par la liste d'exceptions (même sémantique que Discord).
 */
export function findKeywordRanges(
  content: string,
  keywords: string[],
  allowList: string[],
  kind: CensorKind,
): CensorRange[] {
  const allowRegexes = allowList
    .map(keywordToRegex)
    .filter((r): r is RegExp => r !== null);

  const ranges: CensorRange[] = [];
  for (const keyword of keywords) {
    const regex = keywordToRegex(keyword);
    if (!regex) continue;

    for (const match of content.matchAll(regex)) {
      const text = match[0];
      if (!text) continue;
      const allowed = allowRegexes.some((allow) => {
        allow.lastIndex = 0;
        return allow.test(text);
      });
      if (allowed) continue;
      ranges.push({ start: match.index, end: match.index + text.length, kind });
    }
  }
  return ranges;
}

/**
 * Texte en minuscules, avec la place d'origine de chaque caractère : une
 * minuscule peut être plus longue que sa majuscule (« İ »), ce qui décalerait le masque.
 */
function foldCase(text: string): { folded: string; starts: number[]; ends: number[] } {
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let at = 0;
  for (const char of text) {
    const lower = char.toLowerCase();
    folded += lower;
    for (let i = 0; i < lower.length; i++) {
      starts.push(at);
      ends.push(at + char.length);
    }
    at += char.length;
  }
  return { folded, starts, ends };
}

/** Toutes les occurrences d'un passage précis, sans tenir compte de la casse. */
export function findLiteralRanges(content: string, literal: string, kind: CensorKind): CensorRange[] {
  const needle = foldCase(literal.trim()).folded;
  if (!needle) return [];

  const { folded: haystack, starts, ends } = foldCase(content);
  const ranges: CensorRange[] = [];
  let from = 0;
  while (from <= haystack.length) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) break;
    ranges.push({ start: starts[index]!, end: ends[index + needle.length - 1]!, kind });
    from = index + needle.length;
  }
  return ranges;
}

/** Fusionne les plages qui se chevauchent ou se touchent. */
export function mergeRanges(ranges: CensorRange[]): CensorRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: CensorRange[] = [];

  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
      if (KIND_PRIORITY[range.kind] > KIND_PRIORITY[last.kind]) last.kind = range.kind;
      continue;
    }
    merged.push({ ...range });
  }
  return merged;
}

export function grawlix(length: number, random: () => number = Math.random): string {
  const size = Math.max(GRAWLIX_MIN, Math.min(GRAWLIX_MAX, length));
  let out = '';
  for (let i = 0; i < size; i++) {
    out += GRAWLIX_CHARS[Math.floor(random() * GRAWLIX_CHARS.length)];
  }
  return out;
}

/**
 * Remplace chaque plage par un masque. Un lien ou une invitation est suivi
 * d'une mention qui explique le trou dans la phrase.
 */
export function censorContent(
  content: string,
  ranges: CensorRange[],
  random: () => number = Math.random,
  locale: BotLocale = 'fr',
): string {
  const merged = mergeRanges(ranges);
  let out = content;

  for (let i = merged.length - 1; i >= 0; i--) {
    const { start, end, kind } = merged[i];
    const label = kindLabel(kind, locale);
    const mask = `\`${grawlix(end - start, random)}\`${label ? ` ${label}` : ''}`;
    out = out.slice(0, start) + mask + out.slice(end);
  }

  if (out.length > MAX_MESSAGE_LENGTH) out = `${out.slice(0, MAX_MESSAGE_LENGTH - 1)}…`;
  return out;
}

/** Une invitation Discord se repère au contenu, quelle que soit la règle qui l'a captée. */
export function classifyLink(text: string): CensorKind {
  return /discord(?:app)?\.(?:gg|com\/invite)\//i.test(text) ? 'invite' : 'link';
}

export interface BlockedEvent {
  ruleName: string;
  keyword: string | null;
  matchedContent: string | null;
  content: string | null;
}

/**
 * Mot réellement écrit par le membre : c'est lui qu'on autorise, jamais le
 * motif à astérisque de la règle, qui neutraliserait tout le filtre.
 */
function blockedWord({ keyword, matchedContent, content }: BlockedEvent): string | null {
  const text = (content ?? '').toLowerCase();
  let word = matchedContent?.trim().toLowerCase() ?? '';
  const at = word ? text.indexOf(word) : -1;
  if (at >= 0) {
    // Étend le passage au mot entier ; une URL s'étend jusqu'aux espaces.
    const part = word.includes('/') ? /\S/u : /[\p{L}\p{N}]/u;
    let start = at;
    let end = at + word.length;
    while (start > 0 && part.test(text[start - 1])) start--;
    while (end < text.length && part.test(text[end])) end++;
    word = text.slice(start, end);
  } else if (!word && keyword) {
    // Déclenchements enregistrés avant que le passage ne soit conservé.
    const [range] = keyword.includes('*') ? findKeywordRanges(text, [keyword], [], 'word') : [];
    word = keyword.includes('*') ? (range ? text.slice(range.start, range.end) : '') : keyword.toLowerCase();
  }
  word = word.replace(/^\*+|\*+$/g, '').trim();
  // 60 caractères : longueur maximale d'une entrée de liste d'autorisation Discord.
  return word && word.length <= 60 ? word : null;
}

/** Les couples mot / règle les plus bloqués, du plus fréquent au moins fréquent. */
export function topBlockedWords(events: BlockedEvent[], limit = 20): Array<{ word: string; ruleName: string; count: number }> {
  const totals = new Map<string, { word: string; ruleName: string; count: number }>();
  for (const event of events) {
    const word = blockedWord(event);
    if (!word) continue;
    const key = JSON.stringify([event.ruleName, word]);
    const row = totals.get(key) ?? { word, ruleName: event.ruleName, count: 0 };
    row.count++;
    totals.set(key, row);
  }
  return [...totals.values()].sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)).slice(0, limit);
}
