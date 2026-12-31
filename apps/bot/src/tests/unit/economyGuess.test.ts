import { describe, expect, test } from 'bun:test';
import { parseGuess } from '../../commands/economy/guess.js';

describe('/guess', () => {
  test('seul un nombre de 1 à 100 est une proposition', () => {
    expect(parseGuess(' 42 ')).toBe(42);
    expect(parseGuess('100')).toBe(100);
    for (const content of ['3 minutes svp', '0', '101', '12.5', '', 'salut']) expect(parseGuess(content)).toBeNull();
  });
});
