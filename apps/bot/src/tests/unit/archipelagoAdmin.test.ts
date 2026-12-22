import { describe, expect, test } from 'bun:test';
import { ARCHIPELAGO_GRANT_MAX, estimateSeaDaysLeft, parseDoubloonGrant } from '@kotbo/shared';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 22, 12);

describe('durée restante d une mer', () => {
  test('prolonge le rythme tenu depuis l ouverture', () => {
    expect(estimateSeaDaysLeft(NOW - 8 * DAY, 50, NOW)).toBe(8);
    expect(estimateSeaDaysLeft(NOW - 10 * DAY, 75, NOW)).toBe(4);
  });

  test('ne dit rien trop tôt, ni une fois la mer explorée', () => {
    expect(estimateSeaDaysLeft(NOW - DAY / 2, 20, NOW)).toBeNull();
    expect(estimateSeaDaysLeft(NOW - 5 * DAY, 3, NOW)).toBeNull();
    expect(estimateSeaDaysLeft(NOW - 5 * DAY, 100, NOW)).toBeNull();
  });
});

describe('don ou retrait de doublons', () => {
  test('accepte un entier non nul, dans les deux sens', () => {
    expect(parseDoubloonGrant({ amount: 150 })).toBe(150);
    expect(parseDoubloonGrant({ amount: -ARCHIPELAGO_GRANT_MAX })).toBe(-ARCHIPELAGO_GRANT_MAX);
  });

  test('refuse le reste', () => {
    for (const body of [null, {}, { amount: 0 }, { amount: 1.5 }, { amount: '10' }, { amount: Number.NaN }, { amount: ARCHIPELAGO_GRANT_MAX + 1 }]) {
      expect(parseDoubloonGrant(body)).toBeNull();
    }
  });
});
