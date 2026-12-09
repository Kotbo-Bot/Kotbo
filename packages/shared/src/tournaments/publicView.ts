/**
 * Ce que montre la page publique d'un tournoi : le format, le tableau et les participants
 * avec leur photo. Jamais l'identifiant Discord d'un participant, ni le salon, les rôles
 * demandés ou l'auteur du tournoi.
 */
import { readTournamentPhases } from './phases.js';
import { TOURNAMENT_STATUSES, type TournamentStatus } from './policy.js';
import type { TournamentBoard, TournamentPhase } from './types.js';

export type PublicTournamentStatus = Exclude<TournamentStatus, 'DRAFT'>;

export interface PublicTournamentEntrant {
  id: string;
  name: string;
  /** Tête de série actuelle, de 1 à n. */
  seed: number;
  avatarUrl: string | null;
}

export interface PublicTournament {
  id: string;
  title: string;
  description: string;
  status: PublicTournamentStatus;
  /** Les affiches à la main en sont retirées : le tableau les applique déjà. */
  phases: TournamentPhase[];
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PublicTournamentView {
  tournament: PublicTournament;
  entrants: PublicTournamentEntrant[];
  board: TournamentBoard;
}

export interface PublicTournamentRow {
  id: string;
  title: string;
  description: string;
  status: string;
  phases: unknown;
  startedAt: Date | null;
  finishedAt: Date | null;
}

const isPublicStatus = (status: string): status is PublicTournamentStatus =>
  status !== 'DRAFT' && (TOURNAMENT_STATUSES as readonly string[]).includes(status);

/** Adresse de la page publique ; `/tournaments` est déjà prise par le tournoi du module Événements. */
export const bracketPublicPath = (guildId: string, tournamentId: string) => `/${guildId}/brackets/${tournamentId}`;

/**
 * `null` pour un brouillon : il n'est pas public. `entrants` arrive dans l'ordre des
 * têtes de série ; seuls l'id de la place, le nom et la photo en sont repris.
 */
export function publicTournamentView(
  row: PublicTournamentRow,
  entrants: Array<{ id: string; name: string; avatarUrl: string | null }>,
  board: TournamentBoard,
): PublicTournamentView | null {
  if (!isPublicStatus(row.status)) return null;
  return {
    tournament: {
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      phases: readTournamentPhases(row.phases).map((phase) => ({ ...phase, layout: null })),
      startedAt: row.startedAt?.toISOString() ?? null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
    },
    entrants: entrants.map((entrant, i) => ({ id: entrant.id, name: entrant.name, seed: i + 1, avatarUrl: entrant.avatarUrl })),
    board,
  };
}
