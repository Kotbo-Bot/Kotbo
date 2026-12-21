import { describe, expect, test } from 'bun:test';
import type { PixelLayer } from './pixelArt';
import { SANTA_SLEIGH, SANTA_SLEIGH_FRAMES, SANTA_SLEIGH_PALETTE, SANTA_SLEIGH_SIZE } from './santaSleighSprite';

const allLayers: PixelLayer[] = [...SANTA_SLEIGH, ...SANTA_SLEIGH_FRAMES.flat()];

describe('sprite du traîneau', () => {
  test('a deux images pour le galop', () => {
    expect(SANTA_SLEIGH_FRAMES.length).toBe(2);
  });

  test('chaque calque tient dans le cadre du sprite', () => {
    for (const { x, y, rows } of allLayers) {
      expect(y + rows.length).toBeLessThanOrEqual(SANTA_SLEIGH_SIZE.height);
      for (const row of rows) expect(x + row.length).toBeLessThanOrEqual(SANTA_SLEIGH_SIZE.width);
    }
  });

  test("n'utilise que des couleurs de la palette", () => {
    const known = new Set(['.', ...Object.keys(SANTA_SLEIGH_PALETTE)]);
    const used = new Set(allLayers.flatMap(({ rows }) => rows.flatMap((row) => [...row])));
    expect([...used].filter((c) => !known.has(c))).toEqual([]);
  });
});
