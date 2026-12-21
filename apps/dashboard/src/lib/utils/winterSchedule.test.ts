import { describe, expect, test } from 'bun:test';
import { fireworkBurst, giftDrops, isChristmas, isNewYearsEve, nextSleighPass, sleighIntervalMs } from './winterSchedule';

/** Générateur qui rend les valeurs données, dans l'ordre. */
const sequence = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};

describe('calendrier d’hiver', () => {
  test('Noël couvre le 24 et le 25 décembre, heure locale', () => {
    expect(isChristmas(new Date(2026, 11, 23, 23, 59))).toBe(false);
    expect(isChristmas(new Date(2026, 11, 24, 0, 0))).toBe(true);
    expect(isChristmas(new Date(2026, 11, 25, 23, 59))).toBe(true);
    expect(isChristmas(new Date(2026, 11, 26, 0, 0))).toBe(false);
  });

  test('le réveillon va du 31 décembre 18 h au 1er janvier 2 h', () => {
    expect(isNewYearsEve(new Date(2026, 11, 31, 17, 59))).toBe(false);
    expect(isNewYearsEve(new Date(2026, 11, 31, 18, 0))).toBe(true);
    expect(isNewYearsEve(new Date(2027, 0, 1, 1, 59))).toBe(true);
    expect(isNewYearsEve(new Date(2027, 0, 1, 2, 0))).toBe(false);
  });

  test('le traîneau passe toutes les minutes à Noël, toutes les 3 minutes sinon', () => {
    expect(sleighIntervalMs(new Date(2026, 11, 24, 12))).toBe(60_000);
    expect(sleighIntervalMs(new Date(2026, 11, 21, 12))).toBe(180_000);
  });
});

describe('passage du traîneau', () => {
  test('la hauteur va de 6 à 21 vh', () => {
    expect(nextSleighPass(sequence(0, 0.9)).topVh).toBe(6);
    expect(nextSleighPass(sequence(0.999, 0.9)).topVh).toBe(21);
  });

  test('un passage sur quatre se fait de droite à gauche', () => {
    expect(nextSleighPass(sequence(0.5, 0.2)).reverse).toBe(true);
    expect(nextSleighPass(sequence(0.5, 0.25)).reverse).toBe(false);
  });

  test('les cadeaux tombent au moment où le traîneau survole leur colonne', () => {
    expect(giftDrops(false)).toEqual([
      { leftPct: 25, at: 0.25 },
      { leftPct: 50, at: 0.5 },
      { leftPct: 75, at: 0.75 },
    ]);
    expect(giftDrops(true)).toEqual([
      { leftPct: 25, at: 0.75 },
      { leftPct: 50, at: 0.5 },
      { leftPct: 75, at: 0.25 },
    ]);
  });
});

describe('feux d’artifice', () => {
  test('chaque gerbe éclate dans le haut de l’écran, dans une des couleurs', () => {
    expect(fireworkBurst(sequence(0, 0, 0), 3)).toEqual({ leftPct: 10, topPct: 5, color: 0 });
    expect(fireworkBurst(sequence(0.999, 0.999, 0.999), 3)).toEqual({ leftPct: 89, topPct: 34, color: 2 });
  });
});
