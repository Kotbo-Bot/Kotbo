/**
 * Grille du calendrier en image : semaines complètes du mois, premier jour de
 * la semaine selon la langue, et membres placés au jour où ils sont fêtés.
 */
import { describe, expect, test } from 'bun:test';
import { celebratedByDay, monthGrid, weekStartFor } from '../../services/features/birthdayCalendarGrid';

describe('weekStartFor', () => {
  test('commence le lundi en français, le dimanche en anglais', () => {
    expect(weekStartFor('fr')).toBe(1);
    expect(weekStartFor('en')).toBe(0);
  });
});

describe('monthGrid', () => {
  test('découpe novembre 2026 en semaines complètes commençant le lundi', () => {
    const weeks = monthGrid(2026, 11, 1);
    // Le 1er novembre 2026 est un dimanche : la première semaine part du lundi 26 octobre.
    expect(weeks[0][0]).toEqual({ year: 2026, month: 10, day: 26, inMonth: false });
    expect(weeks[0][6]).toEqual({ year: 2026, month: 11, day: 1, inMonth: true });
    expect(weeks.at(-1)!.at(-1)).toEqual({ year: 2026, month: 12, day: 6, inMonth: false });
    expect(weeks).toHaveLength(6);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
  });

  test('commence le dimanche quand la langue le veut', () => {
    const weeks = monthGrid(2026, 11, 0);
    expect(weeks[0][0]).toEqual({ year: 2026, month: 11, day: 1, inMonth: true });
    expect(weeks).toHaveLength(5);
  });

  test('passe d\'une année à l\'autre', () => {
    const weeks = monthGrid(2027, 1, 1);
    expect(weeks[0][0]).toEqual({ year: 2026, month: 12, day: 28, inMonth: false });
  });
});

describe('celebratedByDay', () => {
  test('range les membres au jour de leur anniversaire', () => {
    const byDay = celebratedByDay([
      { userId: 'a', day: 3, month: 11 },
      { userId: 'b', day: 3, month: 11 },
      { userId: 'c', day: 20, month: 11 },
      { userId: 'd', day: 5, month: 12 },
    ], 2026, 11);
    expect(byDay.get(3)).toEqual(['a', 'b']);
    expect(byDay.get(20)).toEqual(['c']);
    expect(byDay.has(5)).toBe(false);
  });

  test('fête le 29 février au 1er mars les années non bissextiles', () => {
    const entries = [{ userId: 'leap', day: 29, month: 2 }];
    expect(celebratedByDay(entries, 2027, 3).get(1)).toEqual(['leap']);
    expect(celebratedByDay(entries, 2028, 2).get(29)).toEqual(['leap']);
    expect(celebratedByDay(entries, 2028, 3).has(1)).toBe(false);
  });
});
