import { describe, expect, test } from 'bun:test';
import { buildKeyDates } from '../../services/moderation/memberKeyDates.js';

const TZ = 'Europe/Paris';
// 17 décembre 2026, 12 h à Paris.
const NOW = new Date('2026-12-17T11:00:00Z');

describe('buildKeyDates', () => {
  test('rien à signaler sans date connue', () => {
    expect(buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: null, birthday: null, sanctionEnd: null })).toEqual([]);
  });

  test('prochain anniversaire d’arrivée, avec le nombre d’années atteint', () => {
    const dates = buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: new Date('2024-12-20T10:00:00Z'), birthday: null, sanctionEnd: null });
    expect(dates).toEqual([{ kind: 'join_anniversary', on: '2026-12-20', inDays: 3, years: 2 }]);
  });

  test('anniversaire d’arrivée déjà passé cette année : celui de l’an prochain', () => {
    const dates = buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: new Date('2025-03-01T10:00:00Z'), birthday: null, sanctionEnd: null });
    expect(dates).toEqual([{ kind: 'join_anniversary', on: '2027-03-01', inDays: 74, years: 2 }]);
  });

  test('arrivé aujourd’hui : pas encore d’anniversaire', () => {
    const dates = buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: new Date('2026-12-17T08:00:00Z'), birthday: null, sanctionEnd: null });
    expect(dates).toEqual([{ kind: 'join_anniversary', on: '2027-12-17', inDays: 365, years: 1 }]);
  });

  test('la date d’arrivée se lit dans le fuseau donné', () => {
    // Le 19 à 23 h 30 en UTC, mais déjà le 20 à 0 h 30 à Paris.
    const dates = buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: new Date('2024-12-19T23:30:00Z'), birthday: null, sanctionEnd: null });
    expect(dates[0]?.on).toBe('2026-12-20');
  });

  test('anniversaire du membre, aujourd’hui compris', () => {
    expect(buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: null, birthday: { day: 17, month: 12 }, sanctionEnd: null }))
      .toEqual([{ kind: 'birthday', on: '2026-12-17', inDays: 0 }]);
    expect(buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: null, birthday: { day: 2, month: 1 }, sanctionEnd: null }))
      .toEqual([{ kind: 'birthday', on: '2027-01-02', inDays: 16 }]);
  });

  test('un 29 février se fête le 1er mars une année non bissextile', () => {
    expect(buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: null, birthday: { day: 29, month: 2 }, sanctionEnd: null }))
      .toEqual([{ kind: 'birthday', on: '2027-03-01', inDays: 74 }]);
  });

  test('fin d’une sanction temporaire, avec l’instant exact', () => {
    const at = new Date('2026-12-18T21:00:00Z');
    expect(buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: null, birthday: null, sanctionEnd: { type: 'TIMEOUT', at } }))
      .toEqual([{ kind: 'sanction_end', on: '2026-12-18', inDays: 1, sanctionType: 'TIMEOUT', at: at.toISOString() }]);
  });

  test('une sanction déjà échue est ignorée', () => {
    const at = new Date('2026-12-17T10:00:00Z');
    expect(buildKeyDates({ now: NOW, timeZone: TZ, joinedAt: null, birthday: null, sanctionEnd: { type: 'TEMP_BAN', at } })).toEqual([]);
  });

  test('les dates sont rangées de la plus proche à la plus lointaine', () => {
    const dates = buildKeyDates({
      now: NOW,
      timeZone: TZ,
      joinedAt: new Date('2025-03-01T10:00:00Z'),
      birthday: { day: 2, month: 1 },
      sanctionEnd: { type: 'JAIL', at: new Date('2026-12-20T10:00:00Z') },
    });
    expect(dates.map((date) => date.kind)).toEqual(['sanction_end', 'birthday', 'join_anniversary']);
  });
});
