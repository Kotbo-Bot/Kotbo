import { describe, expect, test } from 'bun:test';
import {
  buildTournament,
  findTournamentMatch,
  normalizeTournamentResult,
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

/** Numéro d'origine du joueur (u7 → 7), stable d'une phase à l'autre. */
const origin = (entrant: TournamentEntrant | null) => Number(entrant?.id.slice(1));

const resultKey = (r: Pick<StoredTournamentResult, 'phase' | 'stage' | 'round' | 'position'>) => `${r.phase}:${r.stage}:${r.round}:${r.position}`;

/** Le meilleur joueur d'origine gagne toujours : duel sur le score minimal, manche à points dans l'ordre. */
function outcomeFor(match: TournamentMatch): StoredTournamentResult {
  const ids = match.slots.map((s) => s!.id);
  const base = { phase: match.phase, stage: match.stage, round: match.round, position: match.position, entrantIds: ids };
  if (match.kind === 'heat') {
    const ranking = [...match.slots].sort((a, b) => origin(a) - origin(b));
    return { ...base, scores: match.slots.map((s) => ranking.indexOf(s) + 1) };
  }
  const oneWins = origin(match.slots[0]) < origin(match.slots[1]);
  const need = winsNeeded(match.bestOf);
  return { ...base, scores: oneWins ? [need, 0] : [0, need] };
}

const allMatches = (board: TournamentBoard) => board.phases.flatMap((p) => p.stages.flatMap((s) => s.rounds.flat()));

function playAll(phases: TournamentPhase[], entrants: TournamentEntrant[], start: StoredTournamentResult[] = []) {
  const results = new Map(start.map((r) => [resultKey(r), r]));
  for (let guard = 0; guard < 300; guard++) {
    const board = buildTournament(phases, entrants, [...results.values()]);
    const ready = allMatches(board).filter((m) => m.status === 'ready');
    if (!ready.length) return { board, results: [...results.values()] };
    for (const m of ready) results.set(resultKey(m), outcomeFor(m));
  }
  throw new Error('tournoi sans fin');
}

const placements = (board: TournamentBoard) => Object.fromEntries(board.standings.map((r) => [origin(r.entrant), r.placement]));

describe('réglages des phases', () => {
  test('sans réglage : une élimination directe en BO1', () => {
    expect(readTournamentPhases(undefined)).toEqual([
      { kind: 'SINGLE', name: '', bestOf: 1, source: { phase: null, first: 1, last: 256 }, layout: null, finalBestOf: null, thirdPlace: false },
    ]);
  });

  test('ancien réglage : au moins 2 qualifiés pour la phase suivante', () => {
    const phases = readTournamentPhases([
      { kind: 'GROUPS', groupCount: 2, advance: 1 },
      { kind: 'SINGLE', advance: 9 },
    ]);
    expect(phases[1].source).toEqual({ phase: 0, first: 1, last: 2 });
  });

  test('type inconnu, BO interdit et phases en trop sont corrigés', () => {
    const phases = readTournamentPhases(Array.from({ length: 10 }, () => ({ kind: 'NOPE', bestOf: 4 })));
    expect(phases).toHaveLength(8);
    expect(phases.every((p) => p.kind === 'SINGLE' && p.bestOf === 1)).toBe(true);
  });

  test('barème de points : entiers positifs seulement, sinon celui par défaut', () => {
    const [phase] = readTournamentPhases([{ kind: 'POINTS', points: [12, 'x', -3, 8] }]);
    expect(phase.kind === 'POINTS' && phase.points).toEqual([12, 8]);
    const [fallback] = readTournamentPhases([{ kind: 'POINTS', points: 'rien' }]);
    expect(fallback.kind === 'POINTS' && fallback.points.length).toBeGreaterThan(0);
  });
});

describe('élimination', () => {
  test('directe à 8 jouée jusqu au bout : demi-finalistes 3es ex aequo', () => {
    const { board } = playAll(readTournamentPhases([{ kind: 'SINGLE' }]), players(8));
    expect(board.complete).toBe(true);
    expect(origin(board.champion)).toBe(1);
    expect(placements(board)).toEqual({ 1: 1, 2: 2, 3: 3, 4: 3, 5: 5, 6: 5, 7: 5, 8: 5 });
  });

  test('directe à 5 : les 3 meilleures têtes de série sont exemptées', () => {
    const board = buildTournament(readTournamentPhases([{ kind: 'SINGLE' }]), players(5), []);
    const first = board.phases[0].stages[0].rounds[0];
    expect(first.filter((m) => m.status === 'bye')).toHaveLength(3);
    expect(first.filter((m) => m.status === 'ready').map((m) => m.slots.map(origin))).toEqual([[4, 5]]);
  });

  test('double à 8 : arbre des perdants et grande finale', () => {
    const { board } = playAll(readTournamentPhases([{ kind: 'DOUBLE' }]), players(8));
    expect(board.phases[0].stages.map((s) => [s.id, s.rounds.length])).toEqual([['W', 3], ['L', 4], ['GF', 1]]);
    expect(origin(board.champion)).toBe(1);
    expect(placements(board)[2]).toBe(2);
    expect(placements(board)[3]).toBe(3);
  });

  test('corriger un résultat en amont rend la suite caduque', () => {
    const phases = readTournamentPhases([{ kind: 'SINGLE' }]);
    const { results } = playAll(phases, players(4));
    const first = results.find((r) => r.round === 1 && r.position === 0)!;
    const corrected = results.map((r) => (r === first ? { ...r, scores: [0, 1] } : r));
    const board = buildTournament(phases, players(4), corrected);
    const final = findTournamentMatch(board, 0, 'W', 2, 0)!;
    expect(final.status).toBe('ready');
    expect(final.slots.map(origin)).toEqual([4, 2]);
    expect(board.champion).toBeNull();
  });
});

describe('poules', () => {
  test('répartition en serpentin et places à égalité entre poules', () => {
    const { board } = playAll(readTournamentPhases([{ kind: 'GROUPS', groupCount: 2 }]), players(8));
    const tables = board.phases[0].stages.map((s) => s.table!.map((row) => origin(row.entrant)));
    expect(tables).toEqual([[1, 4, 5, 8], [2, 3, 6, 7]]);
    expect(placements(board)).toEqual({ 1: 1, 2: 1, 3: 3, 4: 3, 5: 5, 6: 5, 7: 7, 8: 7 });
    expect(board.champion).toBeNull();
  });
});

describe('ronde suisse', () => {
  test('8 joueurs, 3 rondes : pas de revanche, classement au départage', () => {
    const phases = readTournamentPhases([{ kind: 'SWISS', rounds: 3 }]);
    const before = buildTournament(phases, players(8), []);
    expect(before.phases[0].stages[0].rounds[1].every((m) => m.status === 'waiting')).toBe(true);

    const { board } = playAll(phases, players(8));
    const matches = allMatches(board);
    const pairs = matches.map((m) => m.slots.map(origin).sort((a, b) => a - b).join('-'));
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(matches).toHaveLength(12);
    expect(board.phases[0].stages[0].table!.map((row) => origin(row.entrant))).toEqual([1, 2, 3, 5, 4, 6, 7, 8]);
    expect(origin(board.champion)).toBe(1);
  });

  test('nombre impair : l exemption tourne et compte comme une victoire', () => {
    const { board } = playAll(readTournamentPhases([{ kind: 'SWISS', rounds: 3 }]), players(5));
    const byes = board.phases[0].stages[0].rounds.map((round) => origin(round.find((m) => m.status === 'bye')!.slots.find(Boolean)!));
    expect(byes).toEqual([5, 4, 3]);
    const five = board.phases[0].stages[0].table!.find((row) => origin(row.entrant) === 5)!;
    expect(five.wins).toBe(1);
  });

  test('0 ronde = automatique selon le nombre de joueurs', () => {
    const board = buildTournament(readTournamentPhases([{ kind: 'SWISS', rounds: 0 }]), players(16), []);
    expect(board.phases[0].stages[0].rounds).toHaveLength(4);
  });
});

describe('matchs aux points', () => {
  test('salons en serpentin, points cumulés, départage aux premières places', () => {
    const phases = readTournamentPhases([{ kind: 'POINTS', lobbySize: 3, games: 2, points: [10, 7, 5] }]);
    const { board } = playAll(phases, players(6));
    const stage = board.phases[0].stages[0];
    expect(stage.rounds.map((games) => games.map((m) => m.slots.map(origin)))).toEqual([
      [[1, 4, 5], [2, 3, 6]],
      [[1, 4, 5], [2, 3, 6]],
    ]);
    expect(stage.table!.map((row) => [origin(row.entrant), row.points])).toEqual([[1, 20], [2, 20], [3, 14], [4, 14], [5, 10], [6, 10]]);
    expect(placements(board)).toEqual({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6 });
  });
});

describe('phases enchaînées', () => {
  const phases = readTournamentPhases([
    { kind: 'GROUPS', groupCount: 2, advance: 4 },
    { kind: 'SINGLE' },
  ]);

  test('la phase suivante attend, avec les places des futurs qualifiés', () => {
    const board = buildTournament(phases, players(8), []);
    const next = board.phases[1];
    expect(next.known).toBe(false);
    expect(next.entrants.every((e) => e.placeholder)).toBe(true);
    expect(next.stages[0].rounds[0].map((m) => [m.status, ...m.slots.map((s) => s!.seed)])).toEqual([['waiting', 1, 4], ['waiting', 2, 3]]);
  });

  test('les qualifiés sont classés premiers de poule d abord, puis la suite décide', () => {
    const { board } = playAll(phases, players(8));
    expect(board.phases[1].entrants.map(origin)).toEqual([1, 2, 3, 4]);
    expect(origin(board.champion)).toBe(1);
    expect(placements(board)).toEqual({ 1: 1, 2: 2, 3: 3, 4: 3, 5: 5, 6: 5, 7: 7, 8: 7 });
  });
});

describe('affiches choisies à la main', () => {
  test('le premier tour suit les affiches du staff', () => {
    const phases = readTournamentPhases([{ kind: 'SINGLE', layout: [['u1', 'u2'], ['u3', 'u4']] }]);
    const board = buildTournament(phases, players(4), []);
    expect(board.phases[0].layout).toBe('manual');
    expect(board.phases[0].stages[0].rounds[0].map((m) => m.slots.map(origin))).toEqual([[1, 2], [3, 4]]);
  });

  test('des affiches qui ne couvrent pas les inscrits sont ignorées', () => {
    const phases = readTournamentPhases([{ kind: 'SINGLE', layout: [['u1', 'u2'], ['u3', 'u9']] }]);
    const board = buildTournament(phases, players(4), []);
    expect(board.phases[0].layout).toBe('ignored');
    expect(board.phases[0].stages[0].rounds[0].map((m) => m.slots.map(origin))).toEqual([[1, 4], [2, 3]]);
  });

  test('poules composées à la main', () => {
    const phases = readTournamentPhases([{ kind: 'GROUPS', layout: [['u1', 'u2', 'u3'], ['u4', 'u5', 'u6']] }]);
    const board = buildTournament(phases, players(6), []);
    expect(board.phases[0].stages.map((s) => s.table!.map((row) => origin(row.entrant)).sort())).toEqual([[1, 2, 3], [4, 5, 6]]);
  });
});

describe('saisie d un résultat', () => {
  const board = buildTournament(readTournamentPhases([{ kind: 'SINGLE', bestOf: 3 }]), players(2), []);
  const duel = findTournamentMatch(board, 0, 'W', 1, 0)!;

  test('un duel se termine quand un joueur atteint les manches nécessaires', () => {
    expect(normalizeTournamentResult(duel, { scores: [2, 1] })).toEqual({ scores: [2, 1] });
    expect(normalizeTournamentResult(duel, { scores: [1, 0] })).toEqual({ error: 'tournament_invalid_score' });
    expect(normalizeTournamentResult(duel, { scores: [2, 2] })).toEqual({ error: 'tournament_invalid_score' });
  });

  test('une manche à points attend une place distincte par joueur', () => {
    const points = buildTournament(readTournamentPhases([{ kind: 'POINTS', lobbySize: 3 }]), players(3), []);
    const heat = findTournamentMatch(points, 0, 'P', 1, 0)!;
    expect(normalizeTournamentResult(heat, { places: [2, 1, 3] })).toEqual({ scores: [2, 1, 3] });
    expect(normalizeTournamentResult(heat, { places: [1, 1, 3] })).toEqual({ error: 'tournament_invalid_places' });
  });

  test('un match pas encore prêt est refusé', () => {
    const later = buildTournament(readTournamentPhases([{ kind: 'SINGLE' }]), players(4), []);
    expect(normalizeTournamentResult(findTournamentMatch(later, 0, 'W', 2, 0)!, { scores: [1, 0] })).toEqual({ error: 'tournament_match_not_playable' });
  });
});
