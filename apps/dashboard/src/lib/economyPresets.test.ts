import { describe, test, expect } from 'bun:test';
import {
  DEFAULT_WORK_REWARD,
  ECONOMY_REWARD_RANGE,
  WORK_COOLDOWN_MINUTES_RANGE,
  WORK_LEVEL_BONUS_RANGE,
  WORK_XP_RANGE,
} from '@kotbo/shared';
import { ECONOMY_PRESETS, WORK_PACES, findEconomyPreset } from './economyPresets';

function within(value: number, range: { min: number; max: number }): boolean {
  return value >= range.min && value <= range.max;
}

describe('préréglages du travail', () => {
  test('chaque rythme tient dans les bornes que l’API applique', () => {
    for (const pace of Object.values(WORK_PACES)) {
      expect(within(pace.workRewardMin, ECONOMY_REWARD_RANGE)).toBe(true);
      expect(within(pace.workRewardMax, ECONOMY_REWARD_RANGE)).toBe(true);
      expect(pace.workRewardMax).toBeGreaterThanOrEqual(pace.workRewardMin);
      expect(within(pace.workLevelBonus, WORK_LEVEL_BONUS_RANGE)).toBe(true);
      expect(within(pace.workCooldownMin, WORK_COOLDOWN_MINUTES_RANGE)).toBe(true);
      expect(within(pace.workXpReward, WORK_XP_RANGE)).toBe(true);
    }
  });

  test('le rythme standard garde le travail par défaut', () => {
    // Sans quoi un serveur réglé sur « Standard » avant l'ajout du travail ne s'y
    // reconnaîtrait plus.
    expect(WORK_PACES.standard).toEqual(DEFAULT_WORK_REWARD);
    const standard = ECONOMY_PRESETS.find((preset) => preset.id === 'standard')!;
    expect(findEconomyPreset({ ...standard.values })?.id).toBe('standard');
  });

  test('du calme au généreux, le travail rapporte plus et plus souvent', () => {
    const { calm, standard, generous } = WORK_PACES;
    expect(calm.workRewardMax).toBeLessThan(standard.workRewardMax);
    expect(standard.workRewardMax).toBeLessThan(generous.workRewardMax);
    expect(calm.workCooldownMin).toBeGreaterThan(standard.workCooldownMin);
    expect(standard.workCooldownMin).toBeGreaterThan(generous.workCooldownMin);
  });
});
