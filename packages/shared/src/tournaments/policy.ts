/**
 * Règles du module Tournois hors du tableau lui-même : détails saisis par le staff,
 * inscription par le bouton, lancement, modifications permises une fois lancé.
 */
import { drawOrder } from './seeding.js';
import type { TournamentPhase } from './types.js';
import { readTournamentTeamSize } from './teams.js';
import { readTournamentVoteMinutes, readTournamentVotesAtOnce } from './votes.js';

export const TOURNAMENT_TITLE_MAX = 100;
export const TOURNAMENT_DESCRIPTION_MAX = 2000;
export const TOURNAMENT_ENTRANT_NAME_MAX = 64;
/** Rôles au plus par réglage : pour s'inscrire, pour saisir les résultats. */
export const TOURNAMENT_ROLES_MAX = 10;

export const TOURNAMENT_STATUSES = ['DRAFT', 'REGISTRATION', 'RUNNING', 'FINISHED', 'CANCELLED'] as const;
export type TournamentStatus = (typeof TOURNAMENT_STATUSES)[number];

const DISCORD_ID = /^\d{17,20}$/;

export type TournamentDetails = {
  title: string;
  description: string;
  maxEntrants: number;
  requiredRoleIds: string[];
  /** Rôles qui saisissent les résultats depuis Discord, en plus de qui gère le serveur. */
  resultRoleIds: string[];
  /** Début prévu, pour le planning ; facultatif. */
  scheduledAt: Date | null;
  /** Durée du vote de chaque match ; 0 = le staff saisit les résultats. */
  voteMinutes: number;
  /** Votes ouverts en même temps. */
  votesAtOnce: number;
  /** Joueurs par équipe ; 1 = tournoi individuel. */
  teamSize: number;
};
export type TournamentDetailsError = 'TITLE_REQUIRED' | 'TITLE_TOO_LONG' | 'DESCRIPTION_TOO_LONG';

const readRoleIds = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string' && DISCORD_ID.test(id)))].slice(0, TOURNAMENT_ROLES_MAX)
    : [];

export function validateTournamentDetails(input: {
  title?: unknown;
  description?: unknown;
  maxEntrants?: unknown;
  requiredRoleIds?: unknown;
  resultRoleIds?: unknown;
  scheduledAt?: unknown;
  voteMinutes?: unknown;
  votesAtOnce?: unknown;
  teamSize?: unknown;
}): { details: TournamentDetails } | { error: TournamentDetailsError } {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) return { error: 'TITLE_REQUIRED' };
  if (title.length > TOURNAMENT_TITLE_MAX) return { error: 'TITLE_TOO_LONG' };
  const description = typeof input.description === 'string' ? input.description.trim() : '';
  if (description.length > TOURNAMENT_DESCRIPTION_MAX) return { error: 'DESCRIPTION_TOO_LONG' };
  const max = Number(input.maxEntrants);
  return {
    details: {
      title,
      description,
      maxEntrants: Number.isInteger(max) && max > 0 ? Math.min(max, 1024) : 0,
      requiredRoleIds: readRoleIds(input.requiredRoleIds),
      resultRoleIds: readRoleIds(input.resultRoleIds),
      scheduledAt: readTournamentDate(input.scheduledAt),
      voteMinutes: readTournamentVoteMinutes(input.voteMinutes),
      votesAtOnce: readTournamentVotesAtOnce(input.votesAtOnce),
      teamSize: readTournamentTeamSize(input.teamSize),
    },
  };
}

/** Une date (ou sa forme ISO) lisible, sinon null. */
export function readTournamentDate(value: unknown): Date | null {
  if (!(value instanceof Date) && (typeof value !== 'string' || !value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Nom libre d'un participant (équipe, invité), ou null s'il est vide. */
export function cleanTournamentEntrantName(value: unknown): string | null {
  const name = typeof value === 'string' ? value.trim().slice(0, TOURNAMENT_ENTRANT_NAME_MAX) : '';
  return name || null;
}

export type TournamentRegistrationBlocker = 'closed' | 'already' | 'full' | 'role';

export function tournamentRegistrationBlocker(state: {
  status: string;
  entrantCount: number;
  maxEntrants: number;
  alreadyIn: boolean;
  hasRequiredRole: boolean;
}): TournamentRegistrationBlocker | null {
  if (state.status !== 'REGISTRATION') return 'closed';
  if (state.alreadyIn) return 'already';
  if (!state.hasRequiredRole) return 'role';
  if (tournamentPlacesLeft(state.maxEntrants, state.entrantCount) === 0) return 'full';
  return null;
}

/** Places encore libres pour le bouton et la liste d'attente ; le staff peut aller au-delà. */
export const tournamentPlacesLeft = (maxEntrants: number, entrantCount: number): number =>
  maxEntrants > 0 ? Math.max(0, maxEntrants - entrantCount) : Infinity;

/** Saisir un résultat depuis Discord : qui gère le serveur, ou qui a l'un des rôles choisis pour ce tournoi. */
export const canReportTournament = (member: { managesGuild: boolean; roleIds: readonly string[] }, resultRoleIds: readonly string[]): boolean =>
  member.managesGuild || resultRoleIds.some((id) => member.roleIds.includes(id));

export type TournamentStartBlocker = 'ALREADY_STARTED' | 'NOT_ENOUGH_ENTRANTS' | 'NO_VOTE_CHANNEL' | 'DRAW_WITH_LAYOUT';

/**
 * Un brouillon se lance aussi : le staff peut tout gérer sans message d'inscription. Un
 * tournoi de votes a en plus besoin du salon où poster ses votes, et un tirage en direct
 * n'a pas de sens quand les affiches sont déjà choisies à la main.
 */
export function tournamentStartBlocker(state: { status: string; entrantCount: number; voteMinutes?: number; channelId?: string | null; liveDraw?: boolean; manualDraw?: boolean }): TournamentStartBlocker | null {
  if (state.status !== 'DRAFT' && state.status !== 'REGISTRATION') return 'ALREADY_STARTED';
  if (state.entrantCount < 2) return 'NOT_ENOUGH_ENTRANTS';
  if (state.voteMinutes && !state.channelId) return 'NO_VOTE_CHANNEL';
  if (state.liveDraw && state.manualDraw) return 'DRAW_WITH_LAYOUT';
  return null;
}

/**
 * Ordre des têtes de série : valeur choisie par le staff, puis date d'inscription.
 * Avec `randomIndex` (entier dans [0, max)), un tirage au sort remplace cet ordre.
 */
export function orderTournamentEntrants<T extends { id: string; seed: number; createdAt: Date }>(
  entrants: T[],
  randomIndex?: (max: number) => number,
): T[] {
  const ordered = [...entrants].sort((a, b) => a.seed - b.seed || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  return randomIndex ? drawOrder(ordered, randomIndex) : ordered;
}

/** Ce qui fait les règles d'une phase : tout sauf son nom et ses affiches. */
const rulesOf = (phase: TournamentPhase) => {
  const { name: _name, layout: _layout, ...rules } = phase;
  return JSON.stringify(rules, Object.keys(rules).sort());
};

/** Une fois le tournoi lancé, changer de format effacerait le sens des résultats. */
export function sameTournamentRules(before: TournamentPhase[], after: TournamentPhase[]): boolean {
  return before.length === after.length && before.every((phase, i) => rulesOf(phase) === rulesOf(after[i]));
}

/** Le tournoi se termine quand le tableau est complet, et reprend si une correction le rouvre. */
export function tournamentStatusAfterResult(status: string, complete: boolean): string {
  if (status !== 'RUNNING' && status !== 'FINISHED') return status;
  return complete ? 'FINISHED' : 'RUNNING';
}

type CopiedSettings = Omit<TournamentDetails, 'scheduledAt'> & { channelId: string | null; phases: TournamentPhase[] };

/**
 * Réglages d'un nouveau brouillon copié sur un tournoi. Les participants, les résultats et
 * la date ne suivent pas, ni les affiches à la main, qui désignent les anciens participants.
 */
export function tournamentCopy(source: CopiedSettings, title: string): CopiedSettings & { scheduledAt: null } {
  return {
    title: title.slice(0, TOURNAMENT_TITLE_MAX),
    description: source.description,
    channelId: source.channelId,
    phases: source.phases.map((phase) => ({ ...phase, layout: null })),
    maxEntrants: source.maxEntrants,
    requiredRoleIds: [...source.requiredRoleIds],
    resultRoleIds: [...source.resultRoleIds],
    scheduledAt: null,
    voteMinutes: source.voteMinutes,
    votesAtOnce: source.votesAtOnce,
    teamSize: source.teamSize,
  };
}
