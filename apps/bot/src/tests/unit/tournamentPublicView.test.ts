import { describe, expect, test } from 'bun:test';
import {
  buildTournament,
  publicTournamentView,
  readTournamentPhases,
  tournamentMatchesToPlay,
  bracketPublicPath,
  memberTournamentLine,
  memberTournamentTotals,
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
    resultRoleIds: ['999999999999999999'],
    createdBy: '555555555555555555',
    phases,
    teamSize: 1,
    startedAt: new Date('2026-12-09T18:00:00Z'),
    finishedAt: null,
    ...overrides,
  };
}

const entrants = [
  { id: 'e1', userId: '666666666666666666', name: 'Joueur 1', avatarUrl: 'https://cdn.example.com/1.png' },
  { id: 'e2', userId: null, name: 'Joueur 2', avatarUrl: null, withdrawnAt: new Date('2026-12-09T19:00:00Z'), members: [{ userId: '777777777777777777', name: 'Ana' }, { userId: '888888888888888888', name: 'Bob' }] },
];

describe('vue publique d un tournoi', () => {
  test('un brouillon reste privé', () => {
    expect(publicTournamentView(row({ status: 'DRAFT' }), entrants, board)).toBeNull();
    expect(publicTournamentView(row({ status: 'INCONNU' }), entrants, board)).toBeNull();
  });

  test('inscriptions, en cours, terminé ou annulé : visible', () => {
    for (const status of ['REGISTRATION', 'RUNNING', 'FINISHED', 'CANCELLED'] as const) {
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
      teamSize: 1,
      startedAt: '2026-12-09T18:00:00.000Z',
      finishedAt: null,
    });
    expect(view.board).toBe(board);
  });

  test('les participants avec leur photo et leur tête de série, sans identifiant Discord', () => {
    const view = publicTournamentView(row(), entrants, board)!;
    expect(view.entrants).toEqual([
      { id: 'e1', name: 'Joueur 1', seed: 1, avatarUrl: 'https://cdn.example.com/1.png', withdrawn: false, members: [] },
      { id: 'e2', name: 'Joueur 2', seed: 2, avatarUrl: null, withdrawn: true, members: ['Ana', 'Bob'] },
    ]);
    expect(JSON.stringify(view)).not.toMatch(/666666666666666666|777777777777777777/);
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

describe('parcours d un membre', () => {
  const duo = readTournamentPhases([{ kind: 'SINGLE', layout: [['e1', 'e2']] }]);

  test('en cours : pas encore de place, bilan des matchs joués', () => {
    const running = buildTournament(duo, players(2), []);
    expect(memberTournamentLine(running, 'e1')).toEqual({ placement: null, wins: 0, losses: 0 });
  });

  test('fini : place et bilan, inconnu absent', () => {
    const done = buildTournament(duo, players(2), [{ phase: 0, stage: 'W', round: 1, position: 0, entrantIds: ['e1', 'e2'], scores: [1, 0] }]);
    expect(memberTournamentLine(done, 'e1')).toEqual({ placement: 1, wins: 1, losses: 0 });
    expect(memberTournamentLine(done, 'e2')).toEqual({ placement: 2, wins: 0, losses: 1 });
    expect(memberTournamentLine(done, 'zz')).toBeNull();
  });

  test('totaux : tournois joués, titres, podiums, victoires et défaites', () => {
    const totals = memberTournamentTotals([
      { placement: 1, wins: 3, losses: 0 },
      { placement: 3, wins: 1, losses: 1 },
      { placement: 5, wins: 0, losses: 1 },
      { placement: null, wins: 1, losses: 0 },
    ]);
    expect(totals).toEqual({ played: 4, titles: 1, podiums: 2, wins: 5, losses: 2 });
  });
});
