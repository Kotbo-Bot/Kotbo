import { describe, expect, test } from 'bun:test';
import { addMonths } from '../../utils/calendar.js';

const plus = (date: string, months: number) => addMonths(new Date(date), months).toISOString().slice(0, 10);

describe('addMonths', () => {
  test("s'arrête au dernier jour d'un mois plus court", () => {
    expect(plus('2027-01-31T12:00:00Z', 1)).toBe('2027-02-28');
    expect(plus('2027-01-31T12:00:00Z', 3)).toBe('2027-04-30');
    expect(plus('2027-11-30T12:00:00Z', 3)).toBe('2028-02-29');
  });

  test('garde le jour sinon, et passe les années', () => {
    expect(plus('2027-12-15T12:00:00Z', 2)).toBe('2028-02-15');
  });
});
