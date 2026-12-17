import { expect, test } from 'bun:test';
import { AutoModerationRuleTriggerType as Type } from 'discord.js';
import { findNativeRule } from '../../services/moderation/autoModService.js';

const rules = [
  { name: 'Règle Discord', triggerType: Type.KeywordPreset },
  { name: 'Liens maison', triggerType: Type.Keyword },
];

test('un type limité à une règle reprend celle déjà en place', () => {
  expect(findNativeRule(rules, 'Kotbo AutoMod - Profanités', Type.KeywordPreset)?.name).toBe('Règle Discord');
});

test('une règle à mots-clés tierce n’est jamais reprise', () => {
  expect(findNativeRule(rules, 'Kotbo AutoMod - Liens', Type.Keyword)).toBeUndefined();
});
