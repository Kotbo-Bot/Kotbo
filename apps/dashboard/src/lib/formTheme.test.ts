import { describe, test, expect } from 'bun:test';
import { contrastRatio } from '@kotbo/shared';
import { themeStyleVars } from './formTheme';

describe('texte sur la couleur d\'accent d\'un formulaire (RGAA 3.2)', () => {
  test('reste lisible quelle que soit la couleur choisie par le serveur', () => {
    for (const accentColor of ['#facc15', '#6366f1', '#111111', '#ffffff', '#22c55e']) {
      const on = themeStyleVars({ accentColor }).match(/--form-on-color:(#[0-9a-f]{6})/)?.[1] ?? '';
      expect(contrastRatio(on, accentColor)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
