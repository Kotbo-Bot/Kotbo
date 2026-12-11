/**
 * Saisie d'un résultat depuis Discord : ce que les boutons et menus du bot transportent
 * dans leur identifiant (100 caractères au plus), et les scores qu'ils proposent.
 */
import { HEATS_STAGE_ID } from './heats.js';
import { POINTS_STAGE_ID } from './points.js';
import { winsNeeded } from './seeding.js';
import type { TournamentMatch } from './types.js';

export type TournamentMatchRef = { phase: number; stage: string; round: number; position: number };

/** `phase.stage.round.position` : les identifiants d'étape n'ont ni point ni espace. */
export const encodeTournamentMatchRef = (ref: TournamentMatchRef) => `${ref.phase}.${ref.stage}.${ref.round}.${ref.position}`;

const MATCH_REF = /^(\d+)\.([A-Za-z0-9_-]+)\.(\d+)\.(\d+)$/;

export function decodeTournamentMatchRef(text: string): TournamentMatchRef | null {
  const found = MATCH_REF.exec(text);
  if (!found) return null;
  return { phase: Number(found[1]), stage: found[2], round: Number(found[3]), position: Number(found[4]) };
}

/** Scores possibles d'un duel, vainqueur à gauche d'abord : `[manches de A, manches de B]`. */
export function duelScoreChoices(bestOf: number): Array<[number, number]> {
  const need = winsNeeded(bestOf);
  const losses = Array.from({ length: need }, (_, k) => k);
  return [...losses.map((k): [number, number] => [need, k]), ...losses.map((k): [number, number] => [k, need])];
}

/** Ordre d'arrivée saisi pas à pas : les index des places du match, du premier au dernier choisi. */
export const encodeTournamentOrder = (order: number[]) => order.join('.');

export function decodeTournamentOrder(text: string): number[] | null {
  if (text === '') return [];
  const parts = text.split('.');
  return parts.every((part) => /^\d+$/.test(part)) ? parts.map(Number) : null;
}

/**
 * Places de chaque joueur (dans l'ordre du match) une fois tous classés sauf un, qui prend
 * la dernière place. Null tant que l'ordre est incomplet ou incohérent.
 */
export function heatPlacesFromOrder(order: number[], size: number): number[] | null {
  if (order.length !== size - 1) return null;
  if (new Set(order).size !== order.length || order.some((i) => i < 0 || i >= size)) return null;
  const places = Array.from({ length: size }, () => size);
  order.forEach((slot, rank) => {
    places[slot] = rank + 1;
  });
  return places;
}

/** Salons (points, éliminatoires) : leurs résultats sont des places ; partout ailleurs, des manches. */
export const tournamentStageMatchKind = (stage: string): TournamentMatch['kind'] => (stage === POINTS_STAGE_ID || stage === HEATS_STAGE_ID ? 'heat' : 'duel');

/**
 * Places d'un salon d'après l'ordre saisi jusqu'ici, dès qu'un seul joueur présent reste à
 * classer : il prend la suite, puis viennent les forfaits. Null s'il en reste plusieurs.
 */
export function heatPlacesForMatch(match: Pick<TournamentMatch, 'slots'>, order: number[]): number[] | null {
  const rest = match.slots.map((_, i) => i).filter((i) => !order.includes(i));
  const present = rest.filter((i) => !match.slots[i]?.withdrawn);
  if (present.length > 1) return null;
  const complete = [...order, ...present, ...rest.filter((i) => match.slots[i]?.withdrawn)];
  return heatPlacesFromOrder(complete.slice(0, -1), match.slots.length);
}

/**
 * Vainqueur d'un résultat déjà validé (index dans l'ordre du match) et son score lisible :
 * « 2-1 » pour un duel, rien pour une manche à points, dont le vainqueur est la 1re place.
 */
export function tournamentResultOutcome(kind: 'duel' | 'heat', scores: number[]): { winner: number; score: string } {
  if (kind === 'heat') return { winner: scores.indexOf(1), score: '' };
  return { winner: scores[0] > scores[1] ? 0 : 1, score: `${scores[0]}-${scores[1]}` };
}
