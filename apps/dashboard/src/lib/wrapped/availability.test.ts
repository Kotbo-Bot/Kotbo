import { describe, expect, test } from 'bun:test';
import { availabilityOf } from './availability';

describe('availabilityOf', () => {
  test('le verrou prime sur tout le reste', () => {
    expect(availabilityOf({ available: true, open: false, route: 'full' })).toBe('locked');
  });
  test('ouvert avec un parcours complet ou petit serveur', () => {
    expect(availabilityOf({ available: true, open: true, route: 'full' })).toBe('open');
    expect(availabilityOf({ available: true, open: true, route: 'small' })).toBe('open');
  });
  test('ouvert mais sans Wrapped pour ce serveur', () => {
    expect(availabilityOf({ available: false, open: true, route: 'none' })).toBe('unavailable');
    expect(availabilityOf({ available: true, open: true, route: 'none' })).toBe('unavailable');
  });
});
