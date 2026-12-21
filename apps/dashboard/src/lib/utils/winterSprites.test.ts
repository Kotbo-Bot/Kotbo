import { describe, expect, test } from 'bun:test';
import type { PixelLayer } from './pixelArt';
import { SANTA_SLEIGH_PALETTE } from './santaSleighSprite';
import { FIREWORK, FIREWORK_PALETTES, GIFT, GIFT_PALETTES, STAR_TRAIL } from './winterSprites';

const sprites = [
  { name: 'cadeau', sprite: GIFT, palettes: GIFT_PALETTES },
  { name: 'traînée d’étoiles', sprite: STAR_TRAIL, palettes: [SANTA_SLEIGH_PALETTE] },
  { name: 'feu d’artifice', sprite: FIREWORK, palettes: FIREWORK_PALETTES },
];

const layersOf = (sprite: { layers: readonly PixelLayer[]; frames?: readonly (readonly PixelLayer[])[] }) => [
  ...sprite.layers,
  ...(sprite.frames ?? []).flat(),
];

describe('sprites d’hiver', () => {
  for (const { name, sprite, palettes } of sprites) {
    test(`${name} : chaque calque tient dans le cadre`, () => {
      for (const { x, y, rows } of layersOf(sprite)) {
        expect(y + rows.length).toBeLessThanOrEqual(sprite.height);
        for (const row of rows) expect(x + row.length).toBeLessThanOrEqual(sprite.width);
      }
    });

    test(`${name} : chaque palette couvre toutes les lettres`, () => {
      const used = new Set(layersOf(sprite).flatMap(({ rows }) => rows.flatMap((row) => [...row])));
      used.delete('.');
      for (const palette of palettes) expect([...used].filter((c) => !(c in palette))).toEqual([]);
    });
  }

  test('la traînée d’étoiles scintille sur deux images', () => {
    expect(STAR_TRAIL.frames.length).toBe(2);
  });

  test('le feu d’artifice a des lignes de même longueur', () => {
    expect(new Set(FIREWORK.layers[0].rows.map((row) => row.length)).size).toBe(1);
  });
});
