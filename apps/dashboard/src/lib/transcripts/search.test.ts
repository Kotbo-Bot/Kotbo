import { expect, test } from 'bun:test';
import type { LogTranscriptEntry } from '../api/transcripts';
import { entryMatches, highlightParts, searchTerms } from './search';

const entry = (over: Partial<LogTranscriptEntry> = {}): LogTranscriptEntry => ({
  id: '1', at: '2026-01-01T00:00:00Z', type: 'ban', source: 'moderation',
  actor: { id: 'u1', name: 'Éloïse' }, target: 'Jean', channelId: null,
  summary: 'Bannissement pour spam', content: null, fields: { Raison: 'Publicité' }, ...over,
});

test('sans accents ni casse, tous les mots requis', () => {
  const terms = (q: string) => searchTerms(q);
  expect(entryMatches(entry(), terms('eloise'))).toBe(true);
  expect(entryMatches(entry(), terms('PUBLICITE spam'))).toBe(true);
  expect(entryMatches(entry(), terms('spam inconnu'))).toBe(false);
  expect(entryMatches(entry(), terms('  '))).toBe(true);
  expect(entryMatches(entry(), terms('moderation ban'))).toBe(true);
});

test('surlignage insensible aux accents, texte d’origine conservé', () => {
  expect(highlightParts('Éloïse a écrit', ['eloise'])).toEqual([
    { text: 'Éloïse', hit: true },
    { text: ' a écrit', hit: false },
  ]);
  expect(highlightParts('abc', [])).toEqual([{ text: 'abc', hit: false }]);
  expect(highlightParts('aXbx', ['x'])).toEqual([
    { text: 'a', hit: false }, { text: 'X', hit: true }, { text: 'b', hit: false }, { text: 'x', hit: true },
  ]);
});
