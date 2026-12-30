import { describe, expect, test } from 'bun:test';
import { isPublicPath } from './publicPaths';

/**
 * Garde-fou : une route déclarée dans le bloc public d'App.svelte ne s'affiche
 * que si elle est reconnue ici. Le formulaire de support et la boutique y
 * étaient déclarés sans y figurer : la page ne s'affichait jamais, et un
 * visiteur non connecté était renvoyé vers la connexion.
 */
describe('pages publiques', () => {
  for (const path of ['/support/abc', '/boutique/abc', '/w/abc', '/123456789012345678/news']) {
    test(`${path} est reconnu comme page publique`, () => {
      expect(isPublicPath(path)).toBe(true);
    });
  }

  test('le tableau de bord ne l’est pas', () => {
    for (const path of ['/', '/members', '/login', '/profile/123456789012345678']) expect(isPublicPath(path)).toBe(false);
  });
});
