import { describe, expect, test } from 'bun:test';
import { isCorrectAnswer, nextSlot, parseQuestion } from '../../services/features/dailyQuestionRules.js';

describe('question du jour', () => {
  test('la correction ignore casse, accents et ponctuation', () => {
    expect(isCorrectAnswer('  éléphant ! ', ['Elephant'])).toBe(true);
    expect(isCorrectAnswer('lion', ['Elephant'])).toBe(false);
    expect(isCorrectAnswer("n'importe quoi", [])).toBe(true);
  });

  test('la saisie refuse ce que personne ne pourrait répondre', () => {
    expect(parseQuestion('Q ?', ['Oui'], [])).toEqual({ error: 'choices' });
    expect(parseQuestion('Q ?', ['Oui', 'Non'], ['Peut-être'])).toEqual({ error: 'answer' });
    expect(parseQuestion('  ', [], [])).toEqual({ error: 'prompt' });
    expect(parseQuestion(' Q ? ', ['Oui', 'Non', ''], ['oui'])).toEqual({ prompt: 'Q ?', choices: ['Oui', 'Non'], answers: ['Oui'] });
  });

  test('le créneau suivant reste sur la grille sans rattrapage', () => {
    const slot = new Date('2026-12-20T18:00:00Z');
    expect(nextSlot(slot, 24, slot).toISOString()).toBe('2026-12-21T18:00:00.000Z');
    expect(nextSlot(slot, 24, new Date('2026-12-23T20:00:00Z')).toISOString()).toBe('2026-12-24T18:00:00.000Z');
  });
});
