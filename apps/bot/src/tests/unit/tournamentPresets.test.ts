import { describe, expect, test } from 'bun:test';
import { TOURNAMENT_PRESETS, readTournamentPhases, tournamentPresetOf } from '@kotbo/shared';

describe('formats prêts à l emploi', () => {
  test('cinq formats, dont deux qui enchaînent une phase puis un arbre', () => {
    expect(TOURNAMENT_PRESETS.map((preset) => preset.id)).toEqual(['single', 'double', 'groups', 'swiss', 'points']);
    expect(TOURNAMENT_PRESETS.map((preset) => preset.phases.map((phase) => phase.kind))).toEqual([
      ['SINGLE'], ['DOUBLE'], ['GROUPS', 'SINGLE'], ['SWISS', 'SINGLE'], ['POINTS'],
    ]);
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
