import { describe, expect, test } from 'bun:test';
import {
  applyDailyStreak,
  dailyStreakBonus,
  dailyStreakScaleOf,
  DAILY_STREAK_GRACE_MS,
  nextDailyStreak,
} from '../../services/features/rpg/rpgDailyStreakPolicy.js';

const HOUR = 60 * 60 * 1000;
const COOLDOWN = 20 * HOUR;
const now = new Date('2026-09-24T20:00:00Z');

describe('série du daily', () => {
  test('commence à 1 pour une première réclamation', () => {
    expect(nextDailyStreak(null, 0, now, COOLDOWN)).toBe(1);
  });

  test('continue quand la réclamation précédente date de la veille', () => {
    expect(nextDailyStreak(new Date(now.getTime() - 24 * HOUR), 3, now, COOLDOWN)).toBe(4);
  });

  test('pardonne un retard tant qu\'il reste dans la marge', () => {
    const last = new Date(now.getTime() - COOLDOWN - DAILY_STREAK_GRACE_MS);
    expect(nextDailyStreak(last, 5, now, COOLDOWN)).toBe(6);
  });

  test('repart à 1 après un jour manqué', () => {
    const last = new Date(now.getTime() - COOLDOWN - DAILY_STREAK_GRACE_MS - 1);
    expect(nextDailyStreak(last, 9, now, COOLDOWN)).toBe(1);
  });
});

describe('bonus de série', () => {
  test('rien le premier jour, +10 % par jour jusqu\'au 6e', () => {
    expect(dailyStreakBonus(1)).toBe(0);
    expect(dailyStreakBonus(2)).toBe(0.1);
    expect(dailyStreakBonus(6)).toBe(0.5);
  });

  test('puis +1 % par jour', () => {
    expect(dailyStreakBonus(7)).toBe(0.51);
    expect(dailyStreakBonus(16)).toBe(0.6);
  });

  test('plafonne à +100 %', () => {
    expect(dailyStreakBonus(56)).toBe(1);
    expect(dailyStreakBonus(365)).toBe(1);
  });

  test('majore la récompense et arrondit à l\'unité inférieure', () => {
    expect(applyDailyStreak(100, 1)).toBe(100);
    expect(applyDailyStreak(100, 4)).toBe(130);
    expect(applyDailyStreak(100, 10)).toBe(154);
    expect(applyDailyStreak(100, 500)).toBe(200);
  });
});

describe('barème réglé par le serveur', () => {
  const scale = dailyStreakScaleOf({ dailyStreakEarlyStepPct: 20, dailyStreakEarlyDays: 2, dailyStreakLateStepPct: 5, dailyStreakMaxBonusPct: 50 });

  test('les pourcentages deviennent des majorations', () => {
    expect(scale).toEqual({ earlyStep: 0.2, earlyDays: 2, lateStep: 0.05, maxBonus: 0.5 });
  });

  test('suit le palier, la durée et le plafond du serveur', () => {
    expect(dailyStreakBonus(3, scale)).toBe(0.4);
    expect(dailyStreakBonus(4, scale)).toBe(0.45);
    expect(dailyStreakBonus(30, scale)).toBe(0.5);
    expect(applyDailyStreak(100, 3, scale)).toBe(140);
  });

  test('un plafond à zéro retire la majoration', () => {
    const off = dailyStreakScaleOf({ dailyStreakEarlyStepPct: 10, dailyStreakEarlyDays: 5, dailyStreakLateStepPct: 1, dailyStreakMaxBonusPct: 0 });
    expect(applyDailyStreak(100, 10, off)).toBe(100);
  });
});
