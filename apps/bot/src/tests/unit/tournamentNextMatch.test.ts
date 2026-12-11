import { describe, expect, test } from 'bun:test';
import {
  buildTournament,
  memberMatchState,
  readTournamentPhases,
  tournamentLoserSlot,
  tournamentMatchesToPlay,
  tournamentWinnerSlot,
  type StoredTournamentResult,
  type TournamentEntrant,
} from '@kotbo/shared';

const players = (n: number): TournamentEntrant[] =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Joueur ${i + 1}`, seed: i + 1 }));

/** Résultat du match `number` du tableau actuel, gagné par la place `winner`. */
function play(phases: unknown, count: number, results: StoredTournamentResult[], number: number, winner: 0 | 1): StoredTournamentResult[] {
  const board = buildTournament(readTournamentPhases(phases), players(count), results);
  const match = tournamentMatchesToPlay(board).find((m) => m.number === number)!;
  const { phase, stage, round, position } = match;
  return [...results, { phase, stage, round, position, entrantIds: match.slots.map((s) => s!.id), scores: winner === 0 ? [1, 0] : [0, 1] }];
}

describe('où partent le gagnant et le perdant d un match', () => {
  // Le moteur fait foi : chaque résultat doit poser les deux joueurs là où on l'annonçait.
  for (const [label, phases, count] of [
    ['élimination directe avec petite finale', [{ kind: 'SINGLE', thirdPlace: true }], 8],
    ['double élimination à 2', [{ kind: 'DOUBLE' }], 2],
    ['double élimination à 4', [{ kind: 'DOUBLE' }], 4],
    ['double élimination à 16', [{ kind: 'DOUBLE' }], 16],
  ] as const) {
    test(label, () => {
      let results: StoredTournamentResult[] = [];
      for (let guard = 0; guard < 64; guard++) {
        const board = buildTournament(readTournamentPhases(phases), players(count), results);
        const match = tournamentMatchesToPlay(board)[0];
        if (!match) break;
        const winner = (guard % 3 === 0 ? 1 : 0) as 0 | 1;
        const up = tournamentWinnerSlot(board.phases[0], match);
        const down = tournamentLoserSlot(board.phases[0], match);
        results = play(phases, count, results, match.number, winner);
        const after = buildTournament(readTournamentPhases(phases), players(count), results);
        const seat = (target: typeof up) =>
          target && after.phases[0].stages.find((s) => s.id === target.match.stage)!.rounds[target.match.round - 1][target.match.position].slots[target.slot]?.id;
        if (up) expect(seat(up)).toBe(match.slots[winner]!.id);
        if (down) expect(seat(down)).toBe(match.slots[1 - winner]!.id);
      }
      expect(buildTournament(readTournamentPhases(phases), players(count), results).complete).toBe(true);
    });
  }

  test('finale, poules : pas de suite', () => {
    const single = buildTournament(readTournamentPhases([{ kind: 'SINGLE' }]), players(2), []);
    expect(tournamentWinnerSlot(single.phases[0], tournamentMatchesToPlay(single)[0])).toBeNull();
    const groups = buildTournament(readTournamentPhases([{ kind: 'GROUPS', groupCount: 1 }]), players(4), []);
    expect(tournamentWinnerSlot(groups.phases[0], tournamentMatchesToPlay(groups)[0])).toBeNull();
  });
});

describe('le match d un membre', () => {
  const phases = [{ kind: 'SINGLE' }];

  test('un match à jouer, et l adversaire possible ensuite', () => {
    const board = buildTournament(readTournamentPhases(phases), players(4), []);
    const state = memberMatchState(board, 'e1');
    if (state.status !== 'ready') throw new Error(state.status);
    expect(state.matches.map((m) => m.number)).toEqual([1]);
    expect(state.next?.match.number).toBe(3);
    expect(state.next?.opponent).toEqual({ kind: 'winner', matchNumber: 2 });
  });

  test('qualifié en attendant l autre demi-finale', () => {
    const board = buildTournament(readTournamentPhases(phases), players(4), play(phases, 4, [], 1, 0));
    const state = memberMatchState(board, 'e1');
    expect(state.status).toBe('waiting');
    if (state.status === 'waiting') expect(state.next.opponent).toEqual({ kind: 'winner', matchNumber: 2 });
  });

  test('l adversaire suivant est nommé dès qu il est connu', () => {
    const board = buildTournament(readTournamentPhases(phases), players(4), play(phases, 4, [], 2, 0));
    const state = memberMatchState(board, 'e1');
    if (state.status !== 'ready') throw new Error(state.status);
    expect(state.next?.opponent.kind).toBe('known');
  });

  test('éliminé : sa place', () => {
    const semis = play(phases, 4, play(phases, 4, [], 1, 0), 2, 0);
    const board = buildTournament(readTournamentPhases(phases), players(4), semis);
    expect(memberMatchState(board, 'e4')).toEqual({ status: 'out', placement: 3 });
  });

  test('poules : tous ses matchs à jouer, sans suite annoncée', () => {
    const board = buildTournament(readTournamentPhases([{ kind: 'GROUPS', groupCount: 1 }]), players(4), []);
    const state = memberMatchState(board, 'e1');
    if (state.status !== 'ready') throw new Error(state.status);
    expect(state.matches).toHaveLength(3);
    expect(state.next).toBeNull();
  });
});
