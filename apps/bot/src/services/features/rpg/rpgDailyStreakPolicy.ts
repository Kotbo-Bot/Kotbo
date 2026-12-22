/**
 * Série de récompenses journalières.
 *
 * Chaque jour réclamé d'affilée majore un peu plus la récompense, jusqu'à un plafond : revenir
 * tous les jours rapporte davantage, sans qu'une très longue série fasse exploser l'économie.
 */

import { DEFAULT_RPG_RULES } from '@kotbo/shared';

/**
 * Barème de la série : de gros paliers les premiers jours pour accrocher le joueur, puis de
 * petits gains qui récompensent la constance sans faire exploser l'économie.
 */
export const DAILY_STREAK_EARLY_STEP = DEFAULT_RPG_RULES.dailyStreakEarlyStepPct / 100;
/** Nombre de jours (après le premier) qui rapportent le gros palier : jours 2 à 6. */
export const DAILY_STREAK_EARLY_DAYS = DEFAULT_RPG_RULES.dailyStreakEarlyDays;
export const DAILY_STREAK_LATE_STEP = DEFAULT_RPG_RULES.dailyStreakLateStepPct / 100;

/** Majoration maximale : +100 %. */
export const DAILY_STREAK_MAX_BONUS = DEFAULT_RPG_RULES.dailyStreakMaxBonusPct / 100;

/**
 * Marge laissée après la fin de la recharge pour réclamer sans perdre sa série. Sans elle, un
 * joueur qui réclame à 20 h puis le lendemain à 21 h perdrait tout pour une heure de retard.
 */
export const DAILY_STREAK_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Série atteinte par la réclamation faite à `now`.
 *
 * La série continue si la réclamation précédente date de moins d'une recharge plus la marge,
 * et repart à 1 sinon (ou si le joueur n'a jamais réclamé).
 */
export function nextDailyStreak(lastDaily: Date | null, previousStreak: number, now: Date, cooldownMs: number): number {
  if (!lastDaily) return 1;
  const elapsed = now.getTime() - lastDaily.getTime();
  if (elapsed > cooldownMs + DAILY_STREAK_GRACE_MS) return 1;
  return Math.max(0, previousStreak) + 1;
}

/** Barème de la série, en majorations (0,1 = +10 %). */
export type DailyStreakScale = { earlyStep: number; earlyDays: number; lateStep: number; maxBonus: number };

export const DEFAULT_DAILY_STREAK_SCALE: Readonly<DailyStreakScale> = {
  earlyStep: DAILY_STREAK_EARLY_STEP,
  earlyDays: DAILY_STREAK_EARLY_DAYS,
  lateStep: DAILY_STREAK_LATE_STEP,
  maxBonus: DAILY_STREAK_MAX_BONUS,
};

/** Barème réglé par le serveur, saisi en pourcentages. */
export function dailyStreakScaleOf(rules: {
  dailyStreakEarlyStepPct: number;
  dailyStreakEarlyDays: number;
  dailyStreakLateStepPct: number;
  dailyStreakMaxBonusPct: number;
}): DailyStreakScale {
  return {
    earlyStep: rules.dailyStreakEarlyStepPct / 100,
    earlyDays: rules.dailyStreakEarlyDays,
    lateStep: rules.dailyStreakLateStepPct / 100,
    maxBonus: rules.dailyStreakMaxBonusPct / 100,
  };
}

/**
 * Majoration de la série, entre 0 (premier jour) et le plafond. Barème d'origine : +10 % par
 * jour du 2ᵉ au 6ᵉ jour (+50 %), puis +1 % par jour, jusqu'à +100 %.
 */
export function dailyStreakBonus(streak: number, scale: Readonly<DailyStreakScale> = DEFAULT_DAILY_STREAK_SCALE): number {
  if (streak <= 1) return 0;
  const days = streak - 1;
  const early = Math.min(days, scale.earlyDays);
  const late = days - early;
  const bonus = early * scale.earlyStep + late * scale.lateStep;
  return Math.min(scale.maxBonus, Math.round(bonus * 100) / 100);
}

/** Récompense majorée de la série, arrondie à l'unité inférieure comme le tirage de base. */
export function applyDailyStreak(baseReward: number, streak: number, scale: Readonly<DailyStreakScale> = DEFAULT_DAILY_STREAK_SCALE): number {
  return Math.floor(baseReward * (1 + dailyStreakBonus(streak, scale)));
}
