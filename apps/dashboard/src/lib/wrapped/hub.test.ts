import { describe, expect, test } from 'bun:test';
import { countdown, estimateMinutes, stateOf } from './hub';

describe('countdown', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  test('jours, heures et minutes', () => {
    expect(countdown(now, '2026-12-25T00:00:00Z')).toEqual({ days: 18, hours: 12, minutes: 0 });
    expect(countdown(now, now + 90_000)).toEqual({ days: 0, hours: 0, minutes: 1 });
  });
  test('date passée ou invalide', () => {
    expect(countdown(now, '2026-12-01T00:00:00Z')).toBeNull();
    expect(countdown(now, 'oups')).toBeNull();
    expect(countdown(now, null)).toBeNull();
  });
});

test('estimateMinutes arrondit et garde un plancher d’une minute', () => {
  expect(estimateMinutes([{ dur: 7000 }, { dur: 7000 }])).toBe(1);
  expect(estimateMinutes(Array.from({ length: 15 }, () => ({ dur: 7000 })))).toBe(2);
  expect(estimateMinutes([{ locked: true, dur: 0 }])).toBe(1);
});

describe('stateOf', () => {
  test('verrouillé : tout sauf la bande-annonce', () => {
    expect(stateOf('member', 'locked', 'full')).toBe('locked');
    expect(stateOf('global', 'locked', 'full')).toBe('locked');
    expect(stateOf('trailer', 'locked', 'full')).toBe('open');
  });
  test('petit serveur et serveur sans Wrapped', () => {
    expect(stateOf('server', 'open', 'small')).toBe('insufficient');
    expect(stateOf('staff', 'open', 'small')).toBe('open');
    expect(stateOf('member', 'unavailable', 'none')).toBe('unavailable');
    expect(stateOf('global', 'unavailable', 'none')).toBe('open');
  });
});
