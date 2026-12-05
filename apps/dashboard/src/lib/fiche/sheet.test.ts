import { describe, expect, test } from 'bun:test';
import { nextDetent, sheetClaims } from './sheet';

describe('fiche aimantée', () => {
  test('revient au cran le plus proche quand on lâche sans élan', () => {
    expect(nextDetent(760, 0, 800, 480)).toBe('full');
    expect(nextDetent(520, 0, 800, 480)).toBe('half');
    expect(nextDetent(120, 0, 800, 480)).toBe('closed');
  });

  test('un coup sec vers le bas descend d’un cran ou ferme', () => {
    expect(nextDetent(700, 1, 800, 480)).toBe('half');
    expect(nextDetent(420, 1.2, 800, 480)).toBe('closed');
    expect(nextDetent(560, -1.2, 800, 480)).toBe('full');
  });

  test('en plein écran, seul un tiré vers le bas en haut de contenu la déplace', () => {
    expect(sheetClaims('full', 0, 30, false, false)).toBe(true);
    expect(sheetClaims('full', 0, 30, false, true)).toBe(false);
    expect(sheetClaims('full', 0, -30, false, false)).toBe(false);
    expect(sheetClaims('full', 0, -30, true, true)).toBe(true);
  });

  test('à mi-hauteur tout geste vertical la déplace, jamais un geste horizontal', () => {
    expect(sheetClaims('half', 0, -30, false, false)).toBe(true);
    expect(sheetClaims('half', 40, 10, true, false)).toBe(false);
  });
});
