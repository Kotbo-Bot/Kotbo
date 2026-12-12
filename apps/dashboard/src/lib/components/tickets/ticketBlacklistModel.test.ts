import { describe, expect, test } from 'bun:test';
import {
  durationDays,
  entryTiming,
  expiresSoon,
  filterCounts,
  matchesQuery,
  type TicketBlacklistEntry,
} from './ticketBlacklistModel';

const NOW = new Date('2026-12-09T12:00:00Z').getTime();
const entry = (over: Partial<TicketBlacklistEntry>): TicketBlacklistEntry => ({
  id: '1', userId: '123456789012345678', username: 'Camille', avatarUrl: null, reason: 'Spam',
  addedByTag: 'klaynight', expiresAt: null, allowReopen: false, createdAt: '2026-12-01T12:00:00Z', ...over,
});

describe('ticketBlacklistModel', () => {
  test('définitive : pas de durée', () => {
    expect(entryTiming(entry({}), NOW).permanent).toBe(true);
  });

  test('temporaire : jours restants et progression', () => {
    const t = entryTiming(entry({ expiresAt: '2026-12-11T12:00:00Z' }), NOW);
    expect(t).toMatchObject({ permanent: false, days: 2 });
    expect(t.progress).toBeCloseTo(0.8, 1);
  });

  test('expire bientôt : seulement les temporaires de moins de 7 jours', () => {
    expect(expiresSoon(entry({ expiresAt: '2026-12-12T12:00:00Z' }), NOW)).toBe(true);
    expect(expiresSoon(entry({ expiresAt: '2027-01-12T12:00:00Z' }), NOW)).toBe(false);
    expect(expiresSoon(entry({ expiresAt: null }), NOW)).toBe(false);
  });

  test('recherche sur pseudo, identifiant, raison et auteur', () => {
    const e = entry({});
    expect(matchesQuery(e, '@cam')).toBe(true);
    expect(matchesQuery(e, '1234567890')).toBe(true);
    expect(matchesQuery(e, 'spam')).toBe(true);
    expect(matchesQuery(e, 'klay')).toBe(true);
    expect(matchesQuery(e, 'zzz')).toBe(false);
  });

  test('compteurs par filtre', () => {
    const list = [entry({}), entry({ id: '2', expiresAt: '2026-12-20T00:00:00Z', allowReopen: true })];
    expect(filterCounts(list, '')).toEqual({ all: 2, permanent: 1, temporary: 1, reopen: 1 });
  });

  test('durée choisie', () => {
    expect(durationDays('week', '')).toBe(7);
    expect(durationDays('forever', '')).toBeNull();
    expect(durationDays('custom', '14')).toBe(14);
    expect(durationDays('custom', 'abc')).toBeUndefined();
    expect(durationDays('custom', '0')).toBeUndefined();
  });
});
