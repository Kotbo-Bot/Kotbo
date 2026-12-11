import { describe, expect, test } from 'bun:test';
import {
  TOURNAMENT_VOTES_AT_ONCE_DEFAULT,
  buildTournament,
  planTournamentVotes,
  readTournamentPhases,
  readTournamentVoteMinutes,
  readTournamentVotesAtOnce,
  tallyTournamentVotes,
  tournamentMatchesToPlay,
  tournamentVoteLobbyTooBig,
  tournamentVoteResult,
  type StoredTournamentResult,
  type TournamentEntrant,
} from '@kotbo/shared';

const players = (n: number): TournamentEntrant[] =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Joueur ${i + 1}`, seed: i + 1 }));
const boardOf = (phases: unknown, count: number, results: StoredTournamentResult[] = []) =>
  buildTournament(readTournamentPhases(phases), players(count), results);
const first = () => 0;

describe('réglages du vote', () => {
  test('durée : une de la liste, sinon pas de vote', () => {
    expect(readTournamentVoteMinutes(60)).toBe(60);
    expect(readTournamentVoteMinutes('1440')).toBe(1440);
    for (const bad of [0, 7, -60, null, undefined, 'x']) expect(readTournamentVoteMinutes(bad)).toBe(0);
  });

  test('votes en même temps : de 1 à 10', () => {
    expect(readTournamentVotesAtOnce(1)).toBe(1);
    expect(readTournamentVotesAtOnce(99)).toBe(10);
    expect(readTournamentVotesAtOnce(0)).toBe(1);
    expect(readTournamentVotesAtOnce('x')).toBe(TOURNAMENT_VOTES_AT_ONCE_DEFAULT);
    expect(readTournamentVotesAtOnce(undefined)).toBe(TOURNAMENT_VOTES_AT_ONCE_DEFAULT);
  });

  test('un salon trop grand ne tient pas en boutons', () => {
    expect(tournamentVoteLobbyTooBig(readTournamentPhases([{ kind: 'SINGLE' }]))).toBe(false);
    expect(tournamentVoteLobbyTooBig(readTournamentPhases([{ kind: 'HEATS', lobbySize: 20, keep: 2 }]))).toBe(false);
    expect(tournamentVoteLobbyTooBig(readTournamentPhases([{ kind: 'POINTS', lobbySize: 21 }]))).toBe(true);
  });
});

describe('dépouillement', () => {
  test('voix par place, choix hors du match ignorés', () => {
    expect(tallyTournamentVotes(2, [0, 1, 1, 7, -1])).toEqual([1, 2]);
  });

  test('duel : le plus de voix gagne, sur le score du BO', () => {
    const [bo1] = tournamentMatchesToPlay(boardOf([{ kind: 'SINGLE' }], 2));
    expect(tournamentVoteResult(bo1, [1, 4], first)).toEqual({ input: { scores: [0, 1] }, drawn: false });
    const [bo3] = tournamentMatchesToPlay(boardOf([{ kind: 'SINGLE', bestOf: 3 }], 2));
    expect(tournamentVoteResult(bo3, [4, 1], first)).toEqual({ input: { scores: [2, 0] }, drawn: false });
  });

  test('égalité : tirage au sort, même sans aucune voix', () => {
    const [match] = tournamentMatchesToPlay(boardOf([{ kind: 'SINGLE' }], 2));
    expect(tournamentVoteResult(match, [2, 2], () => 0)).toEqual({ input: { scores: [1, 0] }, drawn: true });
    expect(tournamentVoteResult(match, [0, 0], (max) => max - 1)).toEqual({ input: { scores: [0, 1] }, drawn: true });
  });

  test('salon : places dans l ordre des voix', () => {
    const [heat] = tournamentMatchesToPlay(boardOf([{ kind: 'HEATS', lobbySize: 4, keep: 1 }], 4));
    expect(tournamentVoteResult(heat, [1, 5, 0, 3], first)).toEqual({ input: { places: [3, 1, 4, 2] }, drawn: false });
    expect(tournamentVoteResult(heat, [1, 5, 1, 3], first).drawn).toBe(true);
  });
});

describe('quels votes ouvrir et retirer', () => {
  const phases = [{ kind: 'SINGLE' }];
  const pollOf = (board: ReturnType<typeof boardOf>, number: number) => {
    const { phase, stage, round, position, slots } = tournamentMatchesToPlay(board).find((m) => m.number === number)!;
    return { phase, stage, round, position, entrantIds: slots.map((s) => s!.id) };
  };

  test('les premiers matchs, sans dépasser le nombre de votes en même temps', () => {
    const board = boardOf(phases, 8);
    expect(planTournamentVotes(board, [], 3).toOpen.map((m) => m.number)).toEqual([1, 2, 3]);
    const plan = planTournamentVotes(board, [pollOf(board, 1)], 3);
    expect(plan.stale).toEqual([]);
    expect(plan.toOpen.map((m) => m.number)).toEqual([2, 3]);
  });

  test('un match déjà tranché par le staff libère sa place', () => {
    const before = boardOf(phases, 8);
    const poll = pollOf(before, 1);
    const after = boardOf(phases, 8, [{ ...poll, scores: [1, 0] }]);
    const plan = planTournamentVotes(after, [poll], 1);
    expect(plan.stale.map((s) => s.match?.status)).toEqual(['done']);
    expect(plan.toOpen.map((m) => m.number)).toEqual([2]);
  });

  test('un match dont les joueurs ont changé retire son vote et en rouvre un', () => {
    const board = boardOf(phases, 2);
    const plan = planTournamentVotes(board, [{ ...pollOf(board, 1), entrantIds: ['e1', 'e9'] }], 1);
    expect(plan.stale.map((s) => s.match)).toEqual([null]);
    expect(plan.toOpen.map((m) => m.number)).toEqual([1]);
  });
});
