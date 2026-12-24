import { describe, expect, test } from 'bun:test';
import {
  ArchipelagoRefused,
  KRAKEN_LIVES,
  actionRefusal,
  applyOutcome,
  availableActions,
  createProgress,
  createSailor,
  explorationPercent,
  krakenInReach,
  krakens,
  resolveAction,
  type SeaProgress,
} from '../../services/features/archipelago/archipelagoEngine.js';
import { cellsWithin, generateSea, hexDistance, neighbors, type SeaSize } from '../../services/features/archipelago/archipelagoMap.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 22, 12);
const sea = generateSea(11, 'SMALL');
const lair = sea.lairs[0]!;
/** À portée de tir, et juste à côté de la zone barrée. */
const near = cellsWithin(lair, 2).find((key) => hexDistance(key, lair) === 2)!;
const context = (seed = 1) => ({ now: NOW, dayKey: '2026-12-22', rng: new SeededRng(seed) });
const known = (hits = 0): SeaProgress => ({ ...createProgress(sea), discovered: new Set(sea.cells.keys()), krakenHits: Array<number>(hits).fill(0) });
const sailorAt = (position: string, over = {}) => ({ ...createSailor(sea, NOW), position, ...over });
/** Une graine de hasard qui donne le résultat voulu. */
function strikeWith(hit: boolean, over = {}) {
  for (let seed = 1; seed < 200; seed++) {
    const result = resolveAction(sea, known(), sailorAt(near, over), { kind: 'FIGHT' }, context(seed));
    if (result.outcome.strike?.hit === hit) return result;
  }
  throw new Error('aucune graine');
}

const LAIRS: Record<SeaSize, number> = { SMALL: 1, MEDIUM: 2, LARGE: 3 };

describe('repaire du kraken', () => {
  test('un, deux ou trois selon la mer, en eau calme, loin du départ et les uns des autres, sans couper un passage', () => {
    for (const size of ['SMALL', 'MEDIUM', 'LARGE'] as SeaSize[]) {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const chart = generateSea(seed, size);
        expect(chart.lairs.length).toBe(LAIRS[size]);
        for (const [index, lair] of chart.lairs.entries()) {
          expect(hexDistance(chart.start, lair)).toBeGreaterThanOrEqual(8);
          for (const key of cellsWithin(lair, 1)) expect(chart.cells.get(key)).toEqual({ islandId: null, kind: 'CALM' });
          // Un anneau d'eau complet autour de la zone : on peut toujours la contourner.
          for (const key of cellsWithin(lair, 2)) expect(chart.cells.get(key)?.islandId).toBeNull();
          for (const other of chart.lairs.slice(index + 1)) expect(hexDistance(lair, other)).toBeGreaterThanOrEqual(12);
        }
      }
    }
  });
});

describe('kraken', () => {
  test('barre sa zone tant qu il vit, puis la libère', () => {
    const direction = neighbors(near).findIndex((key) => hexDistance(key, lair) === 1);
    const move = { kind: 'MOVE', direction } as const;
    expect(actionRefusal(sea, known(), sailorAt(near), move, context())).toBe('KRAKEN');
    expect(actionRefusal(sea, known(KRAKEN_LIVES.SMALL), sailorAt(near), move, context())).toBeNull();
  });

  test('se montre entier dès qu on l aperçoit, une seule fois', () => {
    const far = cellsWithin(lair, 3).find((key) => hexDistance(key, lair) === 3 && sea.cells.get(key)?.islandId === null)!;
    const direction = neighbors(far).findIndex((key) => hexDistance(key, lair) === 2);
    const progress = createProgress(sea);
    const { outcome } = resolveAction(sea, progress, sailorAt(far), { kind: 'MOVE', direction }, context());
    expect(outcome.sightedKraken).toBe(true);
    for (const key of cellsWithin(lair, 1)) expect(outcome.revealed).toContain(key);
    applyOutcome(progress, 'a', outcome);
    expect(resolveAction(sea, progress, sailorAt(far), { kind: 'MOVE', direction }, context()).outcome.sightedKraken).toBe(false);
  });

  test('un tir coûte un vivre ; touché, il rapporte et entame la vie commune', () => {
    const { sailor, outcome } = strikeWith(true);
    expect(sailor.supplies).toBe(createSailor(sea, NOW).supplies - 1);
    expect(outcome.doubloons).toBeGreaterThan(0);
    expect(outcome.renown).toBeGreaterThan(0);
    const progress = known();
    applyOutcome(progress, 'a', outcome);
    expect(krakens(sea, progress)[0]!.left).toBe(KRAKEN_LIVES.SMALL - 1);
  });

  test('raté, il emporte une marchandise, ou rien si la cale est vide', () => {
    expect(strikeWith(false, { cargo: ['GEM', 'FRUIT'] }).sailor.cargo).toEqual(['GEM']);
    const empty = strikeWith(false);
    expect(empty.outcome.lost).toEqual([]);
    expect(empty.outcome.doubloons).toBe(0);
  });

  test('ne s attaque ni de loin, ni une fois repoussé', () => {
    expect(availableActions(sea, known(), sailorAt(near), context())).toContainEqual({ kind: 'FIGHT' });
    expect(() => resolveAction(sea, known(), sailorAt(sea.start), { kind: 'FIGHT' }, context())).toThrow(ArchipelagoRefused);
    expect(() => resolveAction(sea, known(KRAKEN_LIVES.SMALL), sailorAt(near), { kind: 'FIGHT' }, context())).toThrow(ArchipelagoRefused);
  });

  test('la mer ne se termine pas tant qu il rôde ; le dernier coup la termine', () => {
    const progress = known(KRAKEN_LIVES.SMALL - 1);
    expect(explorationPercent(sea, progress)).toBe(99);
    for (let seed = 1; seed < 200; seed++) {
      const { outcome } = resolveAction(sea, progress, sailorAt(near), { kind: 'FIGHT' }, context(seed));
      if (!outcome.strike?.hit) continue;
      expect(outcome.strike.beaten).toBe(true);
      applyOutcome(progress, 'a', outcome);
      break;
    }
    expect(explorationPercent(sea, progress)).toBe(100);
  });

  test('sur une grande mer, chaque kraken a sa vie, et la mer attend le dernier', () => {
    const large = generateSea(3, 'LARGE');
    const total = KRAKEN_LIVES.LARGE;
    const progress = { ...createProgress(large), discovered: new Set(large.cells.keys()), krakenHits: Array<number>(total).fill(1) };
    expect(krakens(large, progress).map(({ left }) => left)).toEqual([total, 0, total]);
    expect(krakenInReach(large, progress, large.lairs[1]!)).toBeNull();
    expect(explorationPercent(large, progress)).toBe(99);

    const target = large.lairs[2]!;
    const position = cellsWithin(target, 2).find((key) => hexDistance(key, target) === 2)!;
    const { outcome } = resolveAction(large, progress, { ...createSailor(large, NOW), position }, { kind: 'FIGHT' }, context());
    expect(outcome.strike?.kraken).toBe(2);

    progress.krakenHits.push(...Array<number>(total).fill(0), ...Array<number>(total).fill(2));
    expect(explorationPercent(large, progress)).toBe(100);
  });
});
