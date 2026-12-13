import { describe, expect, test } from 'bun:test';
import { heroLength, isCustomEmoji } from './format';

describe('mise en forme du Wrapped', () => {
  test('un identifiant est un emoji de serveur, pas un caractère ni un compte', () => {
    expect(isCustomEmoji('1520043675848278116')).toBe(true);
    expect(isCustomEmoji('\u{1F923}')).toBe(false);
    expect(isCustomEmoji('170126')).toBe(false);
  });

  test("l'unité compte moins qu'un chiffre dans la largeur du héros", () => {
    expect(heroLength('13 031')).toBe(6);
    expect(heroLength('573', 'aventuriers')).toBeCloseTo(6.8);
  });
});
