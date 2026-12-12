/**
 * Tournoi de votes : au lieu du staff, ce sont les membres qui désignent le gagnant de
 * chaque match, par un vote limité dans le temps. Ici, les réglages, le dépouillement et
 * le choix des votes à ouvrir ; rien de Discord ni de la base.
 */
import { findTournamentMatch, tournamentMatchesToPlay } from './build.js';
import { heatPlacesFromOrder, type TournamentMatchRef } from './report.js';
import { drawOrder, winsNeeded } from './seeding.js';
import type { TournamentBoard, TournamentMatch, TournamentPhase } from './types.js';

/** Durées proposées, en minutes : d'un quart d'heure à trois jours. */
export const TOURNAMENT_VOTE_MINUTES = [15, 30, 60, 180, 360, 720, 1440, 2880, 4320] as const;
export const TOURNAMENT_VOTES_AT_ONCE_MAX = 10;
export const TOURNAMENT_VOTES_AT_ONCE_DEFAULT = 4;
/** Un bouton par participant, quatre lignes de cinq. */
export const TOURNAMENT_VOTE_CHOICES_MAX = 20;

/** 0 : pas de vote, le staff saisit les résultats. */
export function readTournamentVoteMinutes(value: unknown): number {
  const minutes = Number(value);
  return (TOURNAMENT_VOTE_MINUTES as readonly number[]).includes(minutes) ? minutes : 0;
}

export function readTournamentVotesAtOnce(value: unknown): number {
  const count = Number(value);
  return Number.isInteger(count) ? Math.min(Math.max(count, 1), TOURNAMENT_VOTES_AT_ONCE_MAX) : TOURNAMENT_VOTES_AT_ONCE_DEFAULT;
}

/** Vrai si un salon de ces phases a plus de participants qu'un message n'a de boutons. */
export const tournamentVoteLobbyTooBig = (phases: TournamentPhase[]): boolean =>
  phases.some((phase) => (phase.kind === 'POINTS' || phase.kind === 'HEATS') && phase.lobbySize > TOURNAMENT_VOTE_CHOICES_MAX);

/** Voix de chaque place du match, dans son ordre. */
export function tallyTournamentVotes(size: number, choices: number[]): number[] {
  const counts = Array.from({ length: size }, () => 0);
  for (const choice of choices) if (choice in counts) counts[choice]++;
  return counts;
}

/**
 * Résultat à enregistrer d'après les voix. Les égalités se départagent au tirage au sort
 * (`randomIndex` : entier dans [0, max)) ; `drawn` dit si une a compté.
 */
export function tournamentVoteResult(
  match: TournamentMatch,
  counts: number[],
  randomIndex: (max: number) => number,
): { input: { scores: number[] } | { places: number[] }; drawn: boolean } {
  const out = (i: number) => Number(!!match.slots[i]?.withdrawn);
  const order = drawOrder(counts.map((_, i) => i), randomIndex).sort((a, b) => out(a) - out(b) || counts[b] - counts[a]);
  const drawn = new Set(counts).size < counts.length;
  if (match.kind === 'heat') return { input: { places: heatPlacesFromOrder(order.slice(0, -1), counts.length)! }, drawn };
  const need = winsNeeded(match.bestOf);
  return { input: { scores: order[0] === 0 ? [need, 0] : [0, need] }, drawn };
}

type OpenVote = TournamentMatchRef & { entrantIds: string[] };

const samePlayers = (match: TournamentMatch, ids: string[]) =>
  match.slots.length === ids.length && match.slots.every((slot, i) => slot?.id === ids[i]);

/**
 * Accorde les votes ouverts au tableau. `stale` : ceux dont le match a déjà son résultat
 * (`match` donné) ou n'oppose plus les mêmes participants (`match` nul). `toOpen` : les
 * matchs suivants, par numéro, sans dépasser `atOnce` votes ouverts.
 */
export function planTournamentVotes<T extends OpenVote>(
  board: TournamentBoard,
  open: T[],
  atOnce: number,
): { stale: Array<{ vote: T; match: TournamentMatch | null }>; toOpen: TournamentMatch[] } {
  const stale: Array<{ vote: T; match: TournamentMatch | null }> = [];
  const live = new Set<TournamentMatch>();
  for (const vote of open) {
    const found = findTournamentMatch(board, vote.phase, vote.stage, vote.round, vote.position);
    const match = found && samePlayers(found, vote.entrantIds) ? found : null;
    if (match?.status === 'ready') live.add(match);
    else stale.push({ vote, match: match?.status === 'done' ? match : null });
  }
  const toOpen = tournamentMatchesToPlay(board)
    .filter((match) => !live.has(match) && match.slots.length <= TOURNAMENT_VOTE_CHOICES_MAX)
    .slice(0, Math.max(0, atOnce - live.size));
  return { stale, toOpen };
}
