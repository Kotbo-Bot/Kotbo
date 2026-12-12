import { describe, expect, test } from 'bun:test';
import type { APIMessage } from 'discord-api-types/v10';
import { findHits, likePattern, messageText } from '../../services/features/transcriptSearch.js';

const message = (id: string, content: string, authorId = '1'): APIMessage =>
  ({ id, content, embeds: [], author: { id: authorId, username: `u${authorId}` } }) as unknown as APIMessage;

const authors = { '1': { displayName: 'Léa', avatarUrl: '', bot: false, verified: false } };

describe('likePattern', () => {
  test('échappe les jokers saisis par l’utilisateur', () => {
    expect(likePattern('100%_ok\\')).toBe('%100\\%\\_ok\\\\%');
  });
});

describe('findHits', () => {
  const data = {
    messages: [message('a', 'Bonjour, remboursement SVP'), message('b', 'Rien'), message('c', 'Le REMBOURSEMENT est fait'), message('d', 'remboursement 3')],
    authors,
  };

  test('compte tous les messages mais n’en renvoie que deux, sans tenir compte de la casse', () => {
    const hits = findHits(data, 'Remboursement');
    expect(hits?.total).toBe(3);
    expect(hits?.messages.map((m) => m.id)).toEqual(['a', 'c']);
    expect(hits?.authors['1']?.displayName).toBe('Léa');
  });

  test('aucun message ne correspond : null (une clé ou un identifiant du JSON ne compte pas)', () => {
    expect(findHits(data, 'author')).toBeNull();
    expect(findHits(data, '   ')).toBeNull();
  });

  test('cherche aussi dans le titre et la description des embeds', () => {
    const embed = { ...message('e', ''), embeds: [{ title: 'Facture', description: 'Détail du paiement' }] } as unknown as APIMessage;
    expect(messageText(embed)).toContain('paiement');
    expect(findHits({ messages: [embed], authors }, 'paiement')?.total).toBe(1);
  });
});
