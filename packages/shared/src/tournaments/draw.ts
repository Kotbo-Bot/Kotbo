/**
 * Tirage au sort en direct : l'ordre est tiré d'un coup au lancement, puis révélé nom par
 * nom. Tout se déduit de l'heure : la page publique, Discord et le dashboard montrent le
 * même nom au même moment, et un redémarrage du bot ne change rien.
 *
 * Tant qu'un nom n'est pas sorti, il ne quitte pas le serveur : le tableau porte une place
 * anonyme à la sienne.
 */
import type { TournamentBoard, TournamentEntrant, TournamentPhase } from './types.js';

/** Entre le lancement et le premier nom, le temps que les pages ouvertes se relisent. */
export const TOURNAMENT_DRAW_LEAD_MS = 20_000;
const STEP_MAX_MS = 4_000;
const STEP_MIN_MS = 250;
const TARGET_MS = 180_000;

export type TournamentDrawState = {
  startsAt: string;
  stepMs: number;
  total: number;
  /** Noms déjà sortis : les têtes de série 1 à `revealed`. */
  revealed: number;
};

/** Temps entre deux noms : lent pour un petit tirage, resserré pour qu'un grand tienne en trois minutes environ. */
export const tournamentDrawStepMs = (total: number): number =>
  Math.round(Math.min(STEP_MAX_MS, Math.max(STEP_MIN_MS, TARGET_MS / Math.max(total, 1))));

/** Où en est le tirage, ou null s'il n'y en a pas ou qu'il est fini (le dernier nom reste affiché un pas). */
export function tournamentDrawState(input: { drawStartsAt: Date | null; drawStepMs: number; total: number; now: Date }): TournamentDrawState | null {
  const { drawStartsAt, drawStepMs, total, now } = input;
  if (!drawStartsAt || drawStepMs <= 0) return null;
  const steps = Math.floor((now.getTime() - drawStartsAt.getTime()) / drawStepMs);
  if (steps > total) return null;
  return { startsAt: drawStartsAt.toISOString(), stepMs: drawStepMs, total, revealed: Math.max(0, steps) };
}

/** Au-delà de deux secondes, la limite par adresse de la page publique ne gêne pas. */
const POLL_MIN_MS = 2_000;
const POLL_MAX_MS = 25_000;
/** Le cache de la page publique garde une réponse une seconde au plus. */
const POLL_MARGIN_MS = 500;

/** Dans combien de temps une page ouverte se relit : au prochain nom, bornes comprises. */
export function tournamentDrawPollMs(draw: TournamentDrawState, now: Date): number {
  const next = Date.parse(draw.startsAt) + (draw.revealed + 1) * draw.stepMs + POLL_MARGIN_MS - now.getTime();
  return Math.min(POLL_MAX_MS, Math.max(POLL_MIN_MS, next));
}

/** Les participants du moteur, triés par tête de série, ceux pas encore sortis rendus anonymes. */
export const maskTournamentDraw = (entrants: TournamentEntrant[], revealed: number): TournamentEntrant[] =>
  entrants.map((entrant, i) => (i < revealed ? entrant : { id: `?draw-${entrant.seed}`, name: '?', seed: entrant.seed, placeholder: true }));

/** Aucun match ne se joue pendant le tirage, même entre deux noms déjà sortis. */
export function holdTournamentMatches(board: TournamentBoard): TournamentBoard {
  for (const match of board.phases.flatMap((phase) => phase.stages.flatMap((stage) => stage.rounds.flat()))) {
    if (match.status === 'ready') match.status = 'waiting';
  }
  return board;
}

/** Des affiches choisies à la main pour les inscrits : il n'y a plus rien à tirer au sort. */
export const tournamentHasManualDraw = (phases: TournamentPhase[]): boolean =>
  phases.some((phase) => phase.source.phase === null && phase.layout !== null);
