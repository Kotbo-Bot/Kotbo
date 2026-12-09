import { describe, expect, test } from 'bun:test';
import {
  TOURNAMENT_MAX_ENTRANTS,
  buildTournament,
  readTournamentPhases,
  tournamentBranchChoices,
  tournamentCuts,
  tournamentFlow,
  tournamentGraph,
  tournamentNextSlice,
  tournamentOverlaps,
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

/** Le meilleur joueur d'origine gagne toujours. */
function outcomeFor(match: TournamentMatch): StoredTournamentResult {
  const ids = match.slots.map((s) => s!.id);
  const base = { phase: match.phase, stage: match.stage, round: match.round, position: match.position, entrantIds: ids };
  if (match.kind === 'heat') {
    const ranking = [...match.slots].sort((a, b) => origin(a) - origin(b));
    return { ...base, scores: match.slots.map((s) => ranking.indexOf(s) + 1) };
  }
  const need = winsNeeded(match.bestOf);
  return { ...base, scores: origin(match.slots[0]) < origin(match.slots[1]) ? [need, 0] : [0, need] };
}

const key = (r: Pick<StoredTournamentResult, 'phase' | 'stage' | 'round' | 'position'>) => `${r.phase}:${r.stage}:${r.round}:${r.position}`;
const matchesOf = (board: TournamentBoard) => board.phases.flatMap((p) => p.stages.flatMap((s) => s.rounds.flat()));

function playAll(phases: TournamentPhase[], entrants: TournamentEntrant[]) {
  const results = new Map<string, StoredTournamentResult>();
  for (let guard = 0; guard < 300; guard++) {
    const board = buildTournament(phases, entrants, [...results.values()]);
    const ready = matchesOf(board).filter((m) => m.status === 'ready');
    if (!ready.length) return board;
    for (const m of ready) results.set(key(m), outcomeFor(m));
  }
  throw new Error('tournoi sans fin');
}

const placements = (board: TournamentBoard) => Object.fromEntries(board.standings.map((r) => [origin(r.entrant), r.placement]));

describe('provenance des joueurs de chaque phase', () => {
  test('ancien réglage : les N premiers de la phase précédente', () => {
    const phases = readTournamentPhases([{ kind: 'GROUPS', advance: 8 }, { kind: 'SINGLE' }]);
    expect(phases.map((p) => p.source)).toEqual([
      { phase: null, first: 1, last: TOURNAMENT_MAX_ENTRANTS },
      { phase: 0, first: 1, last: 8 },
    ]);
  });

  test('une tranche choisie, vers une phase plus haute seulement', () => {
    const phases = readTournamentPhases([
      { kind: 'GROUPS', source: { phase: 2, first: 3, last: 9 } },
      { kind: 'SINGLE', source: { phase: 0, first: 1, last: 8 } },
      { kind: 'SINGLE', source: { phase: 0, first: 9, last: 16 } },
      { kind: 'SINGLE', source: { phase: 3, first: 1, last: 4 } },
    ]);
    expect(phases.map((p) => p.source)).toEqual([
      { phase: null, first: 3, last: 9 },
      { phase: 0, first: 1, last: 8 },
      { phase: 0, first: 9, last: 16 },
      { phase: 2, first: 1, last: 4 },
    ]);
  });

  test('une tranche garde au moins deux places', () => {
    const [, phase] = readTournamentPhases([{ kind: 'GROUPS' }, { kind: 'SINGLE', source: { phase: 0, first: 0, last: 1 } }]);
    expect(phase.source).toEqual({ phase: 0, first: 1, last: 2 });
  });
});

describe('entonnoir', () => {
  const phases = readTournamentPhases([
    { kind: 'GROUPS', groupCount: 4 },
    { kind: 'SINGLE', name: 'Or', source: { phase: 0, first: 1, last: 8 } },
    { kind: 'SINGLE', name: 'Argent', source: { phase: 0, first: 9, last: 16 } },
  ]);

  test('qui joue où, et quelles places s arrêtent dans chaque phase', () => {
    expect(tournamentFlow(phases, 32)).toEqual({
      entrants: { plays: 32, base: 0, routes: [{ to: 0, first: 1, last: 32 }], stops: [] },
      phases: [
        { plays: 32, base: 0, routes: [{ to: 1, first: 1, last: 8 }, { to: 2, first: 9, last: 16 }], stops: [{ first: 17, last: 32 }] },
        { plays: 8, base: 0, routes: [], stops: [{ first: 1, last: 8 }] },
        { plays: 8, base: 8, routes: [], stops: [{ first: 9, last: 16 }] },
      ],
    });
  });

  test('une tranche au-delà des inscrits ne joue personne', () => {
    const flow = tournamentFlow(phases, 12);
    expect(flow.phases.map((p) => p.plays)).toEqual([12, 8, 4]);
    expect(tournamentFlow(phases, 6).phases.map((p) => p.plays)).toEqual([6, 6, 0]);
  });
});

describe('tableaux Or et Argent', () => {
  test('les places finales suivent la tranche de chaque tableau', () => {
    const phases = readTournamentPhases([
      { kind: 'GROUPS', groupCount: 2 },
      { kind: 'SINGLE', source: { phase: 0, first: 1, last: 4 } },
      { kind: 'SINGLE', source: { phase: 0, first: 5, last: 8 } },
    ]);
    const board = playAll(phases, players(12));
    expect(board.phases[1].entrants.map(origin)).toEqual([1, 2, 3, 4]);
    expect(board.phases[2].entrants.map(origin)).toEqual([5, 6, 7, 8]);
    expect(board.complete).toBe(true);
    expect(origin(board.champion)).toBe(1);
    expect(placements(board)).toEqual({ 1: 1, 2: 2, 3: 3, 4: 3, 5: 5, 6: 6, 7: 7, 8: 7, 9: 9, 10: 9, 11: 11, 12: 11 });
  });

  test('consolante : les perdants des quarts rejouent pour la 5e place', () => {
    const phases = readTournamentPhases([
      { kind: 'SINGLE' },
      { kind: 'SINGLE', source: { phase: 0, first: 5, last: 8 } },
    ]);
    const waiting = buildTournament(phases, players(8), []);
    expect(waiting.phases[1].known).toBe(false);
    expect(waiting.standings.every((row) => row.placement === null)).toBe(true);

    const board = playAll(phases, players(8));
    expect(board.phases[1].entrants.map(origin)).toEqual([5, 6, 7, 8]);
    expect(placements(board)).toEqual({ 1: 1, 2: 2, 3: 3, 4: 3, 5: 5, 6: 6, 7: 7, 8: 7 });
  });

  test('un tableau vide ne bloque pas la fin du tournoi', () => {
    const phases = readTournamentPhases([
      { kind: 'SINGLE' },
      { kind: 'SINGLE', source: { phase: 0, first: 9, last: 16 } },
    ]);
    const board = playAll(phases, players(4));
    expect(board.complete).toBe(true);
    expect(origin(board.champion)).toBe(1);
  });
});

describe('coupures dans un classement', () => {
  const node = { plays: 32, base: 0, routes: [{ to: 1, first: 1, last: 8 }, { to: 2, first: 9, last: 16 }], stops: [] };

  test('une ligne après chaque tranche qui part', () => {
    expect(tournamentCuts(node)).toEqual([8, 16]);
    expect(tournamentCuts({ ...node, routes: [{ to: 1, first: 5, last: 8 }] })).toEqual([4, 8]);
    expect(tournamentCuts({ ...node, routes: [{ to: 1, first: 1, last: 32 }] })).toEqual([]);
  });

  test('par poule quand les tranches tombent juste, sinon aucune marque', () => {
    expect(tournamentCuts(node, 4)).toEqual([2, 4]);
    expect(tournamentCuts({ ...node, routes: [{ to: 1, first: 1, last: 6 }] }, 4)).toEqual([]);
  });
});

describe('tranches qui se chevauchent', () => {
  test('repère deux phases qui puisent les mêmes places', () => {
    const disjoint = readTournamentPhases([
      { kind: 'GROUPS' },
      { kind: 'SINGLE', source: { phase: 0, first: 1, last: 8 } },
      { kind: 'SINGLE', source: { phase: 0, first: 9, last: 16 } },
    ]);
    expect(tournamentOverlaps(tournamentFlow(disjoint, 32))).toEqual([]);
    const crossed = readTournamentPhases([
      { kind: 'GROUPS' },
      { kind: 'SINGLE', source: { phase: 0, first: 1, last: 8 } },
      { kind: 'SINGLE', source: { phase: 0, first: 5, last: 12 } },
    ]);
    expect(tournamentOverlaps(tournamentFlow(crossed, 32))).toEqual([2]);
    expect(tournamentOverlaps(tournamentFlow(crossed, 4))).toEqual([]);
  });
});

describe('schéma en briques', () => {
  test('une colonne par profondeur, les briques près de celle qui les alimente', () => {
    const phases = readTournamentPhases([
      { kind: 'GROUPS', source: { phase: null, first: 1, last: 16 } },
      { kind: 'GROUPS', source: { phase: null, first: 17, last: 32 } },
      { kind: 'SINGLE', source: { phase: 1, first: 1, last: 4 } },
      { kind: 'SINGLE', source: { phase: 0, first: 1, last: 4 } },
    ]);
    expect(tournamentGraph(phases)).toEqual({
      entrants: { column: 0, row: 0 },
      phases: [{ column: 1, row: 0 }, { column: 1, row: 1 }, { column: 2, row: 1 }, { column: 2, row: 0 }],
      columns: 3,
      rows: 2,
    });
  });

  test('Or et Argent côte à côte sous les poules', () => {
    const phases = readTournamentPhases([
      { kind: 'GROUPS' },
      { kind: 'SINGLE', source: { phase: 0, first: 1, last: 8 } },
      { kind: 'SINGLE', source: { phase: 0, first: 9, last: 16 } },
    ]);
    expect(tournamentGraph(phases).phases).toEqual([{ column: 1, row: 0 }, { column: 2, row: 0 }, { column: 2, row: 1 }]);
  });

  test('une nouvelle brique prend les places qui suivent celles déjà parties', () => {
    const flow = tournamentFlow(readTournamentPhases([
      { kind: 'GROUPS' },
      { kind: 'SINGLE', source: { phase: 0, first: 1, last: 8 } },
    ]), 32);
    expect(tournamentNextSlice(flow.phases[0])).toEqual({ first: 9, last: 16 });
    expect(tournamentNextSlice(flow.phases[1])).toEqual({ first: 1, last: 4 });
    expect(tournamentNextSlice(flow.entrants)).toEqual({ first: 33, last: 40 });
  });
});

describe('choix du +', () => {
  const node = (plays: number, routes: Array<{ to: number; first: number; last: number }> = []) => ({ plays, base: 0, routes, stops: [] });

  test('les premiers, la suite du classement, ou tout le monde', () => {
    expect(tournamentBranchChoices(node(32, [{ to: 1, first: 1, last: 8 }]))).toEqual([
      { id: 'top', first: 1, last: 8 },
      { id: 'next', first: 9, last: 16 },
      { id: 'all', first: 1, last: 32 },
    ]);
  });

  test('jamais de tranche vide ni de doublon', () => {
    expect(tournamentBranchChoices(node(8, [{ to: 0, first: 1, last: 8 }]))).toEqual([
      { id: 'top', first: 1, last: 4 },
      { id: 'all', first: 1, last: 8 },
    ]);
    expect(tournamentBranchChoices(node(3))).toEqual([{ id: 'all', first: 1, last: 3 }]);
    expect(tournamentBranchChoices(node(1))).toEqual([]);
  });
});
