import { describe, expect, test } from 'bun:test';
import { CLUE_PERCENTS, RIDDLE_DOUBLOONS, applyOutcome, availableActions, createProgress, createSailor, knownClues, resolveAction, type Sailor } from '../../services/features/archipelago/archipelagoEngine.js';
import { cellsWithin, generateSea, hexDistance, lairCells, neighbors, riddleMatches, type SeaTheme } from '../../services/features/archipelago/archipelagoMap.js';
import { ARCHIPELAGO_SEA_SIZES, ARCHIPELAGO_SEA_THEMES } from '@kotbo/shared';
import { SeededRng } from '../../utils/seededRng.js';

const sea = generateSea(11, 'SMALL');
const context = () => ({ now: 0, dayKey: '2026-12-23', rng: new SeededRng(1), sailorId: 'me' });
const at = (position: string, over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, 0), position, ...over });
const dive = (position: string, progress = createProgress(sea)) => resolveAction(sea, progress, at(position), { kind: 'DIVE' }, context());

describe('énigme du trésor englouti', () => {
  test('le trésor repose toujours en eau calme, hors des krakens, et ses indices disent vrai', () => {
    for (const size of ARCHIPELAGO_SEA_SIZES) {
      for (const theme of ARCHIPELAGO_SEA_THEMES as readonly SeaTheme[]) {
        for (const seed of [1, 2]) {
          const chart = generateSea(seed, size, theme);
          const riddle = chart.riddle!;
          expect(chart.cells.get(riddle.cell)).toEqual({ islandId: null, kind: 'CALM' });
          expect(chart.lairs.some((lair) => lairCells(lair).includes(riddle.cell))).toBe(false);
          expect(riddleMatches(chart, riddle)).toContain(riddle.cell);
        }
      }
    }
  });

  test('les trois indices réunis ne laissent que quelques cases à essayer', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const chart = generateSea(seed, 'SMALL');
      expect(riddleMatches(chart, chart.riddle!).length).toBeLessThanOrEqual(5);
    }
  });

  test('les indices se dévoilent avec l exploration', () => {
    expect(CLUE_PERCENTS.map((percent) => knownClues(percent))).toEqual([1, 2, 3]);
    expect(knownClues(CLUE_PERCENTS[1] - 1)).toBe(1);
  });

  test('plonger coûte un vivre et dit si l on brûle', () => {
    const { cell } = sea.riddle!;
    const warm = neighbors(cell).find((key) => sea.cells.get(key)?.islandId === null)!;
    const cold = [...sea.cells.keys()].find((key) => hexDistance(key, cell) > 5 && sea.cells.get(key)?.islandId === null)!;
    expect(dive(warm).outcome.dive).toBe('WARM');
    expect(dive(cold).outcome.dive).toBe('COLD');
    expect(dive(cold).sailor.supplies).toBe(at(cold).supplies - 1);
    expect(dive(cold).outcome.doubloons).toBe(0);
  });

  test('le premier à plonger au bon endroit l emporte, et lui seul', () => {
    const progress = createProgress(sea);
    const { outcome } = dive(sea.riddle!.cell, progress);
    expect(outcome.dive).toBe('FOUND');
    expect(outcome.doubloons).toBe(RIDDLE_DOUBLOONS);
    applyOutcome(progress, 'lea', outcome);
    expect(progress.riddleBy).toBe('lea');
    expect(() => dive(sea.riddle!.cell, progress)).toThrow();
  });

  test('la carte ne trahit pas l endroit', () => {
    expect(availableActions(sea, createProgress(sea), at(sea.riddle!.cell), context()).some((action) => action.kind === 'DIVE')).toBe(false);
    expect(cellsWithin(sea.start, 2)).not.toContain(sea.riddle!.cell);
  });
});
