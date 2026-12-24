import { expect, test } from 'bun:test';
import { discordAutoModReason } from '../../services/moderation/autoModService.js';

test('la raison nomme la règle et cite le passage bloqué', () => {
  expect(discordAutoModReason('Insultes', 'gros  mot')).toBe('[AutoMod Discord] Insultes : « gros mot »');
});

test('sans passage, seule la règle est nommée', () => {
  expect(discordAutoModReason('Insultes', null)).toBe('[AutoMod Discord] Insultes');
});
