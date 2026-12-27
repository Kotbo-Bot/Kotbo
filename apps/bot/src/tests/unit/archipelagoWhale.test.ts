import { describe, expect, test } from 'bun:test';
import { applyOutcome, availableActions, createProgress, createSailor, resolveAction, whaleInReach, type Sailor } from '../../services/features/archipelago/archipelagoEngine.js';
import { cellsWithin, generateSea, hexDistance, lairCells, neighbors, whaleCell } from '../../services/features/archipelago/archipelagoMap.js';
import { SeededRng } from '../../utils/seededRng.js';

const sea = generateSea(11, 'SMALL');
const DAY = '2026-12-23';
const days = Array.from({ length: 30 }, (_, index) => `2027-01-${String(index + 1).padStart(2, '0')}`);
const context = (dayKey = DAY) => ({ now: 0, dayKey, rng: new SeededRng(1), sailorId: 'me' });
const whale = whaleCell(sea, DAY);
const seen = () => ({ ...createProgress(sea), discovered: new Set(sea.cells.keys()) });
const at = (position: string, over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, 0), position, ...over });

describe('la baleine blanche', () => {
  test('nage en eau calme, loin des krakens, à la même place toute la journée', () => {
    for (const day of days) {
      const key = whaleCell(sea, day);
      expect(whaleCell(sea, day)).toBe(key);
      expect(sea.cells.get(key)).toEqual({ islandId: null, kind: 'CALM' });
      expect(sea.lairs.some((lair) => lairCells(lair).includes(key))).toBe(false);
    }
  });

  test('change de place chaque jour et parcourt toute la mer', () => {
    const cells = days.map((day) => whaleCell(sea, day));
    expect(new Set(cells).size).toBeGreaterThan(25);
    const far = cells.slice(1).filter((key, index) => hexDistance(key, cells[index]) > 5);
    expect(far.length).toBeGreaterThan(20);
  });

  test('se photographie de près, sans vivre, une fois par jour et par marin', () => {
    const progress = seen();
    const sailor = at(neighbors(whale).find((key) => sea.cells.get(key)?.islandId === null)!, { supplies: 0 });
    const first = resolveAction(sea, progress, sailor, { kind: 'PHOTO' }, context());
    expect(first.outcome.photo).toEqual({ day: DAY, first: true });
    expect(first.outcome.renown).toBeGreaterThan(0);
    applyOutcome(progress, 'lea', first.outcome);
    expect(() => resolveAction(sea, progress, first.sailor, { kind: 'PHOTO' }, context())).toThrow('ALREADY_PHOTO');
    expect(resolveAction(sea, progress, sailor, { kind: 'PHOTO' }, context()).outcome.photo).toEqual({ day: DAY, first: false });
  });

  test('le lendemain, une nouvelle première photo est à prendre', () => {
    const next = '2026-12-24';
    const progress = { ...seen(), whalePhotoDay: DAY };
    const { outcome } = resolveAction(sea, progress, at(whaleCell(sea, next), { photoDay: DAY }), { kind: 'PHOTO' }, context(next));
    expect(outcome.photo).toEqual({ day: next, first: true });
  });

  test('ne se devine ni de loin ni sous les nuages', () => {
    const far = [...sea.cells.keys()].find((key) => hexDistance(key, whale) === 2)!;
    expect(whaleInReach(sea, seen(), far, DAY)).toBe(false);
    const hidden = { ...seen(), discovered: new Set([...sea.cells.keys()].filter((key) => key !== whale)) };
    expect(whaleInReach(sea, hidden, neighbors(whale)[0], DAY)).toBe(false);
    expect(availableActions(sea, hidden, at(neighbors(whale)[0]), context()).some(({ kind }) => kind === 'PHOTO')).toBe(false);
    expect(cellsWithin(whale, 1).length).toBe(7);
  });
});
