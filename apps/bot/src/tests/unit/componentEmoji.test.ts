import { describe, expect, test } from 'bun:test';
import { componentEmoji } from '../../utils/emojis';

describe('componentEmoji', () => {
  test('garde les emojis que Discord accepte', () => {
    for (const e of ['📩', '🗂️', '🇫🇷', '👍🏽', '1️⃣', '👨‍👩‍👧', '<:serveur_perso:123456789012345678>']) expect(componentEmoji(e)).toBe(e);
  });

  test('écarte ce que Discord refuse', () => {
    for (const e of ['', null, ':inconnu:', 'ticket', '1', '📩 aide', '<:x:12>']) expect(componentEmoji(e)).toBeUndefined();
  });
});
