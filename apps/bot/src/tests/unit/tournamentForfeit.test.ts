import { describe, expect, test } from 'bun:test';
import {
  buildTournament,
  defaultHeatPlaces,
  heatPlacesForMatch,
  memberMatchState,
  readTournamentPhases,
  tournamentMatchesToPlay,
  tournamentVoteResult,
  type StoredTournamentResult,
  type TournamentEntrant,
} from '@kotbo/shared';

/** n joueurs, dont ceux de `out` ont déclaré forfait. */
const players = (n: number, ...out: number[]): TournamentEntrant[] =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Joueur ${i + 1}`, seed: i + 1, ...(out.includes(i + 1) ? { withdrawn: true } : {}) }));

const board = (phases: unknown, entrants: TournamentEntrant[], results: StoredTournamentResult[] = []) =>
  buildTournament(readTournamentPhases(phases), entrants, results);

const matches = (view: ReturnType<typeof board>) => view.phases.flatMap((phase) => phase.stages.flatMap((stage) => stage.rounds.flat()));

describe('forfait en duel', () => {
  test('l adversaire passe, sans score inventé', () => {
    const [first] = matches(board([{ kind: 'SINGLE' }], players(4, 1)));
    expect(first).toMatchObject({ status: 'done', winner: 1, scores: null, forfeit: true });
  });

  test('les matchs suivants se règlent aussi tout seuls', () => {
    // e1 a gagné sa demi-finale, puis abandonne avant la finale.
    const semi = { phase: 0, stage: 'W', round: 1, position: 0, entrantIds: ['e1', 'e4'], scores: [1, 0] };
    const other = { phase: 0, stage: 'W', round: 1, position: 1, entrantIds: ['e2', 'e3'], scores: [1, 0] };
    const view = board([{ kind: 'SINGLE' }], players(4, 1), [semi, other]);
    expect(matches(view)[0]).toMatchObject({ winner: 0, scores: [1, 0] });
    expect(matches(view)[0].forfeit).toBeUndefined();
    expect(view.champion?.id).toBe('e2');
    expect(view.complete).toBe(true);
  });

  test('un vrai résultat saisi l emporte sur le forfait', () => {
    const result = { phase: 0, stage: 'W', round: 1, position: 0, entrantIds: ['e1', 'e2'], scores: [1, 0] };
    expect(board([{ kind: 'SINGLE' }], players(2, 1), [result]).champion?.id).toBe('e1');
  });

  test('double forfait : la meilleure tête de série avance, le tableau ne se bloque pas', () => {
    const view = board([{ kind: 'SINGLE' }], players(4, 1, 4));
    expect(matches(view)[0]).toMatchObject({ status: 'done', winner: 0, forfeit: true });
    expect(tournamentMatchesToPlay(view)).toHaveLength(1);
  });

  test('poules : une victoire pour chaque adversaire, aucune manche', () => {
    const view = board([{ kind: 'GROUPS', groupCount: 1 }], players(3, 3));
    expect(tournamentMatchesToPlay(view)).toHaveLength(1);
    const table = view.phases[0].stages[0].table!;
    expect(table.find((row) => row.entrant.id === 'e3')).toMatchObject({ played: 2, wins: 0, losses: 2, setsWon: 0, setsLost: 0 });
    expect(table.find((row) => row.entrant.id === 'e1')).toMatchObject({ wins: 1, setsWon: 0 });
  });

  test('tous les formats à duels vont au bout quand il ne reste qu un joueur', () => {
    for (const phases of [[{ kind: 'SINGLE', thirdPlace: true }], [{ kind: 'DOUBLE', grandFinalReset: true }], [{ kind: 'SWISS' }], [{ kind: 'GROUPS', groupCount: 2 }, { kind: 'SINGLE' }]]) {
      const view = board(phases, players(8, 2, 3, 4, 5, 6, 7, 8));
      expect(view.complete).toBe(true);
      expect(view.champion?.id).toBe('e1');
    }
  });

  test('le joueur forfait n a plus de match', () => {
    expect(memberMatchState(board([{ kind: 'SINGLE' }], players(4, 1)), 'e1')).toEqual({ status: 'withdrawn' });
  });
});

describe('forfait dans un salon', () => {
  const heats = [{ kind: 'HEATS', lobbySize: 4, keep: 2 }];

  test('la manche reste à saisir tant que deux joueurs la jouent', () => {
    const [heat] = tournamentMatchesToPlay(board(heats, players(4, 1)));
    expect(heat.status).toBe('ready');
    expect(defaultHeatPlaces(heat)[heat.slots.findIndex((slot) => slot?.id === 'e1')]).toBe(4);
  });

  test('un seul joueur présent gagne sans jouer', () => {
    const view = board(heats, players(4, 1, 2, 3));
    expect(view.champion?.id).toBe('e4');
    expect(matches(view)[0].forfeit).toBe(true);
  });

  test('saisie pas à pas : les forfaits prennent les dernières places', () => {
    const [heat] = tournamentMatchesToPlay(board(heats, players(4, 1)));
    const slot = (id: string) => heat.slots.findIndex((s) => s?.id === id);
    expect(heatPlacesForMatch(heat, [slot('e3')])).toBeNull();
    const places = heatPlacesForMatch(heat, [slot('e3'), slot('e2')])!;
    expect([places[slot('e3')], places[slot('e2')], places[slot('e4')], places[slot('e1')]]).toEqual([1, 2, 3, 4]);
    expect(heatPlacesForMatch(heat, [0, 0])).toBeNull();
    expect(heatPlacesForMatch(heat, [9])).toBeNull();
  });

  test('vote : un forfait ne gagne pas, même avec des voix', () => {
    const [heat] = tournamentMatchesToPlay(board(heats, players(4, 1)));
    const out = heat.slots.findIndex((slot) => slot?.id === 'e1');
    const { input } = tournamentVoteResult(heat, heat.slots.map((_, i) => (i === out ? 10 : 1)), () => 0);
    expect('places' in input && input.places[out]).toBe(4);
  });
});
