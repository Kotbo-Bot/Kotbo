import { describe, expect, test } from 'bun:test';
import type { WrappedMemberSnapshot, WrappedServerSnapshot } from '@kotbo/contracts';
import {
  freezeAfter, isFrozenAt, publicFrom, publicationState, redactMemberForPublic, redactServerForPublic, upperDateKey,
} from '../../services/wrapped/wrappedPolicy';

describe('verrou de publication', () => {
  const before = new Date('2026-12-24T22:59:59Z'); // 23 h 59 à Paris, la veille
  const after = new Date('2026-12-24T23:00:00Z'); // 25/12 00:00 à Paris

  test('défaut : 25/12/2026 00:00 Europe/Paris', () => {
    expect(publicFrom({}).toISOString()).toBe('2026-12-24T23:00:00.000Z');
  });

  test('avant la date, seuls les admins Kotbo lisent', () => {
    expect(publicationState({ now: before, isBotAdmin: false, env: {} }).open).toBe(false);
    expect(publicationState({ now: before, isBotAdmin: true, env: {} }).open).toBe(true);
    expect(publicationState({ now: after, isBotAdmin: false, env: {} }).open).toBe(true);
  });

  test('variable WRAPPED_PUBLIC_FROM, et repli sur le défaut si elle est invalide', () => {
    const env = { WRAPPED_PUBLIC_FROM: '2026-12-01T00:00:00+01:00' };
    expect(publicationState({ now: new Date('2026-12-05T00:00:00Z'), isBotAdmin: false, env }).open).toBe(true);
    expect(publicFrom({ WRAPPED_PUBLIC_FROM: 'nimporte quoi' }).toISOString()).toBe('2026-12-24T23:00:00.000Z');
  });

  test('override serveur : ouvre un serveur de test avant la date, ou le ferme après', () => {
    expect(publicationState({ now: before, isBotAdmin: false, lockOverride: true, env: {} })).toMatchObject({ open: true, overridden: true });
    expect(publicationState({ now: after, isBotAdmin: false, lockOverride: false, env: {} }).open).toBe(false);
    expect(publicationState({ now: after, isBotAdmin: true, lockOverride: false, env: {} }).open).toBe(true);
  });
});

describe('gel', () => {
  test('figé à partir de la fin du 31/12/2026 à Paris, surchargeable', () => {
    expect(freezeAfter({}).toISOString()).toBe('2026-12-31T23:00:00.000Z');
    expect(isFrozenAt(new Date('2026-12-31T22:59:59Z'), {})).toBe(false);
    expect(isFrozenAt(new Date('2026-12-31T23:00:00Z'), {})).toBe(true);
    expect(isFrozenAt(new Date('2026-12-07T00:00:00Z'), { WRAPPED_FREEZE_AFTER: '2026-12-06T00:00:00Z' })).toBe(true);
  });

  test('un calcul tardif ne lit jamais l’année suivante', () => {
    expect(upperDateKey(new Date('2027-02-10T10:00:00Z'))).toBe('2026-12-31');
    expect(upperDateKey(new Date('2026-06-15T10:00:00Z'))).toBe('2026-06-15');
  });
});

describe('lectures publiques', () => {
  const slide = (id: string) => ({ id, priority: 1, data: {} }) as never;

  test('le Wrapped membre partagé ne nomme pas les complices et cache la partie staff', () => {
    const snapshot = { slides: ['intro', 'accomplices', 'staff', 'end'].map(slide) } as unknown as WrappedMemberSnapshot;
    expect(redactMemberForPublic(snapshot).slides.map((s) => s.id)).toEqual(['intro', 'end']);
  });

  test('le Wrapped serveur public n’expose pas le podium nominatif', () => {
    const snapshot = { slides: ['intro', 'podium', 'end'].map(slide) } as unknown as WrappedServerSnapshot;
    expect(redactServerForPublic(snapshot).slides.map((s) => s.id)).toEqual(['intro', 'end']);
  });
});
