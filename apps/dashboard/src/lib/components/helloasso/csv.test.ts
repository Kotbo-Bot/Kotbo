import { describe, expect, test } from 'bun:test';
import { toCsv } from './csv';

describe('toCsv', () => {
  test('neutralise les formules et échappe les guillemets', () => {
    expect(toCsv([['=1+1', 'a"b', 'x;y']])).toBe('\uFEFF"\'=1+1";"a""b";"x;y"');
  });
});
