import { describe, expect, test } from 'bun:test';
import {
  CARGO_VALUE,
  CONTRACTS,
  RAID_BOUNTY,
  RAID_DOUBLOONS,
  RAID_LIVES,
  TOWN_BONUS,
  TOWN_STEPS,
  cargoWorth,
  contractCounts,
  createProgress,
  createSailor,
  islandActions,
  islandAt,
  raidLost,
  raidOn,
  resolveAction,
  siegeOf,
  type ArchipelagoAction,
  type RaidHit,
  type Sailor,
  type SeaProgress,
} from '../../services/features/archipelago/archipelagoEngine.js';
import { generateSea, neighbors, townOf, type Island } from '../../services/features/archipelago/archipelagoMap.js';
import { SeededRng } from '../../utils/seededRng.js';

const sea = generateSea(11, 'SMALL');
const town = townOf(sea);
const NOW = Date.UTC(2027, 0, 1, 9);
const days = Array.from({ length: 200 }, (_, index) => new Date(NOW + index * 86_400_000).toISOString().slice(0, 10));
const hamlet = (over: Partial<SeaProgress> = {}): SeaProgress => ({ ...createProgress(sea), townGifts: TOWN_STEPS.SMALL[0], ...over });
/** Un jour de siège pour une ville qui a grandi. */
const DAY = days.find((day) => raidOn(sea, hamlet(), day))!;
const context = (seed = 1, sailorId = 'me') => ({ now: NOW, dayKey: DAY, rng: new SeededRng(seed), sailorId });
const shore = (island: Island) => island.cells.flatMap((cell) => neighbors(cell)).find((key) => islandAt(sea, key)?.id === island.id && sea.cells.get(key)?.islandId === null)!;
const defender = (over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, NOW), position: shore(town), ...over });
const hits = (count: number, by = 'crew', day = DAY): RaidHit[] => Array.from({ length: count }, () => ({ day, by }));
/** Un geste dont le hasard donne l'issue voulue. */
function defend(progress: SeaProgress, hit: boolean, over: Partial<Sailor> = {}) {
  for (let seed = 1; seed < 200; seed++) {
    const result = resolveAction(sea, progress, defender(over), { kind: 'DEFEND' }, context(seed));
    if (result.outcome.raid?.hit === hit) return result;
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

describe('raid sur la ville', () => {
  test('jamais sur un campement, de temps en temps sur une ville qui a grandi, le même pour tous', () => {
    expect(days.some((day) => raidOn(sea, createProgress(sea), day))).toBe(false);
    const share = days.filter((day) => raidOn(sea, hamlet(), day)).length / days.length;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.3);
    expect(raidOn(sea, hamlet(), DAY)).toBe(true);
    expect(siegeOf(sea, hamlet(), DAY)).toEqual({ left: RAID_LIVES.SMALL, total: RAID_LIVES.SMALL });
  });

  test('pendant le siège, la ville se défend mais ne commerce plus', () => {
    const kinds = (day: string) => islandActions(sea, hamlet(), town, day).map(({ kind }) => kind);
    expect(kinds(DAY)).toContain('DEFEND');
    expect(kinds(days.find((day) => !raidOn(sea, hamlet(), day))!)).not.toContain('DEFEND');
    const trader = defender({ cargo: ['GEM'] });
    for (const action of [{ kind: 'SELL' }, { kind: 'GIVE' }] as ArchipelagoAction[]) {
      expect(code(() => resolveAction(sea, hamlet(), trader, action, context()))).toBe('BESIEGED');
    }
    const other = sea.islands.find((island) => island.type === 'VILLAGE' && island.id !== town.id)!;
    expect(code(() => resolveAction(sea, hamlet(), { ...trader, position: shore(other) }, { kind: 'SELL' }, context()))).toBe('NONE');
  });

  test('un assaillant repoussé rapporte et compte au nom du défenseur ; manqué, il ne prend rien', () => {
    const { sailor, outcome } = defend(hamlet(), true);
    expect(sailor.supplies).toBe(createSailor(sea, NOW).supplies - 1);
    expect(outcome.raidHits).toEqual([{ day: DAY, by: 'me' }]);
    expect(outcome.doubloons).toBe(RAID_DOUBLOONS);
    const missed = defend(hamlet(), false, { cargo: ['GEM'] });
    expect(missed.outcome.raidHits).toEqual([]);
    expect(missed.sailor.cargo).toEqual(['GEM']);
  });

  test('hors siège, rien à repousser', () => {
    const calm = days.find((day) => !raidOn(sea, hamlet(), day))!;
    expect(code(() => resolveAction(sea, hamlet(), defender(), { kind: 'DEFEND' }, { ...context(), dayKey: calm }))).toBe('NOTHING_HERE');
  });

  test('le dernier assaillant repoussé lève le siège et partage la prime entre les défenseurs', () => {
    const progress = hamlet({ raidHits: [...hits(6, 'ana'), ...hits(RAID_LIVES.SMALL - 7, 'ben')] });
    const { outcome } = defend(progress, true);
    expect(outcome.raid).toEqual({ hit: true, repelled: true });
    const pool = RAID_BOUNTY.SMALL;
    const total = RAID_LIVES.SMALL;
    expect(outcome.bounty).toEqual(new Map([['ana', Math.floor((pool * 6) / total)], ['ben', Math.floor((pool * (total - 7)) / total)], ['me', Math.floor(pool / total)]]));
    expect(outcome.doubloons).toBe(RAID_DOUBLOONS + Math.floor(pool / total));
    const after = hamlet({ raidHits: [...progress.raidHits, ...outcome.raidHits] });
    expect(siegeOf(sea, after, DAY)).toBeNull();
    expect(code(() => resolveAction(sea, after, defender({ cargo: ['GEM'] }), { kind: 'SELL' }, context()))).toBe('NONE');
  });

  test('un siège non levé est perdu ; un siège levé ou un jour calme ne le sont pas', () => {
    expect(raidLost(sea, hamlet({ raidHits: hits(RAID_LIVES.SMALL - 1) }), DAY)).toBe(true);
    expect(raidLost(sea, hamlet({ raidHits: hits(RAID_LIVES.SMALL) }), DAY)).toBe(false);
    expect(raidLost(sea, hamlet(), days.find((day) => !raidOn(sea, hamlet(), day))!)).toBe(false);
  });

  test('pillée, la ville ne paie pas son bonus ce jour-là', () => {
    const calm = days.find((day) => !raidOn(sea, hamlet(), day))!;
    expect(cargoWorth(sea, hamlet(), town, ['GEM'], calm)).toBe(Math.round(CARGO_VALUE.GEM * (1 + TOWN_BONUS)));
    expect(cargoWorth(sea, hamlet({ pillagedOn: calm }), town, ['GEM'], calm)).toBe(CARGO_VALUE.GEM);
  });

  test('repousser un assaillant compte pour la prime des corsaires', () => {
    const { sailor } = defend(hamlet(), true, { contracts: { day: DAY, counts: { CORSAIR: CONTRACTS.CORSAIR.target - 1 }, paid: [] } });
    expect(contractCounts(sailor, DAY).counts.CORSAIR).toBe(CONTRACTS.CORSAIR.target);
  });
});
