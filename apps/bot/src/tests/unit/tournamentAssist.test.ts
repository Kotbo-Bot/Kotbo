import { describe, expect, test } from 'bun:test';
import {
  buildTournament,
  readTournamentPhases,
  recommendTournamentPreset,
  sampleTournamentEntrants,
  tournamentFlow,
  tournamentSuggestions,
  tournamentSummary,
  tunedTournamentPreset,
} from '@kotbo/shared';

const sample = (n: number) => sampleTournamentEntrants(n, (i) => `Joueur ${i}`);
const tuned = (id: Parameters<typeof tunedTournamentPreset>[0], players: number) => readTournamentPhases(tunedTournamentPreset(id, players));

describe('formats ajustés au nombre de joueurs', () => {
  test('poules de 4 environ, deux qualifiés par poule', () => {
    const phases = tuned('groups', 32);
    expect(phases.map((p) => p.kind === 'GROUPS' ? p.groupCount : p.source)).toEqual([8, { phase: 0, first: 1, last: 16 }]);
    expect(tuned('groups', 16).map((p) => p.kind === 'GROUPS' ? p.groupCount : p.source.last)).toEqual([4, 8]);
    expect(tuned('groups', 6).map((p) => p.kind === 'GROUPS' ? p.groupCount : p.source.last)).toEqual([1, 4]);
  });

  test('Or et Argent prennent chacun la moitié haute puis la suivante', () => {
    expect(tuned('gold_silver', 16).slice(1).map((p) => [p.source.first, p.source.last])).toEqual([[1, 8], [9, 16]]);
  });

  test('suisse : top 8, ou top 4 sous 16 joueurs', () => {
    expect(tuned('swiss', 40)[1].source.last).toBe(8);
    expect(tuned('swiss', 10)[1].source.last).toBe(4);
  });

  test('les autres formats ne changent pas', () => {
    expect(tuned('single', 50).map((p) => p.kind)).toEqual(['SINGLE']);
    expect(tuned('heats', 50)[0]).toMatchObject({ kind: 'HEATS', lobbySize: 8, keep: 4 });
  });
});

describe('aide au choix', () => {
  test('parties à plusieurs : aux points si tout le monde rejoue, sinon salons éliminatoires', () => {
    expect(recommendTournamentPreset({ players: 40, style: 'ffa', everyoneSeveral: true })).toBe('points');
    expect(recommendTournamentPreset({ players: 40, style: 'ffa', everyoneSeveral: false })).toBe('heats');
  });

  test('duels : élimination directe, ou selon la taille quand tout le monde rejoue', () => {
    expect(recommendTournamentPreset({ players: 40, style: 'duel', everyoneSeveral: false })).toBe('single');
    expect(recommendTournamentPreset({ players: 12, style: 'duel', everyoneSeveral: true })).toBe('double');
    expect(recommendTournamentPreset({ players: 48, style: 'duel', everyoneSeveral: true })).toBe('groups');
    expect(recommendTournamentPreset({ players: 100, style: 'duel', everyoneSeveral: true })).toBe('swiss');
  });
});

describe('résumé en clair', () => {
  test('nombre de matchs et tours au plus pour un joueur', () => {
    const single = readTournamentPhases([{ kind: 'SINGLE' }]);
    expect(tournamentSummary(buildTournament(single, sample(8), []))).toEqual({ matches: 7, rounds: 3 });

    const roundRobin = readTournamentPhases([{ kind: 'GROUPS', groupCount: 1 }]);
    expect(tournamentSummary(buildTournament(roundRobin, sample(4), []))).toEqual({ matches: 6, rounds: 3 });

    const groups = tuned('groups', 16);
    expect(tournamentSummary(buildTournament(groups, sample(16), []))).toEqual({ matches: 24 + 7, rounds: 3 + 3 });
  });

  test('les exemptions ne comptent pas comme des matchs', () => {
    const single = readTournamentPhases([{ kind: 'SINGLE' }]);
    expect(tournamentSummary(buildTournament(single, sample(6), [])).matches).toBe(5);
  });

  test('deux tableaux en parallèle : le plus long chemin compte', () => {
    const board = buildTournament(tuned('gold_silver', 16), sample(16), []);
    expect(tournamentSummary(board)).toEqual({ matches: 24 + 7 + 7, rounds: 6 });
  });
});

describe('corrections proposées', () => {
  const suggest = (raw: unknown[], players: number) => {
    const phases = readTournamentPhases(raw);
    return tournamentSuggestions(phases, tournamentFlow(phases, players));
  };

  test('des qualifiés qui ne tombent pas juste sur les poules', () => {
    expect(suggest([{ kind: 'GROUPS', groupCount: 4 }, { kind: 'SINGLE', source: { phase: 0, first: 1, last: 6 } }], 32))
      .toEqual([{ kind: 'uneven_groups', phase: 1, count: 6, groups: 4, last: 8 }]);
  });

  test('un arbre avec des exemptions : la puissance de 2 la plus proche que la source permet', () => {
    expect(suggest([{ kind: 'GROUPS', groupCount: 4 }, { kind: 'SINGLE', source: { phase: 0, first: 1, last: 12 } }], 32))
      .toEqual([{ kind: 'bracket_byes', phase: 1, count: 12, byes: 4, last: 16 }]);
    expect(suggest([{ kind: 'GROUPS', groupCount: 4 }, { kind: 'SINGLE', source: { phase: 0, first: 1, last: 12 } }], 12))
      .toEqual([{ kind: 'bracket_byes', phase: 1, count: 12, byes: 4, last: 8 }]);
  });

  test('une brique sans joueur', () => {
    expect(suggest([{ kind: 'SINGLE' }, { kind: 'SINGLE', source: { phase: 0, first: 13, last: 16 } }], 12))
      .toEqual([{ kind: 'empty', phase: 1 }]);
  });

  test('rien à redire sur un format bien réglé, ni sur des inscrits en nombre impair', () => {
    expect(suggest([{ kind: 'GROUPS', groupCount: 4 }, { kind: 'SINGLE', source: { phase: 0, first: 1, last: 8 } }], 32)).toEqual([]);
    expect(suggest([{ kind: 'SINGLE' }], 13)).toEqual([]);
  });
});
