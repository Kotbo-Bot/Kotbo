import { expect, test } from 'bun:test';
import { toDateTimeLocal } from './formatters';

test('toDateTimeLocal rend une heure que le champ relit au même instant', () => {
  const iso = '2026-07-15T12:34:00.000Z';
  expect(new Date(toDateTimeLocal(iso)).toISOString()).toBe(iso);
});
