import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { addDays, isSameDay, mondayOf, monthCells, yearsPage } from './picker';

const zone = process.env.TZ;
beforeAll(() => { process.env.TZ = 'Europe/Paris'; });
afterAll(() => { process.env.TZ = zone; });

const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');

describe('picker', () => {
  test('un mois qui commence un dimanche remonte au lundi précédent', () => {
    const cells = monthCells(2026, 1);
    expect(cells).toHaveLength(42);
    expect(ymd(cells[0])).toBe('2026-1-26');
    expect(ymd(cells[6])).toBe('2026-2-1');
  });

  test('passage d’année', () => {
    expect(ymd(mondayOf(new Date(2027, 0, 1)))).toBe('2026-12-28');
    expect(ymd(monthCells(2026, 11)[41])).toBe('2027-1-10');
  });

  test('changement d’heure : chaque case reste un jour distinct à minuit', () => {
    for (const month of [2, 9]) {
      const cells = monthCells(2026, month);
      expect(new Set(cells.map(ymd)).size).toBe(42);
      expect(cells.every((d) => d.getHours() === 0)).toBe(true);
    }
    expect(addDays(new Date(2026, 2, 28, 12), 1).getHours()).toBe(12);
    expect(ymd(mondayOf(new Date(2026, 2, 29, 23)))).toBe('2026-3-23');
  });

  test('isSameDay ignore l’heure', () => {
    expect(isSameDay(new Date(2026, 0, 1, 1), new Date(2026, 0, 1, 23))).toBe(true);
    expect(isSameDay(new Date(2026, 0, 1), new Date(2025, 0, 1))).toBe(false);
  });

  test('page de douze années', () => {
    expect(yearsPage(2026)[0]).toBe(2016);
    expect(yearsPage(2028)[0]).toBe(2028);
    expect(yearsPage(2026)).toHaveLength(12);
  });
});
