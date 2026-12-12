/**
 * Formats prêts à l'emploi de l'éditeur : un clic remplit les phases, qui restent
 * réglables ensuite. Les phases passent par `readTournamentPhases`, qui complète le reste.
 */
import { readTournamentPhases } from './phases.js';
import type { TournamentEntrant, TournamentPhase, TournamentPhaseKind } from './types.js';

export type TournamentPresetId = 'single' | 'double' | 'groups' | 'swiss' | 'points' | 'heats' | 'gold_silver' | 'consolation';

export const TOURNAMENT_PRESETS: ReadonlyArray<{
  id: TournamentPresetId;
  phases: ReadonlyArray<Partial<TournamentPhase> & { kind: TournamentPhaseKind }>;
}> = [
  { id: 'single', phases: [{ kind: 'SINGLE' }] },
  { id: 'double', phases: [{ kind: 'DOUBLE' }] },
  { id: 'groups', phases: [{ kind: 'GROUPS', groupCount: 4 }, { kind: 'SINGLE', source: { phase: 0, first: 1, last: 8 } }] },
  { id: 'swiss', phases: [{ kind: 'SWISS' }, { kind: 'SINGLE', bestOf: 3, source: { phase: 0, first: 1, last: 8 } }] },
  { id: 'points', phases: [{ kind: 'POINTS' }] },
  { id: 'heats', phases: [{ kind: 'HEATS' }] },
  {
    id: 'gold_silver',
    phases: [
      { kind: 'GROUPS', groupCount: 4 },
      { kind: 'SINGLE', source: { phase: 0, first: 1, last: 8 } },
      { kind: 'SINGLE', source: { phase: 0, first: 9, last: 16 } },
    ],
  },
  { id: 'consolation', phases: [{ kind: 'SINGLE' }, { kind: 'SINGLE', source: { phase: 0, first: 5, last: 8 } }] },
];

/** Forme du schéma : format de chaque phase, d'où elle puise, et si elle prend le haut du classement. */
const sequence = (phases: ReadonlyArray<Pick<TournamentPhase, 'kind' | 'source'>>) =>
  phases.map((phase) => `${phase.kind}<${phase.source.phase ?? '*'}${phase.source.first === 1 ? '' : '+'}`).join('>');

/**
 * Le format dont les phases ont encore la même forme, ou null. Régler une phase (BO,
 * poules, taille d'une tranche) garde le format ; ajouter, retirer ou changer une phase,
 * ou la faire puiser ailleurs, le quitte.
 */
export function tournamentPresetOf(phases: ReadonlyArray<Pick<TournamentPhase, 'kind' | 'source'>>): TournamentPresetId | null {
  const current = sequence(phases);
  return TOURNAMENT_PRESETS.find((preset) => sequence(readTournamentPhases(preset.phases)) === current)?.id ?? null;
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

type RawPhase = Partial<TournamentPhase> & { kind: TournamentPhaseKind };

/** Poules d'environ 4 joueurs, en nombre puissance de 2 pour que l'arbre qui suit tombe juste. */
function groupPlan(players: number) {
  const groups = Math.min(32, 2 ** Math.floor(Math.log2(Math.max(players, 4) / 4)));
  return { groups, qualified: groups === 1 ? 4 : groups * 2 };
}

/** Un format prêt à l'emploi réglé pour `players` joueurs : poules, tranches et qualifiés tombent juste. */
export function tunedTournamentPreset(id: TournamentPresetId, players: number): RawPhase[] {
  const preset = TOURNAMENT_PRESETS.find((p) => p.id === id)!;
  const { groups, qualified } = groupPlan(players);
  switch (id) {
    case 'groups':
      return [{ kind: 'GROUPS', groupCount: groups }, { kind: 'SINGLE', source: { phase: 0, first: 1, last: qualified } }];
    case 'gold_silver':
      return [
        { kind: 'GROUPS', groupCount: groups },
        { kind: 'SINGLE', source: { phase: 0, first: 1, last: qualified } },
        { kind: 'SINGLE', source: { phase: 0, first: qualified + 1, last: qualified * 2 } },
      ];
    case 'swiss':
      return [{ kind: 'SWISS' }, { kind: 'SINGLE', bestOf: 3, source: { phase: 0, first: 1, last: players >= 16 ? 8 : 4 } }];
    default:
      return preset.phases.map((phase) => ({ ...phase }));
  }
}

export type TournamentGuideAnswers = {
  players: number;
  /** Des duels (1 contre 1, équipe contre équipe) ou des parties à plusieurs. */
  style: 'duel' | 'ffa';
  /** Tout le monde doit-il jouer plusieurs matchs, même après une défaite ? */
  everyoneSeveral: boolean;
};

/** Le format conseillé par l'aide au choix. */
export function recommendTournamentPreset({ players, style, everyoneSeveral }: TournamentGuideAnswers): TournamentPresetId {
  if (style === 'ffa') return everyoneSeveral ? 'points' : 'heats';
  if (!everyoneSeveral) return 'single';
  if (players <= 16) return 'double';
  return players <= 64 ? 'groups' : 'swiss';
}
