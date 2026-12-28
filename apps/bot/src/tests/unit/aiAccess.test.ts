import { describe, expect, test } from 'bun:test';
import { readChoices } from '../../services/ai/aiAccess.js';

describe('choix d\'IA par module', () => {
  test('sans réglage, Analytics reste éteint et les autres prennent la clé de Kotbo', () => {
    expect(readChoices({})).toEqual({ tickets: 'kotbo', analytics: 'off', level_import: 'kotbo', moderation: 'off', management: 'off', writing: 'kotbo' });
  });

  test('une valeur mal formée retombe sur le défaut', () => {
    expect(readChoices({ tickets: 3, analytics: 'cle-1', autre: 'x' })).toEqual({ tickets: 'kotbo', analytics: 'cle-1', level_import: 'kotbo', moderation: 'off', management: 'off', writing: 'kotbo' });
  });
});
