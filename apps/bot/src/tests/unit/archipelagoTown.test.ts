import { describe, expect, test } from 'bun:test';
import { ARCHIPELAGO_SEA_SIZES } from '@kotbo/shared';
import {
  CARGO_VALUE, TOWN_BONUS, TOWN_STEPS, applyOutcome, cargoWorth, createProgress, createSailor, islandActions, islandAt, raidOn, resolveAction, townStage,
  type Sailor, type SeaProgress,
} from '../../services/features/archipelago/archipelagoEngine.js';
import { generateSea, neighbors, townOf, type Island } from '../../services/features/archipelago/archipelagoMap.js';
import { feastOn } from '../../services/features/archipelago/archipelagoPalette.js';
import { SeededRng } from '../../utils/seededRng.js';

const sea = generateSea(11, 'SMALL');
const town = townOf(sea);
/** Un jour sans siège : la ville commerce. */
const DAY = Array.from({ length: 30 }, (_, index) => `2026-12-${String(index + 1).padStart(2, '0')}`).find((day) => !raidOn(sea, { townGifts: 9999 }, day))!;
const context = () => ({ now: 0, dayKey: DAY, rng: new SeededRng(1), sailorId: 'me' });
const shore = (island: Island) => island.cells.flatMap((cell) => neighbors(cell)).find((key) => islandAt(sea, key)?.id === island.id && sea.cells.get(key)?.islandId === null)!;
const at = (island: Island, over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, 0), position: shore(island), cargo: ['FRUIT', 'GEM'], ...over });
const given = (townGifts: number): SeaProgress => ({ ...createProgress(sea), townGifts });
const steps = TOWN_STEPS.SMALL;

describe('la ville du départ', () => {
  test('c est un village, à toutes les tailles, et ses étapes sont toujours plus longues', () => {
    for (const size of ARCHIPELAGO_SEA_SIZES) {
      expect(townOf(generateSea(3, size)).type).toBe('VILLAGE');
      expect([...TOWN_STEPS[size]].sort((a, b) => a - b)).toEqual([...TOWN_STEPS[size]]);
    }
  });

  test('un don vide la cale contre de la renommée, sans doublons ni vivre', () => {
    const before = at(town);
    const { sailor, outcome } = resolveAction(sea, given(0), before, { kind: 'GIVE' }, context());
    expect(sailor.cargo).toEqual([]);
    expect(outcome.gifts).toBe(2);
    expect(outcome.doubloons).toBe(0);
    expect(outcome.renown).toBeGreaterThan(0);
    expect(sailor.supplies).toBe(before.supplies);
    expect(() => resolveAction(sea, given(0), at(town, { cargo: [] }), { kind: 'GIVE' }, context())).toThrow('EMPTY_CARGO');
  });

  test('le don qui franchit un seuil fait grandir la ville, une seule fois', () => {
    const progress = given(steps[0] - 1);
    const { outcome } = resolveAction(sea, progress, at(town), { kind: 'GIVE' }, context());
    expect(outcome.townStage).toBe(1);
    applyOutcome(progress, 'lea', outcome);
    expect(townStage(sea, progress)).toBe(1);
    expect(resolveAction(sea, progress, at(town), { kind: 'GIVE' }, context()).outcome.townStage).toBeNull();
  });

  test('un grand port n accepte plus de don', () => {
    expect(islandActions(sea, given(0), town, DAY).map(({ kind }) => kind)).toEqual(['SELL', 'GIVE']);
    expect(islandActions(sea, given(steps[2]), town, DAY).map(({ kind }) => kind)).toEqual(['SELL']);
    expect(() => resolveAction(sea, given(steps[2]), at(town), { kind: 'GIVE' }, context())).toThrow('NOTHING_HERE');
  });

  test('les autres villages ne grandissent pas', () => {
    const other = sea.islands.find((island) => island.type === 'VILLAGE' && island.id !== town.id)!;
    expect(islandActions(sea, given(0), other, DAY).map(({ kind }) => kind)).toEqual(['SELL']);
    expect(() => resolveAction(sea, given(0), at(other), { kind: 'GIVE' }, context())).toThrow('NOTHING_HERE');
    expect(cargoWorth(sea, given(steps[2]), other, ['GEM'], DAY)).toBe(CARGO_VALUE.GEM);
  });

  test('chaque étape y fait mieux vendre, et la vente paie ce qui est annoncé', () => {
    const worth = [0, ...steps].map((gifts) => cargoWorth(sea, given(gifts), town, ['GEM', 'GEM'], DAY));
    expect(worth).toEqual([0, 1, 2, 3].map((stage) => Math.round(CARGO_VALUE.GEM * 2 * (1 + stage * TOWN_BONUS))));
    expect(resolveAction(sea, given(steps[2]), at(town, { cargo: ['GEM', 'GEM'] }), { kind: 'SELL' }, context()).outcome.doubloons).toBe(worth[3]);
  });
});

describe('les fêtes', () => {
  test('commencent et finissent aux jours dits, nouvel an compris', () => {
    const days = ['06-20', '06-21', '08-31', '09-01', '10-23', '10-24', '11-02', '11-03', '12-14', '12-15', '12-31'].map((day) => feastOn(`2027-${day}`));
    expect(days).toEqual([null, 'SUMMER', 'SUMMER', null, null, 'HALLOWEEN', 'HALLOWEEN', null, null, 'CHRISTMAS', 'CHRISTMAS']);
    expect([feastOn('2027-01-01'), feastOn('2027-01-05'), feastOn('2027-01-06')]).toEqual(['CHRISTMAS', 'CHRISTMAS', null]);
  });
});
