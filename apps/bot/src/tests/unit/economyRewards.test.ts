import { describe, expect, test } from 'bun:test';
import {
  DAILY_COOLDOWN_HOURS_RANGE,
  DEFAULT_WORK_REWARD,
  ECONOMY_REWARD_RANGE,
  WORK_COOLDOWN_MINUTES_RANGE,
  clampEconomyInt,
  rollReward,
  workCooldownMs,
  workSalary,
} from '@kotbo/shared';

describe('rollReward', () => {
  test('reste dans la fourchette, bornes comprises', () => {
    expect(rollReward(50, 150, () => 0)).toBe(50);
    expect(rollReward(50, 150, () => 0.999999)).toBe(150);
  });

  test('une fourchette inversée est lue dans le bon sens', () => {
    expect(rollReward(150, 50, () => 0)).toBe(50);
    expect(rollReward(150, 50, () => 0.999999)).toBe(150);
  });

  test('une fourchette réduite à une valeur la rend toujours', () => {
    expect(rollReward(80, 80, () => 0.7)).toBe(80);
  });
});

describe('workSalary', () => {
  test('les réglages par défaut reproduisent l’ancien salaire codé en dur', () => {
    // Avant : 50 + niveau * 10 + random(0..49).
    expect(workSalary(DEFAULT_WORK_REWARD, 3, () => 0)).toBe(80);
    expect(workSalary(DEFAULT_WORK_REWARD, 3, () => 0.999999)).toBe(129);
  });

  test('le bonus par niveau s’ajoute au tirage', () => {
    const config = { workRewardMin: 100, workRewardMax: 100, workLevelBonus: 25 };
    expect(workSalary(config, 4, () => 0.5)).toBe(200);
  });

  test('un bonus nul rend un salaire indépendant du niveau', () => {
    const config = { workRewardMin: 10, workRewardMax: 10, workLevelBonus: 0 };
    expect(workSalary(config, 50, () => 0.5)).toBe(10);
  });
});

describe('workCooldownMs', () => {
  test('convertit les minutes réglées', () => {
    expect(workCooldownMs({ workCooldownMin: 90 })).toBe(90 * 60 * 1000);
  });

  test('une valeur hors bornes est ramenée dans la plage', () => {
    expect(workCooldownMs({ workCooldownMin: 0 })).toBe(WORK_COOLDOWN_MINUTES_RANGE.min * 60 * 1000);
  });
});

describe('clampEconomyInt', () => {
  test('ramène dans la plage et tronque', () => {
    expect(clampEconomyInt(2_000_000, ECONOMY_REWARD_RANGE)).toBe(ECONOMY_REWARD_RANGE.max);
    expect(clampEconomyInt(12.7, DAILY_COOLDOWN_HOURS_RANGE)).toBe(12);
    expect(clampEconomyInt(0, DAILY_COOLDOWN_HOURS_RANGE)).toBe(DAILY_COOLDOWN_HOURS_RANGE.min);
  });

  test('une valeur absente laisse le champ intact', () => {
    expect(clampEconomyInt(undefined, ECONOMY_REWARD_RANGE)).toBeUndefined();
  });
});
