import { describe, expect, test } from 'bun:test';
import {
  decodeTournamentMatchRef,
  decodeTournamentOrder,
  duelScoreChoices,
  encodeTournamentMatchRef,
  encodeTournamentOrder,
  heatPlacesFromOrder,
  tournamentResultOutcome,
} from '@kotbo/shared';

describe('référence de match dans un identifiant Discord', () => {
  test('aller-retour', () => {
    const ref = { phase: 1, stage: 'GF', round: 2, position: 0 };
    expect(decodeTournamentMatchRef(encodeTournamentMatchRef(ref))).toEqual(ref);
  });

  test('texte invalide refusé', () => {
    expect(decodeTournamentMatchRef('1.GF.2')).toBeNull();
    expect(decodeTournamentMatchRef('a.GF.2.0')).toBeNull();
    expect(decodeTournamentMatchRef('1.G F.2.0')).toBeNull();
  });
});

describe('scores possibles d un duel', () => {
  test('BO1 : une victoire de chaque côté', () => {
    expect(duelScoreChoices(1)).toEqual([[1, 0], [0, 1]]);
  });

  test('BO3 : le vainqueur atteint 2, le perdant de 0 à 1', () => {
    expect(duelScoreChoices(3)).toEqual([[2, 0], [2, 1], [0, 2], [1, 2]]);
  });
});

describe('ordre d arrivée d une manche à points', () => {
  test('aller-retour de l ordre saisi pas à pas', () => {
    expect(decodeTournamentOrder(encodeTournamentOrder([2, 0]))).toEqual([2, 0]);
    expect(decodeTournamentOrder('')).toEqual([]);
    expect(decodeTournamentOrder('1.x')).toBeNull();
  });

  test('places déduites de l ordre, le dernier restant complète', () => {
    // Le joueur 2 finit premier, le 0 deuxième : le 1 reste, troisième.
    expect(heatPlacesFromOrder([2, 0], 3)).toEqual([2, 3, 1]);
  });

  test('ordre incomplet ou en double : pas encore de places', () => {
    expect(heatPlacesFromOrder([2], 3)).toBeNull();
    expect(heatPlacesFromOrder([2, 2], 3)).toBeNull();
    expect(heatPlacesFromOrder([5, 0], 3)).toBeNull();
  });
});

describe('issue d un résultat, pour les déclencheurs', () => {
  test('duel : le vainqueur est celui qui a le plus de manches, score lu dans l ordre du match', () => {
    expect(tournamentResultOutcome('duel', [1, 2])).toEqual({ winner: 1, score: '1-2' });
    expect(tournamentResultOutcome('duel', [1, 0])).toEqual({ winner: 0, score: '1-0' });
  });

  test('manche à points : le vainqueur est la première place, sans score', () => {
    expect(tournamentResultOutcome('heat', [3, 1, 2])).toEqual({ winner: 1, score: '' });
  });
});
