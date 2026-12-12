import { describe, expect, test } from 'bun:test';
import {
  buildTournament,
  findTournamentMatch,
  readTournamentPhases,
  winsNeeded,
  type StoredTournamentResult,
  type TournamentBoard,
  type TournamentEntrant,
  type TournamentMatch,
  type TournamentPhase,
} from '@kotbo/shared';

const players = (n: number): TournamentEntrant[] =>
  Array.from({ length: n }, (_, i) => ({ id: `u${i + 1}`, name: `Joueur ${i + 1}`, seed: i + 1 }));

const origin = (entrant: TournamentEntrant | null) => Number(entrant?.id.slice(1));
const key = (r: Pick<StoredTournamentResult, 'phase' | 'stage' | 'round' | 'position'>) => `${r.phase}:${r.stage}:${r.round}:${r.position}`;
const matchesOf = (board: TournamentBoard) => board.phases.flatMap((p) => p.stages.flatMap((s) => s.rounds.flat()));
const placements = (board: TournamentBoard) => Object.fromEntries(board.standings.map((r) => [origin(r.entrant), r.placement]));

/** Résultat d'un match : le vainqueur est l'index de slots, ou le meilleur joueur d'origine. */
function result(match: TournamentMatch, winner?: number): StoredTournamentResult {
  const ids = match.slots.map((s) => s!.id);
  const base = { phase: match.phase, stage: match.stage, round: match.round, position: match.position, entrantIds: ids };
  if (match.kind === 'heat') {
    const ranking = [...match.slots].sort((a, b) => origin(a) - origin(b));
    return { ...base, scores: match.slots.map((s) => ranking.indexOf(s) + 1) };
  }
  const need = winsNeeded(match.bestOf);
  const first = winner ?? (origin(match.slots[0]) < origin(match.slots[1]) ? 0 : 1);
  return { ...base, scores: first === 0 ? [need, 0] : [0, need] };
}

function playAll(phases: TournamentPhase[], entrants: TournamentEntrant[], start: StoredTournamentResult[] = []) {
  const results = new Map(start.map((r) => [key(r), r]));
  for (let guard = 0; guard < 300; guard++) {
    const board = buildTournament(phases, entrants, [...results.values()]);
    const ready = matchesOf(board).filter((m) => m.status === 'ready');
    if (!ready.length) return { board, results: [...results.values()] };
    for (const m of ready) results.set(key(m), result(m));
  }
  throw new Error('tournoi sans fin');
}

describe('poules aller-retour', () => {
  test('un seul match par paire par défaut, deux au plus', () => {
    expect(readTournamentPhases([{ kind: 'GROUPS' }]).map((p) => p.kind === 'GROUPS' && p.legs)).toEqual([1]);
    expect(readTournamentPhases([{ kind: 'GROUPS', legs: 5 }]).map((p) => p.kind === 'GROUPS' && p.legs)).toEqual([2]);
  });

  test('la phase retour reprend les mêmes paires, places inversées', () => {
    const phases = readTournamentPhases([{ kind: 'GROUPS', groupCount: 1, legs: 2 }]);
    const stage = buildTournament(phases, players(4), []).phases[0].stages[0];
    expect(stage.rounds).toHaveLength(6);
    const pairs = (day: number) => stage.rounds[day].map((m) => m.slots.map(origin));
    for (let day = 0; day < 3; day++) expect(pairs(day + 3)).toEqual(pairs(day).map(([a, b]) => [b, a]));

    const { board } = playAll(phases, players(4));
    expect(board.phases[0].stages[0].table!.map((row) => [origin(row.entrant), row.wins])).toEqual([[1, 6], [2, 4], [3, 2], [4, 0]]);
    expect(placements(board)).toEqual({ 1: 1, 2: 2, 3: 3, 4: 4 });
  });
});

describe('salons éliminatoires', () => {
  const phases = readTournamentPhases([{ kind: 'HEATS', lobbySize: 4, keep: 2 }]);

  test('réglages bornés : on garde au moins 1 et moins que le salon', () => {
    const read = (raw: Record<string, unknown>) => readTournamentPhases([{ kind: 'HEATS', ...raw }])[0];
    expect(read({})).toMatchObject({ kind: 'HEATS', lobbySize: 8, keep: 4 });
    expect(read({ lobbySize: 4, keep: 9 })).toMatchObject({ lobbySize: 4, keep: 3 });
    expect(read({ lobbySize: 4, keep: 0 })).toMatchObject({ lobbySize: 4, keep: 1 });
  });

  test('tours de salons jusqu à un salon final, les suivants attendent', () => {
    const board = buildTournament(phases, players(16), []);
    const stage = board.phases[0].stages[0];
    expect(stage.id).toBe('H');
    expect(stage.rounds.map((round) => round.length)).toEqual([4, 2, 1]);
    expect(stage.rounds[0].map((heat) => heat.slots.map(origin))).toEqual([[1, 8, 9, 16], [2, 7, 10, 15], [3, 6, 11, 14], [4, 5, 12, 13]]);
    expect(stage.rounds[1].every((heat) => heat.status === 'waiting' && heat.slots.length === 4)).toBe(true);
  });

  test('les places réservées des tours suivants portent leur rang de qualification', () => {
    const stage = buildTournament(phases, players(16), []).phases[0].stages[0];
    const seeds = (round: number) => stage.rounds[round].map((heat) => heat.slots.map((slot) => slot?.seed));
    expect(seeds(1)).toEqual([[1, 4, 5, 8], [2, 3, 6, 7]]);
    expect(seeds(2)).toEqual([[1, 2, 3, 4]]);
  });

  test('les premiers de chaque salon passent, les places suivent le tour atteint', () => {
    const { board } = playAll(phases, players(16));
    const stage = board.phases[0].stages[0];
    expect(stage.rounds[1].map((heat) => heat.slots.map(origin))).toEqual([[1, 4, 5, 8], [2, 3, 6, 7]]);
    expect(stage.rounds[2][0].slots.map(origin)).toEqual([1, 2, 3, 4]);
    expect(board.complete).toBe(true);
    expect(origin(board.champion)).toBe(1);
    expect(placements(board)).toEqual({
      1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 5, 7: 7, 8: 7,
      9: 9, 10: 9, 11: 9, 12: 9, 13: 13, 14: 13, 15: 13, 16: 13,
    });
  });

  test('peu de joueurs : directement le salon final', () => {
    const board = buildTournament(phases, players(3), []);
    expect(board.phases[0].stages[0].rounds.map((round) => round.length)).toEqual([1]);
  });
});

describe('grande finale avec revanche', () => {
  const phases = readTournamentPhases([{ kind: 'DOUBLE', grandFinalReset: true }]);

  test('sans défaite du vainqueur du haut, pas de revanche', () => {
    const { board } = playAll(phases, players(4));
    expect(board.phases[0].stages.find((s) => s.id === 'GF')!.rounds).toHaveLength(1);
    expect(origin(board.champion)).toBe(1);
  });

  test('le joueur venu du bas gagne la finale : on rejoue', () => {
    const { results } = playAll(phases, players(4));
    const before = buildTournament(phases, players(4), results.filter((r) => r.stage !== 'GF'));
    const final = findTournamentMatch(before, 0, 'GF', 1, 0)!;
    expect(final.slots.map(origin)).toEqual([1, 2]);

    const upset = [...results.filter((r) => r.stage !== 'GF'), result(final, 1)];
    const reset = buildTournament(phases, players(4), upset);
    const second = findTournamentMatch(reset, 0, 'GF', 2, 0)!;
    expect(second.status).toBe('ready');
    expect(second.slots.map(origin)).toEqual([1, 2]);
    expect(reset.complete).toBe(false);

    const done = buildTournament(phases, players(4), [...upset, result(second, 1)]);
    expect(origin(done.champion)).toBe(2);
    expect(placements(done)).toMatchObject({ 1: 2, 2: 1 });
  });

  test('désactivée, la première finale suffit', () => {
    const plain = readTournamentPhases([{ kind: 'DOUBLE' }]);
    expect(plain[0]).toMatchObject({ grandFinalReset: false });
  });
});
