import { describe, expect, test } from 'bun:test';
import { PAGE_DOUBLOONS } from '../../services/features/archipelago/archipelagoBestiary.js';
import { CORSAIR_COUNT, CRAB_SHIFT_MS, GHOST_SIGHT, THEME_FOE, foeSeen, foesOf, type Foe } from '../../services/features/archipelago/archipelagoFoes.js';
import {
  FOE_RULES,
  availableActions,
  createProgress,
  createSailor,
  resolveAction,
  type ArchipelagoContext,
  type Sailor,
} from '../../services/features/archipelago/archipelagoEngine.js';
import { generateSea, hexDistance, lairCells, type Sea, type SeaSize, type SeaTheme } from '../../services/features/archipelago/archipelagoMap.js';
import { CARGO_MAX, NEW_SHIP } from '../../services/features/archipelago/archipelagoShip.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 23, 9);
const DAY = '2026-12-23';
const days = Array.from({ length: 20 }, (_, index) => `2027-01-${String(index + 1).padStart(2, '0')}`);
const seaOf = (theme: SeaTheme, size: SeaSize = 'SMALL') => generateSea(11, size, theme);
const context = (seed = 1, over: Partial<ArchipelagoContext> = {}): ArchipelagoContext => ({ now: NOW, dayKey: DAY, rng: new SeededRng(seed), sailorId: 'me', ...over });
const seen = (sea: Sea) => ({ ...createProgress(sea), discovered: new Set(sea.cells.keys()) });
const foe = (sea: Sea, kind: Foe['kind']) => foesOf(sea, DAY, NOW).find((entry) => entry.kind === kind)!;
const on = (sea: Sea, cell: string, over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, NOW), position: cell, ...over });
/** Une chasse dont le hasard donne l'issue voulue. */
function hunt(sea: Sea, kind: Foe['kind'], won: boolean, over: Partial<Sailor> = {}) {
  for (let seed = 1; seed < 300; seed++) {
    const result = resolveAction(sea, seen(sea), on(sea, foe(sea, kind).cell, over), { kind: 'HUNT' }, context(seed));
    if (result.outcome.hunt?.won === won) return result;
  }
  throw new Error('aucune graine');
}
const code = (run: () => unknown): string => {
  try {
    run();
    return 'NONE';
  } catch (error) {
    return (error as Error).message;
  }
};

describe('ce qui rôde', () => {
  test('des corsaires sur toutes les mers, plus nombreux sur les grandes, et un monstre par ambiance sauf au soleil', () => {
    for (const size of ['SMALL', 'MEDIUM', 'LARGE'] as SeaSize[]) {
      expect(foesOf(seaOf('SUNNY', size), DAY, NOW).map(({ kind }) => kind)).toEqual(Array(CORSAIR_COUNT[size]).fill('CORSAIR'));
    }
    for (const theme of ['ICE', 'MIST', 'CORAL', 'FIRE'] as SeaTheme[]) {
      const kinds = foesOf(seaOf(theme), DAY, NOW).map(({ kind }) => kind);
      expect(kinds).toEqual(['CORSAIR', THEME_FOE[theme]!]);
    }
    expect(new Set(foesOf(seaOf('MIST', 'LARGE'), DAY, NOW).map(({ id }) => id)).size).toBe(4);
  });

  test('en eau calme, loin du départ et des krakens, à la même place pour tous, ailleurs le lendemain', () => {
    const sea = seaOf('FIRE', 'MEDIUM');
    const cells = days.map((day) => foesOf(sea, day, NOW));
    for (const foes of cells) {
      for (const { cell } of foes) {
        expect(sea.cells.get(cell)).toEqual({ islandId: null, kind: 'CALM' });
        expect(hexDistance(sea.start, cell)).toBeGreaterThanOrEqual(4);
        expect(sea.lairs.some((lair) => lairCells(lair).includes(cell))).toBe(false);
      }
    }
    expect(foesOf(sea, DAY, NOW)).toEqual(foesOf(sea, DAY, NOW + 60_000));
    expect(new Set(cells.map((foes) => foes[0]!.cell)).size).toBeGreaterThan(15);
  });

  test('le crabe géant change de case toutes les six heures', () => {
    const sea = seaOf('CORAL');
    const spots = Array.from({ length: 12 }, (_, index) => foesOf(sea, DAY, NOW + index * CRAB_SHIFT_MS).find(({ kind }) => kind === 'GIANT_CRAB')!.cell);
    expect(new Set(spots).size).toBeGreaterThan(8);
    expect(foesOf(sea, DAY, NOW).find(({ kind }) => kind === 'CORSAIR')).toEqual(foesOf(sea, DAY, NOW + CRAB_SHIFT_MS).find(({ kind }) => kind === 'CORSAIR'));
  });

  test('rien ne se voit sous les nuages, et le vaisseau fantôme seulement de près', () => {
    const sea = seaOf('MIST');
    const ghost = foe(sea, 'GHOST_SHIP');
    const discovered = new Set(sea.cells.keys());
    const near = [...sea.cells.keys()].find((key) => hexDistance(key, ghost.cell) === GHOST_SIGHT)!;
    const far = [...sea.cells.keys()].find((key) => hexDistance(key, ghost.cell) === GHOST_SIGHT + 1)!;
    expect(foeSeen(ghost, discovered, near)).toBe(true);
    expect(foeSeen(ghost, discovered, far)).toBe(false);
    const corsair = foe(sea, 'CORSAIR');
    expect(foeSeen(corsair, discovered, sea.start)).toBe(true);
    expect(foeSeen(corsair, new Set([...discovered].filter((key) => key !== corsair.cell)), corsair.cell)).toBe(false);
  });
});

describe('chasse', () => {
  const sea = seaOf('SUNNY');
  const corsair = foe(sea, 'CORSAIR');

  test('à côté d un corsaire, on peut l attaquer ; de loin ou sous les nuages, non', () => {
    expect(availableActions(sea, seen(sea), on(sea, corsair.cell), context())).toContainEqual({ kind: 'HUNT' });
    const far = [...sea.cells.keys()].find((key) => hexDistance(key, corsair.cell) === 2 && sea.cells.get(key)?.islandId === null)!;
    expect(code(() => resolveAction(sea, seen(sea), on(sea, far), { kind: 'HUNT' }, context()))).toBe('NOTHING_HERE');
    const hidden = { ...seen(sea), discovered: new Set([...sea.cells.keys()].filter((key) => key !== corsair.cell)) };
    expect(code(() => resolveAction(sea, hidden, on(sea, corsair.cell), { kind: 'HUNT' }, context()))).toBe('NOTHING_HERE');
  });

  test('vaincu, il paie sa prime une fois par jour et par marin ; le lendemain, il revient', () => {
    const { sailor, outcome } = hunt(sea, 'CORSAIR', true);
    expect(sailor.supplies).toBe(createSailor(sea, NOW).supplies - 1);
    expect(outcome.doubloons).toBe(FOE_RULES.CORSAIR.doubloons + PAGE_DOUBLOONS);
    expect(outcome.renown).toBeGreaterThan(0);
    expect(outcome.hunt).toEqual({ foe: 'CORSAIR', won: true, burned: 0 });
    expect(code(() => resolveAction(sea, seen(sea), sailor, { kind: 'HUNT' }, context()))).toBe('ALREADY_HUNTED');
    const tomorrow = '2026-12-24';
    const next = foesOf(sea, tomorrow, NOW)[0]!;
    const result = resolveAction(sea, seen(sea), { ...sailor, position: next.cell }, { kind: 'HUNT' }, context(1, { dayKey: tomorrow }));
    expect(result.outcome.hunt?.foe).toBe('CORSAIR');
  });

  test('raté, il ne prend rien tant que la cale a de la place, et se laisse attaquer encore', () => {
    const { sailor, outcome } = hunt(sea, 'CORSAIR', false, { cargo: ['GEM'] });
    expect(outcome.doubloons).toBe(0);
    expect(sailor.cargo).toEqual(['GEM']);
    expect(code(() => resolveAction(sea, seen(sea), sailor, { kind: 'HUNT' }, context()))).toBe('NONE');
    const full = hunt(sea, 'CORSAIR', false, { cargo: [...Array<'GEM'>(CARGO_MAX - 1).fill('GEM'), 'FRUIT'] });
    expect(full.outcome.lost).toEqual(['FRUIT']);
  });

  test('les canons aident à vaincre', () => {
    const wins = (cannon: number) => Array.from({ length: 300 }, (_, seed) => (
      resolveAction(sea, seen(sea), on(sea, corsair.cell, { ship: { ...NEW_SHIP, cannon } }), { kind: 'HUNT' }, context(seed)).outcome.hunt!.won
    )).filter(Boolean).length;
    expect(wins(3)).toBeGreaterThan(wins(0) + 50);
  });
});

describe('monstres', () => {
  test('le vaisseau fantôme laisse un fragment de carte', () => {
    const { outcome, sailor } = hunt(seaOf('MIST'), 'GHOST_SHIP', true);
    expect(outcome.fragments).toBe(1);
    expect(sailor.fragments).toBe(1);
  });

  test('le serpent de lave crache une gemme, mais un tir raté brûle un vivre de plus', () => {
    const sea = seaOf('FIRE');
    expect(hunt(sea, 'LAVA_SERPENT', true).outcome.gained).toEqual(['GEM']);
    const missed = hunt(sea, 'LAVA_SERPENT', false);
    expect(missed.sailor.supplies).toBe(createSailor(sea, NOW).supplies - 2);
    expect(missed.outcome.hunt?.burned).toBe(1);
    expect(hunt(sea, 'LAVA_SERPENT', false, { supplies: 1 }).sailor.supplies).toBe(0);
  });

  test('le colosse de glace tombe à coup sûr, mais coûte deux vivres', () => {
    const sea = seaOf('ICE');
    const { sailor, outcome } = resolveAction(sea, seen(sea), on(sea, foe(sea, 'ICE_GIANT').cell), { kind: 'HUNT' }, context());
    expect(outcome.hunt?.won).toBe(true);
    expect(sailor.supplies).toBe(createSailor(sea, NOW).supplies - 2);
    expect(code(() => resolveAction(sea, seen(sea), on(sea, foe(sea, 'ICE_GIANT').cell, { supplies: 1 }), { kind: 'HUNT' }, context()))).toBe('NO_SUPPLIES');
  });

  test('le crabe géant lâche des perles, s il reste de la place', () => {
    const sea = seaOf('CORAL');
    expect(hunt(sea, 'GIANT_CRAB', true).outcome.gained).toEqual(['PEARL', 'PEARL']);
    const full = hunt(sea, 'GIANT_CRAB', true, { cargo: Array<'GEM'>(CARGO_MAX).fill('GEM') });
    expect(full.outcome.gained).toEqual([]);
    expect(full.outcome.doubloons).toBe(FOE_RULES.GIANT_CRAB.doubloons + PAGE_DOUBLOONS);
  });
});
