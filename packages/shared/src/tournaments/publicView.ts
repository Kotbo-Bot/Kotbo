/**
 * Ce que montre la page publique d'un tournoi : le format, le tableau et les participants
 * avec leur photo. Jamais l'identifiant Discord d'un participant, ni le salon, les rôles
 * demandés ou l'auteur du tournoi.
 */
import type { TournamentDrawState } from './draw.js';
import { readTournamentPhases } from './phases.js';
import { TOURNAMENT_STATUSES, type TournamentStatus } from './policy.js';
import type { TournamentBoard, TournamentPhase } from './types.js';

export type PublicTournamentStatus = Exclude<TournamentStatus, 'DRAFT'>;

export interface PublicTournamentEntrant {
  id: string;
  name: string;
  /** Tête de série actuelle, de 1 à n ; 0 pour un nom pas encore tiré au sort. */
  seed: number;
  avatarUrl: string | null;
  withdrawn: boolean;
  /** Joueurs d'une équipe, capitaine en tête ; vide pour un tournoi individuel. */
  members: string[];
}

export interface PublicTournament {
  id: string;
  title: string;
  description: string;
  status: PublicTournamentStatus;
  /** Les affiches à la main en sont retirées : le tableau les applique déjà. */
  phases: TournamentPhase[];
  /** Joueurs par équipe ; 1 = tournoi individuel. */
  teamSize: number;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PublicTournamentView {
  tournament: PublicTournament;
  entrants: PublicTournamentEntrant[];
  board: TournamentBoard;
  /** Tirage au sort en direct, tant qu'il dure. */
  draw: TournamentDrawState | null;
}

export interface PublicTournamentRow {
  id: string;
  title: string;
  description: string;
  status: string;
  phases: unknown;
  teamSize: number;
  startedAt: Date | null;
  finishedAt: Date | null;
}

const isPublicStatus = (status: string): status is PublicTournamentStatus =>
  status !== 'DRAFT' && (TOURNAMENT_STATUSES as readonly string[]).includes(status);

/** Adresse de la page publique ; `/tournaments` est déjà prise par le tournoi du module Événements. */
export const bracketPublicPath = (guildId: string, tournamentId: string) => `/${guildId}/brackets/${tournamentId}`;

/** Tête de série de chaque participant connu du tableau ; un nom pas encore tiré au sort n'y est pas. */
export const tournamentSeeds = (board: TournamentBoard): Map<string, number> =>
  new Map(board.standings.flatMap(({ entrant }) => (entrant.placeholder ? [] : [[entrant.id, entrant.seed] as const])));

/**
 * `null` pour un brouillon : il n'est pas public. D'un participant, seuls l'id de sa place,
 * les noms, la photo et le forfait sont repris ; sa tête de série vient du tableau.
 */
export function publicTournamentView(
  row: PublicTournamentRow,
  entrants: Array<{ id: string; name: string; avatarUrl: string | null; withdrawnAt?: Date | null; members?: Array<{ name: string }> }>,
  board: TournamentBoard,
  draw: TournamentDrawState | null = null,
): PublicTournamentView | null {
  if (!isPublicStatus(row.status)) return null;
  const seeds = tournamentSeeds(board);
  return {
    tournament: {
      id: row.id,
      title: row.title,
      description: row.description,
      status: row.status,
      phases: readTournamentPhases(row.phases).map((phase) => ({ ...phase, layout: null })),
      teamSize: row.teamSize,
      startedAt: row.startedAt?.toISOString() ?? null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
    },
    entrants: entrants.map((entrant) => ({
      id: entrant.id,
      name: entrant.name,
      seed: seeds.get(entrant.id) ?? 0,
      avatarUrl: entrant.avatarUrl,
      withdrawn: !!entrant.withdrawnAt,
      members: (entrant.members ?? []).map((member) => member.name),
    })),
    board,
    draw,
  };
}
