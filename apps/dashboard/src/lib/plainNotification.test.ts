import { expect, test } from 'bun:test';
import { plainNotification } from './plainNotification';

test('retire le Markdown Discord sans toucher aux pseudos', () => {
  expect(plainNotification('**Ana** : **x**\n> motif\n[Voir](https://a.b/c) a_b_c')).toBe('Ana : x\nmotif\nVoir a_b_c');
  expect(plainNotification('<t:0:R>', 'fr-FR')).not.toContain('<t:');
});
