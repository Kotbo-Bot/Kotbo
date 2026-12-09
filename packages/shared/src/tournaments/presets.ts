/**
 * Formats prêts à l'emploi de l'éditeur : un clic remplit les phases, qui restent
 * réglables ensuite. Les phases passent par `readTournamentPhases`, qui complète le reste.
 */
import type { TournamentEntrant, TournamentPhase, TournamentPhaseKind } from './types.js';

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

/** Plafond de l'aperçu de l'éditeur : au-delà, le tableau ne se lit plus d'un coup d'oeil. */
export const TOURNAMENT_PREVIEW_MAX = 64;

/**
 * Joueurs fictifs pour voir un format avant les inscriptions, numérotés comme leurs
 * têtes de série. `label` donne le nom affiché (traduit par l'appelant).
 */
export function sampleTournamentEntrants(count: number, label: (n: number) => string): TournamentEntrant[] {
  const n = Number.isFinite(count) ? Math.min(Math.max(Math.round(count), 2), TOURNAMENT_PREVIEW_MAX) : 2;
  return Array.from({ length: n }, (_, i) => ({ id: `sample-${i + 1}`, name: label(i + 1), seed: i + 1 }));
}
