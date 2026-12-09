import { describe, expect, test } from 'bun:test';
import { TOURNAMENT_PREVIEW_MAX, TOURNAMENT_PRESETS, readTournamentPhases, sampleTournamentEntrants, tournamentPresetOf } from '@kotbo/shared';

describe('formats prêts à l emploi', () => {
  test('huit formats, dont des schémas à plusieurs tableaux', () => {
    expect(TOURNAMENT_PRESETS.map((preset) => preset.id)).toEqual(['single', 'double', 'groups', 'swiss', 'points', 'heats', 'gold_silver', 'consolation']);
    expect(TOURNAMENT_PRESETS.map((preset) => preset.phases.map((phase) => phase.kind))).toEqual([
      ['SINGLE'], ['DOUBLE'], ['GROUPS', 'SINGLE'], ['SWISS', 'SINGLE'], ['POINTS'], ['HEATS'], ['GROUPS', 'SINGLE', 'SINGLE'], ['SINGLE', 'SINGLE'],
    ]);
  });

  test('Or et Argent puisent deux tranches des poules, la consolante les perdants des quarts', () => {
    const sources = (id: string) => readTournamentPhases(TOURNAMENT_PRESETS.find((preset) => preset.id === id)!.phases).map((phase) => phase.source);
    expect(sources('gold_silver').slice(1)).toEqual([{ phase: 0, first: 1, last: 8 }, { phase: 0, first: 9, last: 16 }]);
    expect(sources('consolation')[1]).toEqual({ phase: 0, first: 5, last: 8 });
  });

  test('chaque format se reconnaît une fois appliqué', () => {
    for (const preset of TOURNAMENT_PRESETS) {
      expect(tournamentPresetOf(readTournamentPhases(preset.phases))).toBe(preset.id);
    }
  });

  test('un nouveau tournoi part d une élimination directe', () => {
    expect(tournamentPresetOf(readTournamentPhases(undefined))).toBe('single');
  });

  test('régler une phase garde le format, en changer la suite le quitte', () => {
    expect(tournamentPresetOf(readTournamentPhases([{ kind: 'GROUPS', groupCount: 2, advance: 4, name: 'Poules' }, { kind: 'SINGLE', bestOf: 5 }]))).toBe('groups');
    expect(tournamentPresetOf(readTournamentPhases([{ kind: 'GROUPS', advance: 4 }, { kind: 'DOUBLE' }]))).toBeNull();
    expect(tournamentPresetOf(readTournamentPhases([{ kind: 'SINGLE', advance: 4 }, { kind: 'SINGLE' }]))).toBeNull();
    expect(tournamentPresetOf(readTournamentPhases([{ kind: 'GROUPS' }]))).toBeNull();
    expect(tournamentPresetOf([])).toBeNull();
  });
});

describe('joueurs fictifs de l aperçu', () => {
  const label = (n: number) => `Joueur ${n}`;

  test('autant de places que demandé, têtes de série de 1 à n', () => {
    expect(sampleTournamentEntrants(4, label)).toEqual([
      { id: 'sample-1', name: 'Joueur 1', seed: 1 },
      { id: 'sample-2', name: 'Joueur 2', seed: 2 },
      { id: 'sample-3', name: 'Joueur 3', seed: 3 },
      { id: 'sample-4', name: 'Joueur 4', seed: 4 },
    ]);
  });

  test('borné entre 2 et le plafond de l aperçu, arrondi', () => {
    expect(sampleTournamentEntrants(0, label)).toHaveLength(2);
    expect(sampleTournamentEntrants(Number.NaN, label)).toHaveLength(2);
    expect(sampleTournamentEntrants(5.6, label)).toHaveLength(6);
    expect(sampleTournamentEntrants(10_000, label)).toHaveLength(TOURNAMENT_PREVIEW_MAX);
  });
});
