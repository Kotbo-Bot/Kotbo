import { describe, expect, test } from 'bun:test';
import { clanSeasonResults, withRefunds } from '../../services/community/clanSeasonPolicy.js';
import { CLAN_WIDE_USER_ID } from '../../services/community/clanPointsFeedPolicy.js';

const clans = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const row = (clanId: string, userId: string, xp: number) => ({ clanId, userId, xp });

describe('résultats d\'une saison de clans', () => {
  test('le total le plus haut gagne, points donnés au clan entier compris', () => {
    const results = clanSeasonResults(clans, [row('a', '1', 100), row('b', '2', 60), row('b', CLAN_WIDE_USER_ID, 50)]);
    expect(results.winners.map((clan) => clan.id)).toEqual(['b']);
    expect(results.bestTotal).toBe(110);
    expect(results.ranking.map(({ clan, total }) => [clan.id, total])).toEqual([['b', 110], ['a', 100], ['c', 0]]);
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

  test('un membre parti laisse sa place de chef au suivant, sans retirer ses points au clan', () => {
    const results = clanSeasonResults(clans, [row('a', '1', 100), row('a', '2', 40), row('b', '3', 120)], (_clanId, userId) => userId === '2');
    expect(results.leaders.get('a')).toEqual({ userIds: ['2'], xp: 40 });
    expect(results.leaders.has('b')).toBe(false);
    expect(results.bestTotal).toBe(140);
  });

  test('un clan ramené à zéro par le staff ne sacre personne', () => {
    const results = clanSeasonResults(clans, [row('a', '1', 100), row('a', CLAN_WIDE_USER_ID, -100)]);
    expect(results.winners).toEqual([]);
    expect(results.leaders.size).toBe(0);
  });
});

describe('withRefunds', () => {
  test('une mise rendue s\'ajoute au score du parieur et peut changer le vainqueur', () => {
    const before = [{ clanId: 'a', userId: '1', xp: 40 }, { clanId: 'b', userId: '2', xp: 50 }];
    const after = withRefunds(before, [{ clanId: 'a', userId: '1', xp: 20 }, { clanId: 'a', userId: '3', xp: 5 }]);
    expect(after).toEqual([{ clanId: 'a', userId: '1', xp: 60 }, { clanId: 'b', userId: '2', xp: 50 }, { clanId: 'a', userId: '3', xp: 5 }]);
    expect(clanSeasonResults([{ id: 'a' }, { id: 'b' }], after).winners).toEqual([{ id: 'a' }]);
    expect(before[0].xp).toBe(40);
  });
});
