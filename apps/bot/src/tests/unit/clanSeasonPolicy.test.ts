import { describe, expect, test } from 'bun:test';
import { clanSeasonResults } from '../../services/community/clanSeasonPolicy.js';
import { CLAN_WIDE_USER_ID } from '../../services/community/clanPointsFeedPolicy.js';

const clans = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const row = (clanId: string, userId: string, xp: number) => ({ clanId, userId, xp });

describe('résultats d\'une saison de clans', () => {
  test('le total le plus haut gagne, points donnés au clan entier compris', () => {
    const results = clanSeasonResults(clans, [row('a', '1', 100), row('b', '2', 60), row('b', CLAN_WIDE_USER_ID, 50)]);
    expect(results.winners.map((clan) => clan.id)).toEqual(['b']);
    expect(results.bestTotal).toBe(110);
    expect([...results.totals]).toEqual([['a', 100], ['b', 110], ['c', 0]]);
  });

  test('des clans à égalité gagnent ensemble', () => {
    const results = clanSeasonResults(clans, [row('a', '1', 100), row('b', '2', 60), row('b', '3', 40)]);
    expect(results.winners.map((clan) => clan.id)).toEqual(['a', 'b']);
  });

  test('chaque clan a son chef, tous les ex æquo compris, jamais le clan entier', () => {
    const { leaders } = clanSeasonResults(clans, [
      row('a', '1', 100), row('a', '2', 100), row('a', '3', 20),
      row('b', CLAN_WIDE_USER_ID, 500), row('b', '4', 10),
    ]);
    expect(leaders.get('a')).toEqual({ userIds: ['1', '2'], xp: 100 });
    expect(leaders.get('b')).toEqual({ userIds: ['4'], xp: 10 });
    expect(leaders.has('c')).toBe(false);
  });

  test('un clan ramené à zéro par le staff ne sacre personne', () => {
    const results = clanSeasonResults(clans, [row('a', '1', 100), row('a', CLAN_WIDE_USER_ID, -100)]);
    expect(results.winners).toEqual([]);
    expect(results.leaders.size).toBe(0);
  });
});
