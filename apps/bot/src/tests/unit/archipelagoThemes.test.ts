import { describe, expect, test } from 'bun:test';
import { ARCHIPELAGO_SEA_THEMES } from '@kotbo/shared';
import { createProgress, createSailor, krakenInReach, islandAt, resolveAction, type SeaProgress } from '../../services/features/archipelago/archipelagoEngine.js';
import { SEA_RULES, cellsWithin, generateSea, neighbors, nextTheme, type SeaCellKind, type SeaTheme } from '../../services/features/archipelago/archipelagoMap.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 23, 12);
const SEEDS = Array.from({ length: 12 }, (_, index) => index * 7919 + 1);
const context = () => ({ now: NOW, dayKey: '2026-12-23', rng: new SeededRng(1), sailorId: 'me' });
const count = (theme: SeaTheme, kind: SeaCellKind) =>
  SEEDS.reduce((sum, seed) => sum + [...generateSea(seed, 'SMALL', theme).cells.values()].filter((cell) => cell.kind === kind).length, 0);
const volcanoes = (theme: SeaTheme) => SEEDS.reduce((sum, seed) => sum + generateSea(seed, 'SMALL', theme).islands.filter((island) => island.type === 'VOLCANO').length, 0);

describe('mers à thème', () => {
  test('la glace a plus de courants, le corail plus d épaves, le feu plus de volcans', () => {
    expect(count('ICE', 'CURRENT')).toBeGreaterThan(count('SUNNY', 'CURRENT') * 1.8);
    expect(count('CORAL', 'WRECK')).toBeGreaterThan(count('SUNNY', 'WRECK') * 1.8);
    expect(volcanoes('FIRE')).toBeGreaterThan(volcanoes('SUNNY') * 1.8);
  });

  test('chaque thème garde les six sortes d îles', () => {
    for (const theme of ARCHIPELAGO_SEA_THEMES) {
      expect(new Set(generateSea(11, 'SMALL', theme).islands.map((island) => island.type)).size).toBe(6);
    }
  });

  test('la première mer est ensoleillée, et deux mers de suite ne se ressemblent pas', () => {
    expect(nextTheme(null, new SeededRng(1))).toBe('SUNNY');
    for (const theme of ARCHIPELAGO_SEA_THEMES) {
      const drawn = new Set(Array.from({ length: 80 }, (_, seed) => nextTheme(theme, new SeededRng(seed))));
      expect(drawn.has(theme)).toBe(false);
      expect(drawn.size).toBe(ARCHIPELAGO_SEA_THEMES.length - 1);
    }
  });
});

describe('mer de brume', () => {
  const sea = generateSea(11, 'SMALL', 'MIST');
  const sail = (position: string, direction: number, progress: SeaProgress) =>
    resolveAction(sea, progress, { ...createSailor(sea, NOW), position }, { kind: 'MOVE', direction }, context());

  test('en eau libre, on ne voit que devant soi', () => {
    const open = [...sea.cells.keys()].find((key) => cellsWithin(key, 3).every((near) => sea.cells.get(near)?.islandId === null && !sea.lairs.some((lair) => cellsWithin(lair, 3).includes(near))))!;
    const { sailor, outcome } = sail(open, 2, { ...createProgress(sea), discovered: new Set([open]) });
    expect(outcome.revealed.sort()).toEqual([sailor.position, neighbors(sailor.position)[2]].sort());
  });

  test('on n accoste jamais une île invisible, et un kraken à portée se montre', () => {
    for (const [key, cell] of sea.cells) {
      if (cell.islandId !== null) continue;
      neighbors(key).forEach((from, index) => {
        const direction = (index + 3) % 6;
        if (sea.cells.get(from)?.islandId !== null) return;
        const progress = { ...createProgress(sea), discovered: new Set([from]) };
        const lair = krakenInReach(sea, progress, key)?.lair;
        if (sea.lairs.some((center) => cellsWithin(center, 1).includes(key) || cellsWithin(center, 1).includes(from))) return;
        const { outcome } = sail(from, direction, progress);
        const island = islandAt(sea, key);
        if (island) expect(outcome.revealed).toContain(island.center);
        if (lair) expect(outcome.revealed).toContain(lair);
      });
    }
  });

  test('ses phares portent plus loin', () => {
    const lit = (theme: SeaTheme) => {
      const chart = generateSea(11, 'SMALL', theme);
      const island = chart.islands.find((entry) => entry.type === 'LIGHTHOUSE')!;
      const position = island.cells.flatMap((key) => neighbors(key)).find((key) => chart.cells.get(key)?.islandId === null)!;
      return resolveAction(chart, createProgress(chart), { ...createSailor(chart, NOW), position }, { kind: 'LIGHT' }, context()).outcome.revealed.length;
    };
    expect(SEA_RULES.MIST.lighthouseRadius).toBeGreaterThan(SEA_RULES.SUNNY.lighthouseRadius);
    expect(lit('MIST')).toBeGreaterThan(lit('SUNNY'));
  });
});
