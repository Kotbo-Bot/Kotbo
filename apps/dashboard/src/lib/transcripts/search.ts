/**
 * Recherche dans les entrées d'une transcription : sans accents ni casse,
 * tous les mots doivent être trouvés, et les termes sont surlignables.
 */
import type { LogTranscriptEntry } from '../api/transcripts';
import { partyName } from './entries';

const strip = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function searchTerms(query: string): string[] {
  return strip(query).split(/\s+/).filter(Boolean);
}

function haystack(entry: LogTranscriptEntry): string {
  return strip(
    [
      entry.type,
      entry.source,
      partyName(entry.actor),
      partyName(entry.target),
      entry.summary,
      entry.content ?? '',
      ...Object.entries(entry.fields ?? {}).flat(),
    ].join('\n'),
  );
}

export function entryMatches(entry: LogTranscriptEntry, terms: string[]): boolean {
  if (terms.length === 0) return true;
  const text = haystack(entry);
  return terms.every((term) => text.includes(term));
}

export interface TextPart { text: string; hit: boolean }

/** Découpe `text` en morceaux, ceux qui contiennent un terme étant marqués `hit`. */
export function highlightParts(text: string, terms: string[]): TextPart[] {
  if (!text || terms.length === 0) return [{ text, hit: false }];
  // Texte normalisé caractère par caractère, avec l'index d'origine de chacun.
  let norm = '';
  const origin: number[] = [];
  for (let i = 0; i < text.length; i++) {
    for (const c of strip(text[i])) {
      norm += c;
      origin.push(i);
    }
  }
  const hit = new Array<boolean>(text.length).fill(false);
  for (const term of terms) {
    for (let at = norm.indexOf(term); at >= 0; at = norm.indexOf(term, at + 1)) {
      for (let k = at; k < at + term.length; k++) hit[origin[k]] = true;
    }
  }
  const parts: TextPart[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === hit[i]) last.text += text[i];
    else parts.push({ text: text[i], hit: hit[i] });
  }
  return parts;
}
