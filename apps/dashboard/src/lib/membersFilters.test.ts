import { describe, expect, test } from 'bun:test';
import { DEFAULT_MEMBERS_FILTERS, membersFiltersFromQuery, membersFiltersToQuery, relaxedMembersSearches } from './membersFilters';

const ROLE_ID = '123456789012345678';

describe('filtres de la liste des membres dans l\'adresse', () => {
  test('une adresse sans paramètre donne les réglages par défaut', () => {
    expect(membersFiltersFromQuery(new URLSearchParams())).toEqual(DEFAULT_MEMBERS_FILTERS);
  });

  test('les réglages par défaut ne laissent rien dans l\'adresse', () => {
    expect(membersFiltersToQuery(new URLSearchParams(), DEFAULT_MEMBERS_FILTERS).toString()).toBe('');
  });

  test('un aller-retour garde chaque filtre', () => {
    const filters = {
      q: 'bob',
      sortBy: 'messageCount',
      sortOrder: 'asc',
      botFilter: 'all',
      serverStatus: 'left',
      role: ROLE_ID,
      joinedWithinDays: '30',
      inactiveDays: '90',
      limit: 48,
      page: 3,
    } as const;
    const query = membersFiltersToQuery(new URLSearchParams(), filters);
    expect(query.toString()).toBe(`q=bob&sort=messageCount&order=asc&type=all&status=left&role=${ROLE_ID}&joined=30&inactive=90&limit=48&page=3`);
    expect(membersFiltersFromQuery(query)).toEqual(filters);
  });

  test('« aucun rôle » se garde aussi', () => {
    expect(membersFiltersFromQuery(new URLSearchParams('role=none')).role).toBe('none');
  });

  test('une valeur inconnue revient au réglage par défaut', () => {
    const filters = membersFiltersFromQuery(new URLSearchParams('sort=x&order=up&type=robots&status=ici&role=abc&joined=5&inactive=-1&limit=1000&page=0'));
    expect(filters).toEqual(DEFAULT_MEMBERS_FILTERS);
  });

  test('liste vide : chaque filtre actif est levé seul, puis tous ensemble', () => {
    const searches = relaxedMembersSearches({ ...DEFAULT_MEMBERS_FILTERS, q: 'bob', role: ROLE_ID, page: 3 });
    expect(searches.map((s) => s.key)).toEqual(['botFilter', 'serverStatus', 'role', 'all']);
    expect(searches[2].filters).toEqual({ ...DEFAULT_MEMBERS_FILTERS, q: 'bob' });
    expect(searches[3].filters).toEqual({ ...DEFAULT_MEMBERS_FILTERS, q: 'bob', botFilter: 'all', serverStatus: 'all' });
  });

  test('rien à proposer sans recherche ni filtre choisi', () => {
    expect(relaxedMembersSearches(DEFAULT_MEMBERS_FILTERS)).toEqual([]);
  });

  test('les autres paramètres de l\'adresse sont gardés', () => {
    const query = membersFiltersToQuery(new URLSearchParams('tab=x&q=ancien'), { ...DEFAULT_MEMBERS_FILTERS, q: '' });
    expect(query.toString()).toBe('tab=x');
  });
});
