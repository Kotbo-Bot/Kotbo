import { describe, expect, test } from 'bun:test';
import { compactCount, countOf, emptyReactions, isMine, normalizeReactions, toggled } from './reactions';

const ALLOWED = ['🔥', '😍', '😂'];

describe('normalizeReactions', () => {
  test('garde les emojis autorisés et les compteurs positifs', () => {
    const state = normalizeReactions({ counts: { a: { '🔥': 3, '💩': 9, '😍': 0, '😂': -1 } }, mine: { a: ['🔥', '💩'] } }, ALLOWED);
    expect(state.counts).toEqual({ a: { '🔥': 3 } });
    expect(state.mine).toEqual({ a: ['🔥'] });
  });
  test('réponse vide ou absente', () => {
    expect(normalizeReactions(null, ALLOWED)).toEqual(emptyReactions());
    expect(normalizeReactions({}, ALLOWED)).toEqual(emptyReactions());
  });
});

describe('toggled', () => {
  test('pose puis retire, sans muter l’entrée', () => {
    const base = normalizeReactions({ counts: { a: { '🔥': 2 } } }, ALLOWED);
    const on = toggled(base, 'a', '🔥');
    expect(on.adding).toBe(true);
    expect(countOf(on.next, 'a', '🔥')).toBe(3);
    expect(isMine(on.next, 'a', '🔥')).toBe(true);
    expect(countOf(base, 'a', '🔥')).toBe(2);
    const off = toggled(on.next, 'a', '🔥');
    expect(off.adding).toBe(false);
    expect(countOf(off.next, 'a', '🔥')).toBe(2);
    expect(isMine(off.next, 'a', '🔥')).toBe(false);
  });
  test('retirer la dernière réaction supprime le compteur', () => {
    const on = toggled(emptyReactions(), 'b', '😂').next;
    expect(toggled(on, 'b', '😂').next.counts.b).toEqual({});
  });
});

test('compactCount', () => {
  expect(compactCount(999)).toBe('999');
  expect(compactCount(1250, 'en')).toBe('1.3 k');
});
