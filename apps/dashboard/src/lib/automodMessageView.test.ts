import { describe, expect, test } from 'bun:test';
import { splitAutomodMatch } from './automodMessageView';

describe('splitAutomodMatch', () => {
  test('surligne sans tenir compte de la casse et prend le mot-clé à la lettre', () => {
    expect(splitAutomodMatch('A.B axb', 'a.b')).toEqual([{ text: 'A.B', matched: true }, { text: ' axb', matched: false }]);
  });

  test('rend le message tel quel sans mot retenu', () => {
    expect(splitAutomodMatch('salut', undefined)).toEqual([{ text: 'salut', matched: false }]);
    expect(splitAutomodMatch('', 'x')).toEqual([]);
  });
});
