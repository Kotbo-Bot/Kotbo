import { describe, expect, test } from 'bun:test';
import { createProgress } from '../../services/features/archipelago/archipelagoEngine.js';
import {
  SEA_RADIUS,
  cellKey,
  cellsWithin,
  generateSea,
  hexDistance,
  neighbors,
  parseCell,
  type Sea,
} from '../../services/features/archipelago/archipelagoMap.js';

const SEEDS = Array.from({ length: 25 }, (_, index) => index * 7919 + 1);
const seas = (): Sea[] => SEEDS.map((seed) => generateSea(seed, 'SMALL'));

/** Cases de mer atteignables depuis le port de départ. */
function reachable(sea: Sea): Set<string> {
  const seen = new Set([sea.start]);
  const queue = [sea.start];
  while (queue.length > 0) {
    for (const next of neighbors(queue.pop()!)) {
      const cell = sea.cells.get(next);
      if (!cell || cell.islandId !== null || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return seen;
}

describe('hexagones', () => {
  test('une clé se relit à l identique', () => {
    expect(parseCell(cellKey(-3, 12))).toEqual({ q: -3, r: 12 });
  });

  test('six voisines, toutes à une case', () => {
    const around = neighbors('2,-1');
    expect(new Set(around).size).toBe(6);
    expect(around.every((key) => hexDistance('2,-1', key) === 1)).toBe(true);
  });

  test('un disque de rayon n compte 3n(n+1)+1 cases', () => {
    expect(cellsWithin('0,0', 0)).toEqual(['0,0']);
    expect(cellsWithin('4,-2', 3).length).toBe(37);
  });
});

describe('génération de la mer', () => {
  test('une même graine redonne la même mer, une autre graine en donne une autre', () => {
    expect(generateSea(42, 'SMALL')).toEqual(generateSea(42, 'SMALL'));
    expect(generateSea(43, 'SMALL').islands).not.toEqual(generateSea(42, 'SMALL').islands);
  });

  test('chaque taille remplit son disque', () => {
    for (const size of ['SMALL', 'MEDIUM', 'LARGE'] as const) {
      const radius = SEA_RADIUS[size];
      expect(generateSea(5, size).cells.size).toBe(3 * radius * (radius + 1) + 1);
    }
  });

  test('toute la mer est navigable et chaque île est abordable', () => {
    for (const sea of seas()) {
      const seen = reachable(sea);
      const water = [...sea.cells.values()].filter((cell) => cell.islandId === null);
      expect(seen.size).toBe(water.length);
      for (const island of sea.islands) {
        expect(island.cells.some((key) => neighbors(key).some((next) => seen.has(next)))).toBe(true);
      }
    }
  });

  test('deux îles sont toujours séparées par au moins deux cases de mer', () => {
    for (const sea of seas()) {
      for (const a of sea.islands) {
        for (const b of sea.islands) {
          if (a.id >= b.id) continue;
          for (const from of a.cells) for (const to of b.cells) expect(hexDistance(from, to)).toBeGreaterThan(2);
        }
      }
    }
  });

  test('le départ est en mer calme, avec un village tout proche', () => {
    for (const sea of seas()) {
      expect(sea.cells.get(sea.start)).toEqual({ islandId: null, kind: 'CALM' });
      const villages = sea.islands.filter((island) => island.type === 'VILLAGE');
      expect(Math.min(...villages.map((island) => hexDistance(sea.start, island.center)))).toBeLessThanOrEqual(6);
    }
  });

  test('aucune île n est à moitié visible à l ouverture', () => {
    for (const sea of seas()) {
      for (const key of createProgress(sea).discovered) expect(sea.cells.get(key)?.islandId).toBeNull();
    }
  });

  test('les six sortes d îles existent, et les événements de mer aussi', () => {
    for (const sea of seas()) {
      expect(new Set(sea.islands.map((island) => island.type)).size).toBe(6);
      const kinds = new Set([...sea.cells.values()].map((cell) => cell.kind));
      for (const kind of ['CALM', 'CURRENT', 'STORM', 'WRECK'] as const) expect(kinds.has(kind)).toBe(true);
    }
  });

  test('aucune île ne porte le nom d une autre', () => {
    for (const sea of seas()) expect(new Set(sea.islands.map((island) => island.name)).size).toBe(sea.islands.length);
  });
});
