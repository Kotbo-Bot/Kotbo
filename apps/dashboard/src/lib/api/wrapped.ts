/**
 * Kotbo Wrapped : lecture, partage et console admin.
 *
 * Trois familles de routes, toutes définies par le bot (apps/bot/src/api/routes/wrapped.ts) :
 *   /api/user/wrapped/*    connecté ; le propriétaire d'un Wrapped membre est la session, jamais l'URL
 *   /api/public/wrapped/*  sans session : jeton de partage, ou Wrapped serveur rendu public
 *   /api/admin/wrapped/*   administrateurs du bot (tests sur la bêta)
 */
import { publicOrigin } from '../publicPaths';
import type {
  WrappedAdminLockBody,
  WrappedAdminPurgeResponse,
  WrappedAdminSnapshotResponse,
  WrappedAdminStatusResponse,
  WrappedGenerateBody,
  WrappedGlobalReadResponse,
  WrappedKind,
  WrappedMemberReadResponse,
  WrappedPublicResponse,
  WrappedPublicServerResponse,
  WrappedServerReadResponse,
  WrappedShareResponse,
  WrappedStaffReadResponse,
  WrappedVisibilityBody,
} from '@kotbo/contracts';
import { API_BASE_URL, apiRequest, isDashboardApiError } from './client';
import { publicFetch } from './publicFetch';

const USER = '/api/user/wrapped';
const ADMIN = '/api/admin/wrapped';
const ADMIN_ANNOUNCE = '/api/admin/wrapped-announce';

// Types provisoires : les contrats ci-dessous sont ajoutés à packages/contracts par la branche serveur
// (feat/wrapped-restes-srv). À la fusion, les remplacer par les imports de @kotbo/contracts.
export interface WrappedAnnounceSettings { enabled: boolean; channelId: string | null }
export interface WrappedAnnounceRead { settings: WrappedAnnounceSettings; announced: boolean }

export interface WrappedGuildStatus {
  available: boolean;
  open: boolean;
  publicFrom: string | null;
  route: 'full' | 'small' | 'none';
  hasMemberSnapshot: boolean;
  announce: WrappedAnnounceSettings;
}

/** Liste blanche des réactions (6 emojis) ; le contrat serveur la porte, on garde la même ici pour l'affichage. */
export const WRAPPED_REACTION_EMOJIS = ['🔥', '😍', '😂', '😮', '👏', '💜'] as const;
export type WrappedReactionEmoji = (typeof WRAPPED_REACTION_EMOJIS)[number];
export interface WrappedReactionsRead {
  /** La liste blanche du serveur, dans l'ordre d'affichage ; à défaut, `WRAPPED_REACTION_EMOJIS`. */
  emojis?: readonly string[];
  /** slideId -> emoji -> nombre. */
  counts: Record<string, Partial<Record<string, number>>>;
  /** slideId -> emoji posé par l'utilisateur connecté. */
  mine: Record<string, string[]>;
}

// « Envoyer sur Discord » : types provisoires, miroir de packages/contracts/src/types/wrappedDiscord.ts (branche feat/wrapped-discord).
export type WrappedDiscordKind = 'member' | 'server';
export const WRAPPED_DISCORD_MESSAGE_MAX = 200;
export interface WrappedDiscordChannel { id: string; name: string; announcement: boolean }
export interface WrappedDiscordTargetGuild { id: string; name: string; iconUrl: string | null; channels: WrappedDiscordChannel[] }
export interface WrappedDiscordTargets { guilds: WrappedDiscordTargetGuild[]; webhookEnabled: boolean }
export interface WrappedDiscordSendBody {
  kind: WrappedDiscordKind; guildId: string; targetGuildId: string; channelId: string; message?: string; confirmPublic?: boolean;
}

export type AnnounceStatus = 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
export interface WrappedAnnounceEntry {
  guildId: string | null;
  status: AnnounceStatus;
  attempts: number;
  reason: string | null;
  channelId: string | null;
  messageId: string | null;
  at: string;
}
export interface WrappedAnnounceAdminStatus {
  announceAt: string;
  windowOpen: boolean;
  counts: Record<string, number>;
  entries: WrappedAnnounceEntry[];
}
export interface WrappedAnnounceOutcome {
  guildId: string;
  status: 'SENT' | 'SKIPPED' | 'FAILED' | 'ALREADY' | 'BUSY';
  reason?: string;
  channelId?: string;
  messageId?: string;
}
export interface WrappedAnnounceRunSummary { due: boolean; processed: number; sent: number; failed: number; skipped: number; remaining: number }

export const fetchMemberWrapped = (guildId: string) => apiRequest<WrappedMemberReadResponse>(`${USER}/guilds/${guildId}/me`, { silent: true });
export const fetchServerWrapped = (guildId: string) => apiRequest<WrappedServerReadResponse>(`${USER}/guilds/${guildId}/server`, { silent: true });
export const fetchStaffWrapped = (guildId: string) => apiRequest<WrappedStaffReadResponse>(`${USER}/guilds/${guildId}/staff`, { silent: true });
/** Les serveurs dont je suis membre, y compris sans accès au dashboard. */
export const fetchMemberGuilds = () => apiRequest<{ guilds: Array<{ id: string; name: string; icon: string | null }> }>('/api/user/member-guilds', { silent: true });
/** Disponibilité légère : ne calcule rien, contrairement à `/me`. */
export const fetchGuildStatus = (guildId: string) => apiRequest<WrappedGuildStatus>(`${USER}/guilds/${guildId}/status`, { silent: true });
export const fetchAnnounceSettings = (guildId: string) => apiRequest<WrappedAnnounceRead>(`${USER}/guilds/${guildId}/announce`, { silent: true });
export const saveAnnounceSettings = (guildId: string, body: Partial<WrappedAnnounceSettings>) =>
  apiRequest<{ settings: WrappedAnnounceSettings }>(`${USER}/guilds/${guildId}/announce`, { method: 'PUT', payload: body, silent: true });

export const fetchReactions = (guildId: string) => apiRequest<WrappedReactionsRead>(`${USER}/guilds/${guildId}/reactions`, { silent: true });
export const putReaction = (guildId: string, body: { slideId: string; emoji: string }) =>
  apiRequest<WrappedReactionsRead>(`${USER}/guilds/${guildId}/reactions`, { method: 'PUT', payload: body, silent: true });
export const deleteReaction = (guildId: string, body: { slideId: string; emoji: string }) =>
  apiRequest<WrappedReactionsRead>(`${USER}/guilds/${guildId}/reactions`, { method: 'DELETE', payload: body, silent: true });

const DISCORD = `${USER}/share/discord`;
export const fetchDiscordTargets = () => apiRequest<WrappedDiscordTargets>(`${DISCORD}/targets`, { silent: true });
export const sendToDiscord = (body: WrappedDiscordSendBody) =>
  apiRequest<{ ok: true; messageUrl: string }>(`${DISCORD}/send`, { method: 'POST', payload: body, silent: true });
export const sendToDiscordDm = (body: { kind: WrappedDiscordKind; guildId: string; confirmPublic?: boolean }) =>
  apiRequest<{ ok: true }>(`${DISCORD}/dm`, { method: 'POST', payload: body, silent: true });
export const startDiscordWebhook = (query: { kind: WrappedDiscordKind; guildId: string; message?: string; confirmPublic?: boolean }) => {
  const params = new URLSearchParams({ kind: query.kind, guildId: query.guildId });
  if (query.message) params.set('message', query.message);
  if (query.confirmPublic) params.set('confirmPublic', '1');
  return apiRequest<{ url: string }>(`${DISCORD}/webhook/start?${params}`, { silent: true });
};

export const fetchGlobalWrapped = () => apiRequest<WrappedGlobalReadResponse>(`${USER}/global`, { silent: true });

export const shareMyWrapped = (guildId: string) => apiRequest<WrappedShareResponse>(`${USER}/guilds/${guildId}/me/share`, { method: 'POST', silent: true });
export const revokeMyShare = (guildId: string) => apiRequest<WrappedShareResponse>(`${USER}/guilds/${guildId}/me/share`, { method: 'DELETE', silent: true });
export const setServerVisibility = (guildId: string, body: WrappedVisibilityBody) =>
  apiRequest<{ visibility: { publicEnabled: boolean } }>(`${USER}/guilds/${guildId}/visibility`, { method: 'PUT', payload: body, silent: true });

/** Lecture publique : aucune session, aucun jeton d'accès, donc un `fetch` simple. */
async function publicGet<T>(path: string): Promise<T> {
  const response = await publicFetch(`${API_BASE_URL}${path}`, { headers: { Accept: 'application/json' } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(String((body as { error?: string } | null)?.error ?? response.statusText)), { status: response.status, code: (body as { code?: string } | null)?.code });
  return body as T;
}

export const fetchPublicShared = (token: string) => publicGet<WrappedPublicResponse>(`/api/public/wrapped/share/${encodeURIComponent(token)}`);
export const fetchPublicServer = (guildId: string) => publicGet<WrappedPublicServerResponse>(`/api/public/wrapped/server/${encodeURIComponent(guildId)}`);

/** Adresse publique d'un Wrapped partagé. */
export const shareUrl = (token: string): string => `${publicOrigin()}/w/${token}`;

// Console admin -------------------------------------------------------------------------------------------

export const fetchAdminWrappedStatus = (guildId?: string) =>
  apiRequest<WrappedAdminStatusResponse>(`${ADMIN}/status${guildId ? `?guildId=${encodeURIComponent(guildId)}` : ''}`, { silent: true });

export function fetchAdminWrappedSnapshot(target: { kind: WrappedKind; guildId?: string; userId?: string }) {
  const params = new URLSearchParams({ kind: target.kind });
  if (target.guildId) params.set('guildId', target.guildId);
  if (target.userId) params.set('userId', target.userId);
  return apiRequest<WrappedAdminSnapshotResponse>(`${ADMIN}/snapshot?${params}`, { silent: true });
}

export const generateAdminWrapped = (body: WrappedGenerateBody) =>
  apiRequest<WrappedAdminSnapshotResponse>(`${ADMIN}/generate`, { method: 'POST', payload: body, silent: true });
export const setAdminWrappedLock = (guildId: string, body: WrappedAdminLockBody) =>
  apiRequest<{ guildOverride: boolean | null }>(`${ADMIN}/lock/${guildId}`, { method: 'PUT', payload: body, silent: true });
export const purgeAdminWrapped = (guildId: string) =>
  apiRequest<WrappedAdminPurgeResponse>(`${ADMIN}/guilds/${guildId}`, { method: 'DELETE', silent: true });

export const fetchAnnounceAdminStatus = () => apiRequest<WrappedAnnounceAdminStatus>(`${ADMIN_ANNOUNCE}/status`, { silent: true });
export const testAnnounce = (guildId: string, channelId: string) =>
  apiRequest<{ outcome: WrappedAnnounceOutcome }>(`${ADMIN_ANNOUNCE}/test`, { method: 'POST', payload: { guildId, channelId }, silent: true });
export const sendAnnounce = (guildId: string) =>
  apiRequest<{ outcome: WrappedAnnounceOutcome }>(`${ADMIN_ANNOUNCE}/send`, { method: 'POST', payload: { guildId }, silent: true });
export const runAnnounce = () => apiRequest<{ summary: WrappedAnnounceRunSummary }>(`${ADMIN_ANNOUNCE}/run`, { method: 'POST', silent: true });
export const resetAnnounce = (guildId: string) => apiRequest<{ deleted: number }>(`${ADMIN_ANNOUNCE}/guilds/${guildId}`, { method: 'DELETE', silent: true });

// Erreurs ---------------------------------------------------------------------------------------------------

export type WrappedFailure = 'locked' | 'not_found' | 'forbidden' | 'error';

/** Classe l'échec d'un appel : le front distingue « pas encore ouvert » de « introuvable » et du reste. */
export function wrappedFailure(err: unknown): WrappedFailure {
  const status = isDashboardApiError(err) ? err.status : (err as { status?: number } | null)?.status;
  const code = isDashboardApiError(err) ? err.code : (err as { code?: string } | null)?.code;
  if (code === 'wrapped_locked') return 'locked';
  if (status === 404 || status === 410) return 'not_found';
  if (status === 403) return code === 'wrapped_locked' ? 'locked' : 'forbidden';
  return 'error';
}
