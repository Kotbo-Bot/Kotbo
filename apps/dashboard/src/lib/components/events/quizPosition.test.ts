import { describe, expect, test } from 'bun:test';
import { quizPosition, type QuizQuestion } from './quizPosition';

const q = (id: string, status: string): QuizQuestion => ({ id, status, text: id, options: [], correctOptionIndex: 0 });

describe('quizPosition', () => {
  test('publié sans question lancée : on démarre, on ne « termine » pas', () => {
    const pos = quizPosition('PUBLISHED', [q('a', 'DRAFT'), q('b', 'DRAFT')]);
    expect([pos.phase, pos.current?.id, pos.isLast]).toEqual(['ready', 'a', false]);
  });

  test('la position suit la question en cours', () => {
    const pos = quizPosition('ONGOING', [q('a', 'COMPLETED'), q('b', 'ONGOING'), q('c', 'DRAFT')]);
    expect([pos.number, pos.current?.id, pos.isLast]).toEqual([2, 'b', false]);
  });

  test('brouillon et terminé', () => {
    expect(quizPosition('DRAFT', []).phase).toBe('draft');
    expect(quizPosition('COMPLETED', [q('a', 'COMPLETED')]).phase).toBe('finished');
  });
});
