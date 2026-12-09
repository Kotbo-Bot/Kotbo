import { describe, expect, test } from 'bun:test';
import {
  buildTournament,
  publicTournamentView,
  readTournamentPhases,
  tournamentMatchesToPlay,
  bracketPublicPath,
  type TournamentEntrant,
} from '@kotbo/shared';

const players = (n: number): TournamentEntrant[] =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Joueur ${i + 1}`, seed: i + 1 }));

const phases = readTournamentPhases([{ kind: 'SINGLE', layout: [['e1', 'e4'], ['e2', 'e3']] }]);
const board = buildTournament(phases, players(4), []);

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'trn-1',
    guildId: '111111111111111111',
    title: 'Coupe d hiver',
    description: 'Quatre joueurs, un vainqueur',
    status: 'RUNNING',
    channelId: '222222222222222222',
    messageId: '333333333333333333',
    requiredRoleIds: ['444444444444444444'],
    createdBy: '555555555555555555',
    phases,
    startedAt: new Date('2026-12-09T18:00:00Z'),
    finishedAt: null,
    ...overrides,
  };
}

const entrants = [
  { id: 'e1', userId: '666666666666666666', name: 'Joueur 1', avatarUrl: 'https://cdn.example.com/1.png' },
  { id: 'e2', userId: null, name: 'Joueur 2', avatarUrl: null },
];

describe('vue publique d un tournoi', () => {
  test('un brouillon reste privé', () => {
    expect(publicTournamentView(row({ status: 'DRAFT' }), entrants, board)).toBeNull();
    expect(publicTournamentView(row({ status: 'INCONNU' }), entrants, board)).toBeNull();
  });

  test('inscriptions, en cours, terminé ou annulé : visible', () => {
    for (const status of ['REGISTRATION', 'RUNNING', 'FINISHED', 'CANCELLED']) {
      expect(publicTournamentView(row({ status }), entrants, board)?.tournament.status).toBe(status);
    }
  });

  test('le tournoi sans salon, message, rôles ni auteur, et les phases sans affiches', () => {
    const view = publicTournamentView(row(), entrants, board)!;
    expect(view.tournament).toEqual({
      id: 'trn-1',
      title: 'Coupe d hiver',
      description: 'Quatre joueurs, un vainqueur',
      status: 'RUNNING',
      phases: phases.map((phase) => ({ ...phase, layout: null })),
      startedAt: '2026-12-09T18:00:00.000Z',
      finishedAt: null,
    });
    expect(view.board).toBe(board);
  });

  test('les participants avec leur photo et leur tête de série, sans identifiant Discord', () => {
    const view = publicTournamentView(row(), entrants, board)!;
    expect(view.entrants).toEqual([
      { id: 'e1', name: 'Joueur 1', seed: 1, avatarUrl: 'https://cdn.example.com/1.png' },
      { id: 'e2', name: 'Joueur 2', seed: 2, avatarUrl: null },
    ]);
    expect(JSON.stringify(view)).not.toContain('666666666666666666');
  });
});

describe('adresse de la page publique', () => {
  test('sous /brackets, pour ne pas croiser le tournoi du module Evenements', () => {
    expect(bracketPublicPath('111111111111111111', 'trn-1')).toBe('/111111111111111111/brackets/trn-1');
  });
});

describe('matchs à jouer', () => {
  test('les matchs prêts, dans l ordre de leur numéro', () => {
    const ready = tournamentMatchesToPlay(board);
    expect(ready.map((match) => match.number)).toEqual([1, 2]);
    expect(ready.every((match) => match.status === 'ready')).toBe(true);
  });

  test('un match joué laisse place au suivant', () => {
    const first = tournamentMatchesToPlay(board)[0];
    const next = buildTournament(phases, players(4), [{
      phase: first.phase, stage: first.stage, round: first.round, position: first.position,
      entrantIds: first.slots.map((slot) => slot!.id), scores: [1, 0],
    }]);
    expect(tournamentMatchesToPlay(next).map((match) => match.number)).toEqual([2]);
  });

  test('un tournoi joué jusqu au bout n a plus rien à jouer', () => {
    const two = players(2);
    const duel = buildTournament(readTournamentPhases(undefined), two, []);
    const [final] = tournamentMatchesToPlay(duel);
    const done = buildTournament(readTournamentPhases(undefined), two, [{
      phase: final.phase, stage: final.stage, round: final.round, position: final.position,
      entrantIds: final.slots.map((slot) => slot!.id), scores: [1, 0],
    }]);
    expect(done.complete).toBe(true);
    expect(tournamentMatchesToPlay(done)).toEqual([]);
  });
});
