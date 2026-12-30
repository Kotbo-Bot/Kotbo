import { describe, expect, test } from 'bun:test';
import { dailySeries, monthCells, sanctionKind, shiftDay } from './overview';

const at = (day: number) => ({ type: 'WARN', createdAt: new Date(2026, 11, day, 12).toISOString() });

describe('overview', () => {
  test('range les bans temporaires avec les bans et ignore le reste', () => {
    expect(sanctionKind('TEMP_BAN')).toBe('ban');
    expect(sanctionKind('JAIL')).toBeNull();
  });

  test('change de mois en décalant un jour', () => {
    expect(shiftDay('2026-12-01', -1)).toBe('2026-11-30');
  });

  test('compte par jour et compare les deux moitiés', () => {
    const { values, trend } = dailySeries([at(31), at(31), at(29)], 4, new Date(2026, 11, 31, 14));
    expect(values).toEqual([0, 1, 0, 2]);
    expect(trend).toBe(1);
  });

  test('commence la grille un lundi', () => {
    // Le 1er décembre 2026 est un mardi.
    const cells = monthCells([at(2)], new Date(2026, 11, 15));
    expect(cells[0]).toBeNull();
    expect(cells[1]?.day).toBe(1);
    expect(cells[2]?.count).toBe(1);
    expect(cells).toHaveLength(32);
  });
});
