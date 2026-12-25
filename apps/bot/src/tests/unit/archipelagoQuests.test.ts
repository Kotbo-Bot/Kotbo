import { describe, expect, test } from 'bun:test';
import { createProgress, createSailor, resolveAction, type ArchipelagoOutcome } from '../../services/features/archipelago/archipelagoEngine.js';
import { generateSea } from '../../services/features/archipelago/archipelagoMap.js';
import { questProgressOf } from '../../services/features/archipelago/archipelagoQuests.js';
import { RPG_QUEST_OBJECTIVES } from '../../services/features/rpg/rpgQuestPolicy.js';
import { SeededRng } from '../../utils/seededRng.js';

const sea = generateSea(11, 'SMALL');
const quiet = resolveAction(sea, createProgress(sea), createSailor(sea, 0), { kind: 'SAIL' }, { now: 0, dayKey: '2026-12-23', rng: new SeededRng(1), sailorId: 'me' }).outcome;

describe('quêtes de L Archipel', () => {
  test('un geste sans exploit ne fait avancer aucune quête', () => {
    expect(questProgressOf(quiet)).toEqual([]);
  });

  test('chaque exploit compte pour son objectif, autant de fois qu il a eu lieu', () => {
    const outcome: ArchipelagoOutcome = {
      ...quiet,
      revealed: ['1,0', '2,0', '3,0'],
      foundIslands: [4],
      krakenHits: [{ kraken: 0, by: 'me', at: 0 }, { kraken: 0, by: 'me', at: 0 }],
      hunt: { foe: 'GHOST_SHIP', won: true, burned: 0 },
      raidHits: [{ day: '2026-12-23', by: 'me' }],
    };
    expect(questProgressOf(outcome)).toEqual([
      ['ARCHIPELAGO_CELLS', 3],
      ['ARCHIPELAGO_ISLANDS', 1],
      ['ARCHIPELAGO_KRAKEN_HITS', 2],
      ['ARCHIPELAGO_FOES', 1],
      ['ARCHIPELAGO_RAIDERS', 1],
    ]);
  });

  test('une chasse manquée ne compte pas', () => {
    expect(questProgressOf({ ...quiet, hunt: { foe: 'CORSAIR', won: false, burned: 0 } })).toEqual([]);
  });

  test('ses objectifs se proposent comme les autres', () => {
    for (const objective of ['ARCHIPELAGO_CELLS', 'ARCHIPELAGO_ISLANDS', 'ARCHIPELAGO_KRAKEN_HITS', 'ARCHIPELAGO_FOES', 'ARCHIPELAGO_RAIDERS']) {
      expect(RPG_QUEST_OBJECTIVES).toContain(objective as never);
    }
  });
});
