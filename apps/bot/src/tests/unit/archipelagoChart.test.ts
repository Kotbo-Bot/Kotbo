import { describe, expect, test } from 'bun:test';
import { loadImage } from '@napi-rs/canvas';
import { parseChartArea } from '@kotbo/shared';
import { chartLife as chartLifeOf, renderChartImage, renderSouvenirImage, type ChartInput } from '../../services/features/archipelago/archipelagoChart.js';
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
  scene: { stage: 0, feast: null },
  ...over,
});
type Foes = Parameters<typeof chartLifeOf>[3];
const chartLife = (view: ChartInput, crew: Parameters<typeof chartLifeOf>[1], whale = sea.start, foes: Foes = []) => chartLifeOf(view, crew, whale, foes);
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

  test('la baleine blanche ne se montre que sur une case découverte', () => {
    const seen = chartLife(input(), []).whale!;
    expect(Math.abs(seen.x - 0.5)).toBeLessThan(0.02);
    expect(chartLife(input({ discovered: new Set([sea.start]) }), [], lair).whale).toBeNull();
  });

  test('ce qui rôde se montre sur une case découverte, sauf le vaisseau fantôme', () => {
    const foes: Foes = [{ id: 'CORSAIR:0', kind: 'CORSAIR', cell: sea.start }, { id: 'GHOST_SHIP:0', kind: 'GHOST_SHIP', cell: sea.start }, { id: 'CORSAIR:1', kind: 'CORSAIR', cell: lair }];
    const { foes: shown } = chartLife(input({ discovered: new Set([sea.start]) }), [], sea.start, foes);
    expect(shown.map(({ kind }) => kind)).toEqual(['CORSAIR']);
    expect(Math.abs(shown[0]!.x - 0.5)).toBeLessThan(0.02);
  });

  test('la ville qui grandit et une fête redemandent un fond', () => {
    const revisions = [{ stage: 0, feast: null }, { stage: 1, feast: null }, { stage: 1, feast: 'CHRISTMAS' as const }].map((scene) => chartLife(input({ scene }), []).revision);
    expect(new Set(revisions).size).toBe(3);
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

  test('le souvenir se dessine, et montre la ville telle qu elle a fini', async () => {
    const souvenir = (stage: number) => renderSouvenirImage({
      ...input({ scene: { stage, feast: null } }), title: 'Mer', facts: ['Explorée à 100 %'], rankingTitle: 'Explorateurs', ranking: [{ name: 'Léa', score: '40' }],
    });
    expect((await souvenir(0)).equals(await souvenir(3))).toBe(false);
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
