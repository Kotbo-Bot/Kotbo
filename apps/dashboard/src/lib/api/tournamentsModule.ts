/**
 * Module Tournois (payant). À ne pas confondre avec `./tournaments`, le tournoi
 * simple rattaché à un événement.
 */
import { tournamentCopy, type PublicTournamentView, type TournamentBoard, type TournamentDrawState, type TournamentMatch, type TournamentPhase, type TournamentStatus } from '@kotbo/shared';
import { authStore } from '../stores/auth.svelte';
import { API_BASE_URL, dashboardMutation, dashboardRequest } from './client';
import { publicFetch } from './publicFetch';
import { m } from '../i18n';

export interface TournamentSummary {
  id: string;
  title: string;
  description: string;
  channelId: string | null;
  messageId: string | null;
  status: TournamentStatus;
  phases: TournamentPhase[];
  maxEntrants: number;
  requiredRoleIds: string[];
  /** Rôles qui saisissent les résultats depuis Discord. */
  resultRoleIds: string[];
  /** Durée du vote de chaque match, en minutes ; 0 = le staff saisit les résultats. */
  voteMinutes: number;
  votesAtOnce: number;
  /** Joueurs par équipe ; 1 = tournoi individuel. */
  teamSize: number;
  /** Début prévu, pour le planning. */
  scheduledAt: string | null;
  publishedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  entrantCount: number;
  /** Matchs joués d'un tournoi en cours. */
  progress?: { played: number; total: number } | null;
  /** Nom du vainqueur d'un tournoi terminé. */
  champion?: string | null;
  /** Membres « intéressés » par l'événement Discord ; `null` sans événement. */
  interested?: number | null;
}

export interface TournamentEntrantRow {
  id: string;
  /** Membre Discord ; `null` pour un nom libre (équipe, invité). */
  userId: string | null;
  name: string;
  /** Tête de série actuelle, de 1 à n ; 0 pour un nom pas encore tiré au sort. */
  seed: number;
  avatarUrl: string | null;
  /** Déclaré forfait par le staff. */
  withdrawn: boolean;
  /** Joueurs de l'équipe, capitaine en tête. */
  members: Array<{ userId: string; name: string }>;
  /** Code pour rejoindre l'équipe ; `null` hors équipe ou sans le droit de gérer. */
  teamCode: string | null;
}

export interface TournamentDetail {
  tournament: Omit<TournamentSummary, 'entrantCount' | 'interested' | 'progress' | 'champion'>;
  entrants: TournamentEntrantRow[];
  /** Liste d'attente, du premier au dernier. */
  waiters: Array<{ userId: string; name: string }>;
  board: TournamentBoard;
  /** Tirage au sort en direct, tant qu'il dure. */
  draw: TournamentDrawState | null;
}

/** Saisie, correction ou effacement d'un résultat. */
export interface TournamentHistoryRow {
  id: string;
  matchNumber: number;
  /** Duel : `scores` sont des manches ; salon : des places. */
  kind: TournamentMatch['kind'];
  entrantIds: string[];
  /** Vide pour un effacement. */
  scores: number[];
  previousScores: number[];
  /** Pseudo du staff ; `null` pour un vote des membres, vide pour quelqu'un qui n'est plus là. */
  changedBy: string | null;
  createdAt: string;
  undone: boolean;
}

export interface TournamentPayload {
  title: string;
  description: string;
  channelId: string | null;
  phases: TournamentPhase[];
  maxEntrants: number;
  requiredRoleIds: string[];
  /** Rôles qui saisissent les résultats depuis Discord. */
  resultRoleIds: string[];
  /** Début prévu (ISO) ; null pour aucun. */
  scheduledAt: string | null;
  voteMinutes: number;
  votesAtOnce: number;
  teamSize: number;
}

export type TournamentSeeding = 'order' | 'random' | 'live';

export type TournamentMatchRef = { phase: number; stage: string; round: number; position: number };

const guild = () => authStore.selectedGuildId;
const one = (id: string) => `/tournaments/${id}`;
const resultPath = (id: string, ref: TournamentMatchRef) => `${one(id)}/results/${ref.phase}/${ref.stage}/${ref.round}/${ref.position}`;

export async function fetchTournaments(guildId = guild()): Promise<{ tournaments: TournamentSummary[]; canCreateEvents?: boolean | null } | null> {
  return dashboardRequest('/tournaments', { method: 'GET', guildId, errorContext: 'API Error (Tournaments):', silent: true });
}

export async function fetchTournamentDetail(id: string, guildId = guild()): Promise<TournamentDetail | null> {
  return dashboardRequest(one(id), { method: 'GET', guildId, errorContext: 'API Error (Tournament):', silent: true });
}

export async function createTournament(payload: TournamentPayload, guildId = guild()): Promise<boolean> {
  return dashboardMutation('/tournaments', { method: 'POST', payload, guildId, successMessage: m.api_ok_tournament_create(), errorContext: 'API Error (Create Tournament):' });
}

/** Nouveau brouillon avec les réglages d'un tournoi, sans ses participants ; rend son id. */
export async function duplicateTournament(source: TournamentDetail['tournament'], guildId = guild()): Promise<string | null> {
  const created = await dashboardRequest<{ id: string }>('/tournaments', {
    method: 'POST',
    payload: tournamentCopy(source, m.trn_copy_title({ title: source.title })),
    guildId,
    successMessage: m.api_ok_tournament_duplicate(),
    errorContext: 'API Error (Duplicate Tournament):',
  });
  return created?.id ?? null;
}

/** Une fois lancé, seuls le texte, le nom des phases et leurs affiches changent : l'API refuse le reste. */
export async function updateTournament(id: string, payload: Partial<TournamentPayload>, guildId = guild()): Promise<boolean> {
  return dashboardMutation(one(id), { method: 'PATCH', payload, guildId, successMessage: m.api_ok_tournament_update(), errorContext: 'API Error (Update Tournament):' });
}

export async function deleteTournament(id: string, guildId = guild()): Promise<boolean> {
  return dashboardMutation(one(id), { method: 'DELETE', guildId, successMessage: m.api_ok_tournament_delete(), errorContext: 'API Error (Delete Tournament):' });
}

export async function publishTournament(id: string, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/publish`, { method: 'POST', guildId, successMessage: m.api_ok_tournament_publish(), errorContext: 'API Error (Publish Tournament):' });
}

/** Fige les têtes de série : ordre de la liste, tirage au sort, ou tirage révélé nom par nom. */
export async function startTournament(id: string, seeding: TournamentSeeding, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/start`, { method: 'POST', payload: { seeding }, guildId, successMessage: m.api_ok_tournament_start(), errorContext: 'API Error (Start Tournament):' });
}

/** Efface tous les résultats et rouvre les inscriptions. */
export async function reopenTournament(id: string, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/reopen`, { method: 'POST', guildId, successMessage: m.api_ok_tournament_reopen(), errorContext: 'API Error (Reopen Tournament):' });
}

export async function cancelTournament(id: string, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/cancel`, { method: 'POST', guildId, successMessage: m.api_ok_tournament_cancel(), errorContext: 'API Error (Cancel Tournament):' });
}

/** Un membre (son pseudo devient le nom) ou un nom libre. */
export async function addTournamentEntrant(id: string, entrant: { userId: string } | { name: string }, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/entrants`, { method: 'POST', payload: entrant, guildId, successMessage: m.api_ok_tournament_entrant_add(), errorContext: 'API Error (Add Entrant):' });
}

/** Une liste de noms d'un coup ; rend combien ont été ajoutés, ou null en cas de refus. */
export async function addTournamentEntrants(id: string, names: string[], guildId = guild()): Promise<number | null> {
  const result = await dashboardRequest<{ added: number }>(`${one(id)}/entrants/bulk`, { method: 'POST', payload: { names }, guildId, successMessage: m.api_ok_tournament_entrants_added(), errorContext: 'API Error (Add Entrants):' });
  return result?.added ?? null;
}

/** Déclare un participant forfait, ou annule son forfait. */
export async function setEntrantWithdrawn(id: string, entrantId: string, withdrawn: boolean, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/entrants/${entrantId}/withdrawn`, { method: 'PUT', payload: { withdrawn }, guildId, successMessage: withdrawn ? m.api_ok_tournament_withdrawn() : m.api_ok_tournament_reinstated(), errorContext: 'API Error (Withdraw Entrant):' });
}

export async function addTeamPlayer(id: string, entrantId: string, userId: string, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/entrants/${entrantId}/members`, { method: 'POST', payload: { userId }, guildId, successMessage: m.api_ok_tournament_entrant_update(), errorContext: 'API Error (Add Team Player):' });
}

export async function removeTeamPlayer(id: string, entrantId: string, userId: string, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/entrants/${entrantId}/members/${userId}`, { method: 'DELETE', guildId, successMessage: m.api_ok_tournament_entrant_update(), errorContext: 'API Error (Remove Team Player):' });
}

/** Renomme une place ou change la personne derrière (remplaçant) : ses résultats restent. */
export async function updateTournamentEntrant(id: string, entrantId: string, changes: { userId?: string | null; name?: string }, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/entrants/${entrantId}`, { method: 'PATCH', payload: changes, guildId, successMessage: m.api_ok_tournament_entrant_update(), errorContext: 'API Error (Update Entrant):' });
}

export async function removeTournamentEntrant(id: string, entrantId: string, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/entrants/${entrantId}`, { method: 'DELETE', guildId, successMessage: m.api_ok_tournament_entrant_remove(), errorContext: 'API Error (Remove Entrant):' });
}

export async function reorderTournamentEntrants(id: string, entrantIds: string[], guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/entrants/order`, { method: 'PUT', payload: { entrantIds }, guildId, errorContext: 'API Error (Reorder Entrants):' });
}

/** Duel : `scores` (manches gagnées). Manche à points : `places` (place de chacun, dans l'ordre du match). */
export async function saveTournamentResult(id: string, ref: TournamentMatchRef, result: { scores: number[] } | { places: number[] }, guildId = guild()): Promise<boolean> {
  return dashboardMutation(resultPath(id, ref), { method: 'PUT', payload: result, guildId, successMessage: m.api_ok_tournament_result(), errorContext: 'API Error (Tournament Result):' });
}

export async function clearTournamentResult(id: string, ref: TournamentMatchRef, guildId = guild()): Promise<boolean> {
  return dashboardMutation(resultPath(id, ref), { method: 'DELETE', guildId, successMessage: m.api_ok_tournament_result_cleared(), errorContext: 'API Error (Clear Tournament Result):' });
}

/** Heure (ISO) et lieu d'un match ; les deux vides les retirent. */
export async function saveMatchSchedule(id: string, ref: TournamentMatchRef, schedule: { startsAt: string | null; place: string }, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/schedule/${ref.phase}/${ref.stage}/${ref.round}/${ref.position}`, { method: 'PUT', payload: schedule, guildId, successMessage: m.api_ok_tournament_schedule(), errorContext: 'API Error (Match Schedule):' });
}

/** Dernières saisies, de la plus récente à la plus ancienne. */
export async function fetchTournamentHistory(id: string, guildId = guild()): Promise<TournamentHistoryRow[] | null> {
  const result = await dashboardRequest<{ changes: TournamentHistoryRow[] }>(`${one(id)}/history`, { method: 'GET', guildId, errorContext: 'API Error (Tournament History):', silent: true });
  return result?.changes ?? null;
}

/** Annule la dernière saisie ; refusé si une autre a été faite entre-temps. */
export async function undoTournamentResult(id: string, changeId: string, guildId = guild()): Promise<boolean> {
  return dashboardMutation(`${one(id)}/history/${changeId}/undo`, { method: 'POST', guildId, successMessage: m.api_ok_tournament_undo(), errorContext: 'API Error (Undo Tournament Result):' });
}

/** Page publique : module éteint (`enabled: false`) ou tableau visible de tous. */
export type PublicBracketResponse = { guildName: string; guildIcon: string | null } & (
  | { enabled: false }
  | ({ enabled: true } & PublicTournamentView)
);

/** Lecture sans connexion. `null` : tournoi inexistant, en brouillon ou lien bricolé. */
export async function fetchPublicBracket(guildId: string, tournamentId: string): Promise<PublicBracketResponse | null> {
  const response = await publicFetch(`${API_BASE_URL}/api/public/guilds/${guildId}/brackets/${encodeURIComponent(tournamentId)}`, {
    headers: { Accept: 'application/json' },
  });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || m.trn_public_failed());
  }
  return response.json();
}
