import { describe, expect, test } from 'bun:test';
import { tournamentFromSearch, withTournament } from './tournamentsUrl';

/** Chaque tournoi a son adresse : recharger rouvre le même, au même onglet, et le lien se partage. */
describe('adresse d un tournoi', () => {
  test('lue dans la query string', () => {
    expect(tournamentFromSearch('?t=abc123&tab=play')).toEqual({ id: 'abc123', tab: 'play' });
    expect(tournamentFromSearch('')).toEqual({ id: null, tab: 'board' });
    expect(tournamentFromSearch('?t=abc&tab=nimporte')).toEqual({ id: 'abc', tab: 'board' });
  });

  test('un identifiant bricolé est ignoré', () => {
    expect(tournamentFromSearch('?t=../admin')).toEqual({ id: null, tab: 'board' });
  });

  test('écrite sans toucher aux autres paramètres ; le tableau est l onglet par défaut', () => {
    expect(withTournament('?x=1', 'abc', 'entrants')).toBe('?x=1&t=abc&tab=entrants');
    expect(withTournament('?x=1&t=abc&tab=entrants', 'abc', 'board')).toBe('?x=1&t=abc');
    expect(withTournament('?t=abc&tab=play', null, 'play')).toBe('');
  });

  test('aller-retour', () => {
    expect(tournamentFromSearch(withTournament('', 'abc', 'history'))).toEqual({ id: 'abc', tab: 'history' });
  });
});
