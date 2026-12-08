import { describe, test, expect } from 'bun:test';
import { salesByHourOfDay, salesOverTime } from './lotterySalesView';

/**
 * Les ventes arrivent par heure pleine en UTC ; la page les montre dans le fuseau du
 * lecteur, par jour ou par heure, sans trou entre la première et la dernière vente.
 */
const slot = (hour: string, tickets: number) => ({ hour, tickets, purchases: 1 });

describe('ventes d\'une loterie dans le temps', () => {
  test('sans vente, aucun point', () => {
    expect(salesOverTime([], 'UTC')).toEqual({ by: 'hour', points: [] });
  });

  test('sur deux jours au plus, par heure, avec les heures creuses à zéro', () => {
    const view = salesOverTime([slot('2026-12-01T10:00:00.000Z', 3), slot('2026-12-01T13:00:00.000Z', 1)], 'UTC');
    expect(view).toEqual({
      by: 'hour',
      points: [
        { at: '2026-12-01T10:00:00.000Z', tickets: 3 },
        { at: '2026-12-01T11:00:00.000Z', tickets: 0 },
        { at: '2026-12-01T12:00:00.000Z', tickets: 0 },
        { at: '2026-12-01T13:00:00.000Z', tickets: 1 },
      ],
    });
  });

  test('au-delà, par jour du lecteur, avec les jours creux à zéro', () => {
    const view = salesOverTime(
      [slot('2026-12-01T10:00:00.000Z', 3), slot('2026-12-01T23:00:00.000Z', 2), slot('2026-12-04T08:00:00.000Z', 1)],
      'Europe/Paris',
    );
    expect(view).toEqual({
      by: 'day',
      points: [
        { at: '2026-12-01', tickets: 3 },
        // 23 h UTC, c'est déjà le 2 à Paris (UTC+1 en hiver).
        { at: '2026-12-02', tickets: 2 },
        { at: '2026-12-03', tickets: 0 },
        { at: '2026-12-04', tickets: 1 },
      ],
    });
  });
});

describe('ventes par heure de la journée', () => {
  test('vingt-quatre heures, dans le fuseau du lecteur', () => {
    const hours = salesByHourOfDay(
      [slot('2026-12-01T10:00:00.000Z', 3), slot('2026-12-02T10:00:00.000Z', 2), slot('2026-12-02T23:00:00.000Z', 1)],
      'Europe/Paris',
    );
    expect(hours).toHaveLength(24);
    expect(hours[11]).toBe(5);
    expect(hours[0]).toBe(1);
    expect(hours.reduce((sum, value) => sum + value, 0)).toBe(6);
  });
});
