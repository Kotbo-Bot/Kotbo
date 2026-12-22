import { describe, expect, test } from 'bun:test';
import { loadImage } from '@napi-rs/canvas';
import { parseChartArea } from '@kotbo/shared';
import { chartLife, renderChartImage, type ChartInput } from '../../services/features/archipelago/archipelagoChart.js';
import { cellsWithin, generateSea } from '../../services/features/archipelago/archipelagoMap.js';

const sea = generateSea(11, 'SMALL');
const lair = sea.lairs[0]!;
const lighthouse = sea.islands.find((island) => island.type === 'LIGHTHOUSE')!;
const input = (over: Partial<ChartInput> = {}): ChartInput => ({
  sea,
  discovered: new Set(sea.cells.keys()),
  lit: new Set([lighthouse.id]),
  looted: new Set(),
  krakens: [{ lair, left: 9, total: 15 }],
  ...over,
});
const mate = (userId: string, position: string) => ({ userId, position, name: userId, sail: null, pet: null });

describe('carte vivante du dashboard', () => {
  test('ne donne que ce que l équipage a découvert', () => {
    const start = cellsWithin(sea.start, 2);
    const life = chartLife(input({ discovered: new Set(start) }), [mate('a', sea.start), mate('b', lair)]);
    expect(life.boats.map((boat) => boat.userId)).toEqual(['a']);
    expect([life.krakens, life.islands, life.beacons]).toEqual([[], [], []]);
  });

  test('place tout en fractions de la carte, le départ au centre', () => {
    const life = chartLife(input(), [mate('a', sea.start)]);
    expect(Math.abs(life.boats[0]!.x - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(life.boats[0]!.y - 0.5)).toBeLessThan(0.02);
    expect(life.krakens).toMatchObject([{ left: 9, total: 15 }]);
    expect(life.beacons.length).toBe(1);
    expect(life.islands.length).toBe(sea.islands.length);
    for (const { x, y } of [...life.islands, ...life.storms, ...life.krakens, ...life.beacons]) {
      expect(Math.min(x, y)).toBeGreaterThan(0);
      expect(Math.max(x, y)).toBeLessThan(1);
    }
  });

  test('un kraken repoussé disparaît, et le fond est à redessiner', () => {
    const beaten = chartLife(input({ krakens: [{ lair, left: 0, total: 15 }] }), []);
    expect(beaten.krakens).toEqual([]);
    expect(beaten.revision).not.toBe(chartLife(input(), []).revision);
    expect(chartLife(input({ krakens: [{ lair, left: 8, total: 15 }] }), []).revision).toBe(chartLife(input(), []).revision);
  });

  test('sur une case partagée, seul le premier bateau porte une étiquette', () => {
    const { boats } = chartLife(input(), ['a', 'b', 'c'].map((id) => mate(id, sea.start)));
    expect(boats.map((boat) => boat.more).sort()).toEqual([2, null, null]);
  });

  test('la mer suivante redemande un fond, même aussi peu explorée', () => {
    const fresh = (seed: number) => {
      const next = generateSea(seed, 'SMALL');
      return chartLife(input({ sea: next, discovered: new Set([next.start]), lit: new Set(), krakens: [] }), []).revision;
    };
    expect(fresh(12)).not.toBe(fresh(11));
  });

  test('un long pseudo est raccourci, comme sur les images du jeu', () => {
    const { boats } = chartLife(input(), [{ ...mate('a', sea.start), name: 'x'.repeat(32) }]);
    expect(boats[0]!.name.length).toBeLessThan(32);
  });

  test('un détail a les proportions de la carte entière', async () => {
    const whole = await loadImage(await renderChartImage(input()));
    const detail = await loadImage(await renderChartImage(input(), { x: 0.4, y: 0.4, zoom: 4 }));
    expect(Math.abs(whole.width / whole.height - detail.width / detail.height)).toBeLessThan(0.01);
    expect(Math.abs(whole.width / whole.height - chartLife(input(), []).ratio)).toBeLessThan(0.01);
  });

  test('une zone illisible ou hors de la carte est refusée', () => {
    expect(parseChartArea('0.25,0.5,2')).toEqual({ x: 0.25, y: 0.5, zoom: 2 });
    for (const value of [undefined, '', '0,0', 'a,0,2', '0,0,0.5', '0,0,100', '0.9,0,2', '-0.1,0,2', '0,0,NaN']) expect(parseChartArea(value)).toBeNull();
  });
});
