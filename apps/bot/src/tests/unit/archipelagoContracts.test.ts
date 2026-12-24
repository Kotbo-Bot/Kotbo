import { describe, expect, test } from 'bun:test';
import { foesOf } from '../../services/features/archipelago/archipelagoFoes.js';
import {
  CONTRACTS,
  KRAKEN_LIVES,
  TOWN_STEPS,
  contractCounts,
  createProgress,
  createSailor,
  dailyContracts,
  resolveAction,
  type ArchipelagoAction,
  type ArchipelagoContext,
  type Sailor,
  type SeaProgress,
} from '../../services/features/archipelago/archipelagoEngine.js';
import { cellsWithin, generateSea, hexDistance, type Sea, type SeaTheme } from '../../services/features/archipelago/archipelagoMap.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 23, 9);
const DAY = '2026-12-23';
const days = Array.from({ length: 20 }, (_, index) => `2027-01-${String(index + 1).padStart(2, '0')}`);
const seaOf = (theme: SeaTheme) => generateSea(11, 'SMALL', theme);
const context = (seed = 1, dayKey = DAY): ArchipelagoContext => ({ now: NOW, dayKey, rng: new SeededRng(seed), sailorId: 'me' });
/** Mer toute découverte, kraken compris, et ville à l'étape voulue. */
const port = (sea: Sea, stage: number, over: Partial<SeaProgress> = {}): SeaProgress => ({
  ...createProgress(sea),
  discovered: new Set(sea.cells.keys()),
  townGifts: stage === 0 ? 0 : TOWN_STEPS.SMALL[stage - 1]!,
  ...over,
});
const kinds = (sea: Sea, progress: SeaProgress, dayKey = DAY) => dailyContracts(sea, progress, dayKey).map(({ kind }) => kind);
/** Joue l'action jusqu'à l'issue voulue, en repartant chaque fois du même marin. */
function play(sea: Sea, progress: SeaProgress, sailor: Sailor, action: ArchipelagoAction, won: (result: ReturnType<typeof resolveAction>) => boolean, dayKey = DAY) {
  for (let seed = 1; seed < 300; seed++) {
    const result = resolveAction(sea, progress, sailor, action, context(seed, dayKey));
    if (won(result)) return result;
  }
  throw new Error('aucune graine');
}

describe('tableau des primes', () => {
  const sea = seaOf('FIRE');

  test('la ville en affiche une de plus à chaque étape, la même toute la journée', () => {
    expect(kinds(sea, port(sea, 0))).toEqual([]);
    for (const stage of [1, 2, 3]) {
      expect(kinds(sea, port(sea, stage)).length).toBe(stage);
      expect(dailyContracts(sea, port(sea, stage), DAY)).toEqual(dailyContracts(sea, port(sea, stage), DAY));
    }
    expect(new Set(kinds(sea, port(sea, 3)))).toEqual(new Set(['KRAKEN', 'CORSAIR', 'MONSTER']));
    expect(new Set(days.map((day) => kinds(sea, port(sea, 1), day)[0])).size).toBeGreaterThan(1);
  });

  test('pas de prime de kraken sans kraken aperçu et vivant, ni de monstre au soleil', () => {
    const beaten = Array.from({ length: KRAKEN_LIVES.SMALL }, () => ({ kraken: 0, by: '', at: 0 }));
    expect(kinds(sea, port(sea, 3, { krakenHits: beaten }))).not.toContain('KRAKEN');
    expect(kinds(sea, port(sea, 3, { discovered: new Set([sea.start]) }))).not.toContain('KRAKEN');
    expect(kinds(seaOf('SUNNY'), port(seaOf('SUNNY'), 3))).not.toContain('MONSTER');
  });
});

describe('primes remplies', () => {
  const sea = seaOf('FIRE');
  const lair = sea.lairs[0]!;
  const near = cellsWithin(lair, 2).find((key) => hexDistance(key, lair) === 2)!;
  const hit = (result: ReturnType<typeof resolveAction>) => result.outcome.strike?.hit === true;
  const board = port(sea, 3);
  const shooter = (): Sailor => ({ ...createSailor(sea, NOW), position: near });

  test('la cible atteinte, la prime se paie une seule fois, en plus du reste', () => {
    let sailor = shooter();
    const { target, reward } = CONTRACTS.KRAKEN;
    for (let shot = 1; shot < target; shot++) {
      const { sailor: next, outcome } = play(sea, board, sailor, { kind: 'FIGHT' }, hit);
      expect(outcome.contracts).toEqual([]);
      sailor = next;
    }
    const done = play(sea, board, sailor, { kind: 'FIGHT' }, hit);
    expect(done.outcome.contracts).toEqual(['KRAKEN']);
    const plain = play(sea, board, shooter(), { kind: 'FIGHT' }, hit).outcome;
    expect(done.outcome.doubloons).toBe(plain.doubloons + reward);
    expect(done.outcome.renown).toBeGreaterThan(plain.renown);
    expect(contractCounts(done.sailor, DAY)).toEqual({ counts: { KRAKEN: target }, paid: ['KRAKEN'] });

    const again = play(sea, board, done.sailor, { kind: 'FIGHT' }, hit);
    expect(again.outcome.contracts).toEqual([]);
    expect(contractCounts(again.sailor, DAY).counts.KRAKEN).toBe(target + 1);
  });

  test('un tir manqué ne compte pas, et tout repart de zéro le lendemain', () => {
    const missed = play(sea, board, shooter(), { kind: 'FIGHT' }, (result) => !hit(result));
    expect(contractCounts(missed.sailor, DAY).counts).toEqual({});
    const today = play(sea, board, shooter(), { kind: 'FIGHT' }, hit).sailor;
    expect(contractCounts(today, '2026-12-24')).toEqual({ counts: {}, paid: [] });
    const tomorrow = play(sea, board, today, { kind: 'FIGHT' }, hit, '2026-12-24').sailor;
    expect(contractCounts(tomorrow, '2026-12-24').counts).toEqual({ KRAKEN: 1 });
  });

  test('sans prime affichée, la victoire compte mais ne paie rien de plus', () => {
    const corsair = foesOf(sea, DAY, NOW)[0]!;
    const sailor: Sailor = { ...createSailor(sea, NOW), position: corsair.cell, contracts: { day: DAY, counts: { CORSAIR: CONTRACTS.CORSAIR.target - 1 }, paid: [] } };
    const won = (result: ReturnType<typeof resolveAction>) => result.outcome.hunt?.won === true;
    expect(play(sea, port(sea, 0), sailor, { kind: 'HUNT' }, won).outcome.contracts).toEqual([]);
    expect(play(sea, port(sea, 3), sailor, { kind: 'HUNT' }, won).outcome.contracts).toEqual(['CORSAIR']);
  });

  test('vaincre le monstre de la mer remplit la prime du monstre', () => {
    const serpent = foesOf(sea, DAY, NOW).find(({ kind }) => kind === 'LAVA_SERPENT')!;
    const sailor: Sailor = { ...createSailor(sea, NOW), position: serpent.cell };
    const { outcome } = play(sea, board, sailor, { kind: 'HUNT' }, (result) => result.outcome.hunt?.won === true);
    expect(outcome.contracts).toEqual(['MONSTER']);
  });
});
