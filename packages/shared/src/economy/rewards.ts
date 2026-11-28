/**
 * Gains du `/daily` et de `/travailler`, réglés par serveur.
 *
 * Partagé entre le bot, qui tire les gains, et le dashboard, dont les curseurs
 * doivent proposer exactement les bornes que le bot accepte.
 */

export type IntRange = { readonly min: number; readonly max: number };

export const ECONOMY_REWARD_RANGE = { min: 1, max: 1_000_000 } as const;
export const DAILY_COOLDOWN_HOURS_RANGE = { min: 1, max: 168 } as const;
export const WORK_COOLDOWN_MINUTES_RANGE = { min: 1, max: 1_440 } as const;
export const WORK_LEVEL_BONUS_RANGE = { min: 0, max: 10_000 } as const;
export const WORK_XP_RANGE = { min: 0, max: 100_000 } as const;

/** Valeurs d'origine de `/travailler` : 50 + niveau x 10 + random(0..49) et 15 XP, toutes les heures. */
export const DEFAULT_WORK_REWARD = {
  workRewardMin: 50,
  workRewardMax: 99,
  workLevelBonus: 10,
  workCooldownMin: 60,
  workXpReward: 15,
} as const;

export function clampEconomyInt(value: number, range: IntRange): number;
export function clampEconomyInt(value: number | undefined, range: IntRange): number | undefined;
export function clampEconomyInt(value: number | undefined, range: IntRange): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value)) return range.min;
  return Math.min(range.max, Math.max(range.min, Math.trunc(value)));
}

/** Tirage uniforme entre deux bornes incluses, quel que soit leur ordre. */
export function rollReward(a: number, b: number, random: () => number = Math.random): number {
  const low = Math.min(a, b);
  const high = Math.max(a, b);
  return low + Math.floor(random() * (high - low + 1));
}

export function workSalary(
  config: { workRewardMin: number; workRewardMax: number; workLevelBonus: number },
  level: number,
  random: () => number = Math.random,
): number {
  return rollReward(config.workRewardMin, config.workRewardMax, random) + level * config.workLevelBonus;
}

export function workCooldownMs(config: { workCooldownMin: number }): number {
  return clampEconomyInt(config.workCooldownMin, WORK_COOLDOWN_MINUTES_RANGE) * 60 * 1000;
}
