import { isPlacePermutation } from './context.js';
import { winsNeeded } from './seeding.js';
import type { TournamentMatch } from './types.js';

export type TournamentResultError = 'tournament_match_not_playable' | 'tournament_invalid_score' | 'tournament_invalid_places';

const toInts = (value: unknown): number[] | null =>
  Array.isArray(value) && value.every((n) => Number.isInteger(n)) ? (value as number[]) : null;

/**
 * Vérifie un résultat saisi par le staff. Duel : manches gagnées par chacun,
 * le vainqueur atteint juste le nombre nécessaire. Manche à points : la place
 * de chaque participant, dans l'ordre du match.
 */
export function normalizeTournamentResult(
  match: TournamentMatch,
  input: { scores?: unknown; places?: unknown },
): { error: TournamentResultError } | { scores: number[] } {
  if (match.status !== 'ready' && match.status !== 'done') return { error: 'tournament_match_not_playable' };

  if (match.kind === 'heat') {
    const places = toInts(input.places);
    return places && isPlacePermutation(places, match.slots.length) ? { scores: [...places] } : { error: 'tournament_invalid_places' };
  }

  const scores = toInts(input.scores);
  const need = winsNeeded(match.bestOf);
  if (!scores || scores.length !== 2) return { error: 'tournament_invalid_score' };
  const [a, b] = scores;
  const valid = a >= 0 && b >= 0 && Math.max(a, b) === need && Math.min(a, b) < need;
  return valid ? { scores: [a, b] } : { error: 'tournament_invalid_score' };
}
