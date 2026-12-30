import { describe, expect, test } from 'bun:test';
import {
  ArchipelagoRefused, KRAKEN_LIVES, applyOutcome, coursesOf, createProgress, createSailor, islandAt, resolveAction,
  type ArchipelagoContext, type Sailor, type SeaProgress,
} from '../../services/features/archipelago/archipelagoEngine.js';
import { generateSea, lairCells, neighbors, type Sea } from '../../services/features/archipelago/archipelagoMap.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 30, 12);
const sea = generateSea(11, 'SMALL');
const everywhere: SeaProgress = { ...createProgress(sea), discovered: new Set(sea.cells.keys()), founders: new Map(sea.islands.map(({ id }) => [id, 'ana'])) };
const context = (seed = 1): ArchipelagoContext => ({ now: NOW, dayKey: '2026-12-30', rng: new SeededRng(seed), sailorId: 'me' });
const sailor = (over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, NOW), ...over });
const sail = (island: number, from = sailor(), progress = everywhere, seed = 1) => resolveAction(sea, progress, from, { kind: 'COURSE', island }, context(seed));
const cellsOf = (directions: readonly number[], start: string) => {
  let position = start;
  return directions.map((direction) => (position = neighbors(position)[direction]!));
};
/** La même mer, sans tempête, courant ni épave. */
const calm: Sea = { ...sea, cells: new Map([...sea.cells].map(([key, cell]) => [key, { ...cell, kind: 'CALM' }])) };

describe('routes', () => {
  test('chaque route reste en mer connue et finit au bord de son île', () => {
    const courses = coursesOf(sea, everywhere, sea.start);
    expect(courses.length).toBeGreaterThan(5);
    for (const { island, directions, cost } of courses) {
      const cells = cellsOf(directions, sea.start);
      expect(cells.every((key) => sea.cells.get(key)?.islandId === null)).toBe(true);
      expect(islandAt(sea, cells.at(-1)!)?.id).toBe(island.id);
      expect(cost).toBe(cells.filter((key) => sea.cells.get(key)!.kind !== 'CURRENT').length);
    }
    expect(courses.map(({ cost }) => cost)).toEqual(courses.map(({ cost }) => cost).toSorted((a, b) => a - b));
  });

  test('une île sous les nuages ou derrière eux ne se propose pas', () => {
    const known = new Set([...createProgress(sea).discovered]);
    for (const { island, directions } of coursesOf(sea, { ...everywhere, discovered: known }, sea.start)) {
      expect(island.cells.some((key) => known.has(key))).toBe(true);
      expect(cellsOf(directions, sea.start).every((key) => known.has(key))).toBe(true);
    }
  });

  test('un kraken se contourne, sa zone se traverse une fois qu il est repoussé', () => {
    const barred = new Set(sea.lairs.flatMap(lairCells));
    const crosses = (progress: SeaProgress) => [...sea.cells.keys()].filter((key) => sea.cells.get(key)!.islandId === null && !barred.has(key)).slice(0, 80)
      .some((start) => coursesOf(sea, progress, start).some(({ directions }) => cellsOf(directions, start).some((key) => barred.has(key))));
    expect(crosses(everywhere)).toBe(false);
    const krakenHits = Array.from({ length: KRAKEN_LIVES.SMALL }, () => ({ kraken: 0, by: 'ana', at: NOW }));
    expect(coursesOf(sea, { ...everywhere, krakenHits }, sea.lairs[0]!).length).toBeGreaterThan(0);
  });

  test('l île qu on borde déjà n est pas proposée', () => {
    const { island, directions } = coursesOf(sea, everywhere, sea.start)[0]!;
    const berth = cellsOf(directions, sea.start).at(-1) ?? sea.start;
    expect(coursesOf(sea, everywhere, berth).some((course) => course.island.id === island.id)).toBe(false);
  });
});

describe('mettre le cap', () => {
  const quiet = (island: number, from: Sailor) => Array.from({ length: 200 }, (_, seed) => resolveAction(calm, everywhere, from, { kind: 'COURSE', island }, context(seed)));
  const target = coursesOf(calm, everywhere, sea.start).find(({ cost }) => cost >= 3 && cost <= 8)!;

  test('mène à l île au prix du chemin fait case par case', () => {
    const arrived = quiet(target.island.id, sailor()).find(({ outcome }) => outcome.course!.arrived)!;
    expect(islandAt(sea, arrived.sailor.position)?.id).toBe(target.island.id);
    expect(arrived.outcome.course!.cells).toBe(target.directions.length);
    expect(arrived.sailor.supplies).toBe(sailor().supplies - target.cost);
  });

  test('une rencontre arrête le bateau sur sa case', () => {
    const met = quiet(target.island.id, sailor()).find(({ sailor: after, outcome }) => after.encounter && !outcome.course!.arrived)!;
    expect(met.outcome.course!.cells).toBeLessThan(target.directions.length);
    expect(met.sailor.position).toBe(cellsOf(target.directions, sea.start)[met.outcome.course!.cells - 1]!);
  });

  test('sans assez de vivres il s arrête en route, sans aucun il ne part pas', () => {
    const short = quiet(target.island.id, sailor({ supplies: 2 })).find(({ sailor: after }) => !after.encounter)!;
    expect(short.outcome.course).toEqual({ island: target.island.id, cells: 2, arrived: false });
    expect(short.sailor.supplies).toBe(0);
    expect(() => resolveAction(calm, everywhere, sailor({ supplies: 0 }), { kind: 'COURSE', island: target.island.id }, context())).toThrow(ArchipelagoRefused);
  });

  test('une île inconnue ou inexistante se refuse', () => {
    expect(() => sail(9999)).toThrow(ArchipelagoRefused);
    expect(() => sail(sea.islands.at(-1)!.id, sailor(), createProgress(sea))).toThrow(ArchipelagoRefused);
  });

  test('ce qui se dévoile en route ne compte qu une fois', () => {
    // Un couloir connu : tout ce qui le borde se dévoile en le suivant.
    const corridor = new Set([sea.start, ...cellsOf(target.directions, sea.start), ...target.island.cells]);
    const progress: SeaProgress = { ...everywhere, discovered: corridor };
    for (let seed = 0; seed < 40; seed++) {
      const { outcome } = resolveAction(calm, progress, sailor(), { kind: 'COURSE', island: target.island.id }, context(seed));
      expect(new Set(outcome.revealed).size).toBe(outcome.revealed.length);
      expect(outcome.renown).toBe(outcome.revealed.length);
      const after = { ...progress, discovered: new Set(corridor) };
      applyOutcome(after, 'me', outcome);
      expect(after.discovered.size).toBe(corridor.size + outcome.revealed.length);
    }
  });
});
