import { describe, expect, test } from 'bun:test';
import { buildMemberSearchWhere } from '@kotbo/database';
import { hasMemberSearchFilters, parseMemberSearchFilters } from '../../services/core/memberSearchFilters.js';

const NOW = new Date('2026-12-17T12:00:00Z');
const DAY = 86_400_000;
const ROLE_ID = '123456789012345678';

describe('parseMemberSearchFilters', () => {
  test('sans paramètre, aucun filtre', () => {
    const filters = parseMemberSearchFilters({}, NOW);
    expect(filters).toEqual({});
    expect(hasMemberSearchFilters(filters)).toBe(false);
  });

  test('un rôle précis', () => {
    expect(parseMemberSearchFilters({ role: ROLE_ID }, NOW).role).toEqual({ kind: 'has', roleId: ROLE_ID });
  });

  test('aucun rôle', () => {
    expect(parseMemberSearchFilters({ role: 'none' }, NOW).role).toEqual({ kind: 'none' });
  });

  test('un rôle mal formé est ignoré', () => {
    expect(parseMemberSearchFilters({ role: 'abc' }, NOW).role).toBeUndefined();
    expect(parseMemberSearchFilters({ role: '' }, NOW).role).toBeUndefined();
  });

  test('arrivés depuis moins de N jours', () => {
    expect(parseMemberSearchFilters({ joinedWithinDays: '7' }, NOW).joinedAfter).toEqual(new Date(NOW.getTime() - 7 * DAY));
  });

  test('inactifs depuis N jours', () => {
    expect(parseMemberSearchFilters({ inactiveDays: '30' }, NOW).lastSeenBefore).toEqual(new Date(NOW.getTime() - 30 * DAY));
  });

  test('une durée hors bornes ou non entière est ignorée', () => {
    for (const value of ['0', '-3', '4000', 'abc', '2.5', '']) {
      const filters = parseMemberSearchFilters({ joinedWithinDays: value, inactiveDays: value }, NOW);
      expect(filters.joinedAfter).toBeUndefined();
      expect(filters.lastSeenBefore).toBeUndefined();
    }
  });

  test('un filtre suffit à le signaler', () => {
    expect(hasMemberSearchFilters(parseMemberSearchFilters({ inactiveDays: '90' }, NOW))).toBe(true);
    expect(hasMemberSearchFilters(parseMemberSearchFilters({ role: 'none' }, NOW))).toBe(true);
  });
});

describe('buildMemberSearchWhere', () => {
  const base = { guildId: 'g1', page: 1, limit: 24, sortBy: 'lastSeenAt', sortOrder: 'desc' } as const;

  test('le rôle se lit dans l’instantané des rôles', () => {
    expect(buildMemberSearchWhere({ ...base, role: { kind: 'has', roleId: ROLE_ID } }).rolesSnapshot).toEqual({ has: ROLE_ID });
    expect(buildMemberSearchWhere({ ...base, role: { kind: 'none' } }).rolesSnapshot).toEqual({ isEmpty: true });
  });

  test('arrivée et dernière activité bornées', () => {
    const joinedAfter = new Date(NOW.getTime() - 7 * DAY);
    const lastSeenBefore = new Date(NOW.getTime() - 30 * DAY);
    const where = buildMemberSearchWhere({ ...base, joinedAfter, lastSeenBefore });
    expect(where.guildJoinedAt).toEqual({ gte: joinedAfter });
    expect(where.lastSeenAt).toEqual({ lt: lastSeenBefore });
  });

  test('les filtres existants sont gardés', () => {
    const where = buildMemberSearchWhere({ ...base, serverStatus: 'on_server', botFilter: 'exclude' });
    expect(where).toEqual({ guildId: 'g1', guildLeftAt: null, isBot: false });
  });
});
