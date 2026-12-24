import { describe, expect, test } from 'bun:test';
import { BEAST_KINDS, BESTIARY_DOUBLOONS, PAGE_DOUBLOONS, bestiaryGain, bestiaryPages, type Bestiary } from '../../services/features/archipelago/archipelagoBestiary.js';
import { foesOf } from '../../services/features/archipelago/archipelagoFoes.js';
import { KRAKEN_LIVES, createProgress, createSailor, resolveAction, type Sailor } from '../../services/features/archipelago/archipelagoEngine.js';
import { cellsWithin, generateSea, hexDistance } from '../../services/features/archipelago/archipelagoMap.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 23, 9);
const DAY = '2026-12-23';
const context = (seed = 1) => ({ now: NOW, dayKey: DAY, rng: new SeededRng(seed), sailorId: 'me' });
const allBut = (missing: (typeof BEAST_KINDS)[number]): Bestiary => Object.fromEntries(BEAST_KINDS.filter((kind) => kind !== missing).map((kind) => [kind, 1]));

describe('bestiaire', () => {
  test('une première victoire ouvre une page et paie, les suivantes comptent sans payer', () => {
    const first = bestiaryGain({}, ['CORSAIR']);
    expect(first).toEqual({ after: { CORSAIR: 1 }, pages: ['CORSAIR'], completed: false, doubloons: PAGE_DOUBLOONS });
    const again = bestiaryGain(first.after, ['CORSAIR']);
    expect(again).toEqual({ after: { CORSAIR: 2 }, pages: [], completed: false, doubloons: 0 });
  });

  test('la dernière page complète le bestiaire, une seule fois', () => {
    const done = bestiaryGain(allBut('GIANT_CRAB'), ['GIANT_CRAB']);
    expect(done.completed).toBe(true);
    expect(done.doubloons).toBe(PAGE_DOUBLOONS + BESTIARY_DOUBLOONS);
    expect(bestiaryPages(done.after)).toBe(BEAST_KINDS.length);
    expect(bestiaryGain(done.after, ['GIANT_CRAB']).completed).toBe(false);
  });

  test('sans victoire, rien ne change', () => {
    expect(bestiaryGain({ KRAKEN: 2 }, [])).toEqual({ after: { KRAKEN: 2 }, pages: [], completed: false, doubloons: 0 });
  });
});

describe('le bestiaire en mer', () => {
  const sea = generateSea(11, 'SMALL');
  const seen = () => ({ ...createProgress(sea), discovered: new Set(sea.cells.keys()) });

  test('un corsaire vaincu entre au bestiaire du marin et paie sa page', () => {
    const corsair = foesOf(sea, DAY, NOW)[0]!;
    const from: Sailor = { ...createSailor(sea, NOW), position: corsair.cell };
    for (let seed = 1; seed < 200; seed++) {
      const { sailor, outcome } = resolveAction(sea, seen(), from, { kind: 'HUNT' }, context(seed));
      if (!outcome.hunt?.won) {
        expect(outcome.bestiary).toBeNull();
        continue;
      }
      expect(sailor.bestiary).toEqual({ CORSAIR: 1 });
      expect(outcome.bestiary).toEqual({ pages: ['CORSAIR'], completed: false });
      const known = resolveAction(sea, seen(), { ...from, bestiary: { CORSAIR: 4 } }, { kind: 'HUNT' }, context(seed));
      expect(known.outcome.doubloons).toBe(outcome.doubloons - PAGE_DOUBLOONS);
      return;
    }
    throw new Error('aucune graine');
  });

  test('le coup de grâce d un kraken ouvre la page du kraken', () => {
    const lair = sea.lairs[0]!;
    const near = cellsWithin(lair, 2).find((key) => hexDistance(key, lair) === 2)!;
    const progress = { ...seen(), krakenHits: Array.from({ length: KRAKEN_LIVES.SMALL - 1 }, () => ({ kraken: 0, by: 'ana', at: 0 })) };
    for (let seed = 1; seed < 200; seed++) {
      const { sailor, outcome } = resolveAction(sea, progress, { ...createSailor(sea, NOW), position: near }, { kind: 'FIGHT' }, context(seed));
      if (!outcome.strike?.beaten) continue;
      expect(sailor.bestiary).toEqual({ KRAKEN: 1 });
      expect(outcome.bestiary?.pages).toEqual(['KRAKEN']);
      return;
    }
    throw new Error('aucune graine');
  });
});
