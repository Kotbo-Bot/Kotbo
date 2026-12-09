/**
 * Formats prêts à l'emploi de l'éditeur : un clic remplit les phases, qui restent
 * réglables ensuite. Les phases passent par `readTournamentPhases`, qui complète le reste.
 */
import type { TournamentPhase, TournamentPhaseKind } from './types.js';

export type TournamentPresetId = 'single' | 'double' | 'groups' | 'swiss' | 'points';

export const TOURNAMENT_PRESETS: ReadonlyArray<{
  id: TournamentPresetId;
  phases: ReadonlyArray<Partial<TournamentPhase> & { kind: TournamentPhaseKind }>;
}> = [
  { id: 'single', phases: [{ kind: 'SINGLE' }] },
  { id: 'double', phases: [{ kind: 'DOUBLE' }] },
  { id: 'groups', phases: [{ kind: 'GROUPS', groupCount: 4, advance: 8 }, { kind: 'SINGLE' }] },
  { id: 'swiss', phases: [{ kind: 'SWISS', advance: 8 }, { kind: 'SINGLE', bestOf: 3 }] },
  { id: 'points', phases: [{ kind: 'POINTS' }] },
];

const sequence = (phases: ReadonlyArray<Pick<TournamentPhase, 'kind'>>) => phases.map((phase) => phase.kind).join('>');

/**
 * Le format dont les phases ont encore la même suite de formats, ou null. Régler une
 * phase (BO, poules, qualifiés) garde le format ; ajouter, retirer ou changer une phase le quitte.
 */
export function tournamentPresetOf(phases: ReadonlyArray<Pick<TournamentPhase, 'kind'>>): TournamentPresetId | null {
  const current = sequence(phases);
  return TOURNAMENT_PRESETS.find((preset) => sequence(preset.phases) === current)?.id ?? null;
}
