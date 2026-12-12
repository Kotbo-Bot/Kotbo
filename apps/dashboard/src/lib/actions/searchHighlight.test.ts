import { describe, expect, test } from 'bun:test';
import { findOffsets } from './searchHighlight';

describe('findOffsets', () => {
  test('trouve chaque occurrence, sans tenir compte de la casse', () => {
    expect(findOffsets('Remboursement, puis REMBOURSEMENT', 'remboursement')).toEqual([[0, 13], [20, 33]]);
  });

  test('les occurrences ne se chevauchent pas', () => {
    expect(findOffsets('aaaa', 'aa')).toEqual([[0, 2], [2, 4]]);
  });

  test('un mot vide ou absent ne surligne rien', () => {
    expect(findOffsets('Bonjour', '  ')).toEqual([]);
    expect(findOffsets('Bonjour', 'salut')).toEqual([]);
  });
});
