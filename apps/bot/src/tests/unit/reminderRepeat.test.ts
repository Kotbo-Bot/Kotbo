import { describe, expect, test } from 'bun:test';
import { nextOccurrence, parseReminderRepeat } from '../../services/staff/reminderRepeat.js';

const PARIS = 'Europe/Paris';
const next = (anchor: string, repeat: 'daily' | 'weekly' | 'monthly', after: string) =>
  nextOccurrence(new Date(anchor), repeat, PARIS, new Date(after)).toISOString();

describe('nextOccurrence', () => {
  test('garde la même heure locale au passage à l’heure d’été', () => {
    // 9 h à Paris : 8 h UTC en hiver, 7 h UTC en été (changement le 28 mars 2027).
    expect(next('2027-03-27T08:00:00Z', 'daily', '2027-03-27T08:00:00Z')).toBe('2027-03-28T07:00:00.000Z');
    expect(next('2027-03-22T08:00:00Z', 'weekly', '2027-03-22T08:00:00Z')).toBe('2027-03-29T07:00:00.000Z');
  });

  test('un rappel mensuel du 31 passe par le 28 février sans y rester', () => {
    expect(next('2027-01-31T08:00:00Z', 'monthly', '2027-01-31T08:00:00Z')).toBe('2027-02-28T08:00:00.000Z');
    expect(next('2027-01-31T08:00:00Z', 'monthly', '2027-02-28T08:00:00Z')).toBe('2027-03-31T07:00:00.000Z');
  });

  test('saute les échéances manquées pendant un arrêt du bot', () => {
    expect(next('2026-12-01T08:00:00Z', 'daily', '2026-12-10T09:00:00Z')).toBe('2026-12-11T08:00:00.000Z');
    expect(next('2020-01-06T08:00:00Z', 'weekly', '2026-12-08T09:00:00Z')).toBe('2026-12-14T08:00:00.000Z');
  });
});

describe('parseReminderRepeat', () => {
  test('ne laisse passer que les répétitions connues', () => {
    expect(parseReminderRepeat('weekly')).toBe('weekly');
    expect(parseReminderRepeat('hourly')).toBeNull();
    expect(parseReminderRepeat(null)).toBeNull();
  });
});
