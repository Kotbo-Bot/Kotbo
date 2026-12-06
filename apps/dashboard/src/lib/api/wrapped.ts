/**
 * Kotbo Wrapped : lecture, partage et console admin.
 *
 * Trois familles de routes, toutes définies par le bot (apps/bot/src/api/routes/wrapped.ts) :
 *   /api/user/wrapped/*    connecté ; le propriétaire d'un Wrapped membre est la session, jamais l'URL
 *   /api/public/wrapped/*  sans session : jeton de partage, ou Wrapped serveur rendu public
 *   /api/admin/wrapped/*   administrateurs du bot (tests sur la bêta)
 */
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

const USER = '/api/user/wrapped';
const ADMIN = '/api/admin/wrapped';

export const fetchMemberWrapped = (guildId: string) => apiRequest<WrappedMemberReadResponse>(`${USER}/guilds/${guildId}/me`, { silent: true });
export const fetchServerWrapped = (guildId: string) => apiRequest<WrappedServerReadResponse>(`${USER}/guilds/${guildId}/server`, { silent: true });
export const fetchStaffWrapped = (guildId: string) => apiRequest<WrappedStaffReadResponse>(`${USER}/guilds/${guildId}/staff`, { silent: true });
export const fetchGlobalWrapped = () => apiRequest<WrappedGlobalReadResponse>(`${USER}/global`, { silent: true });

export const shareMyWrapped = (guildId: string) => apiRequest<WrappedShareResponse>(`${USER}/guilds/${guildId}/me/share`, { method: 'POST', silent: true });
export const revokeMyShare = (guildId: string) => apiRequest<WrappedShareResponse>(`${USER}/guilds/${guildId}/me/share`, { method: 'DELETE', silent: true });
export const setServerVisibility = (guildId: string, body: WrappedVisibilityBody) =>
  apiRequest<{ visibility: { publicEnabled: boolean } }>(`${USER}/guilds/${guildId}/visibility`, { method: 'PUT', payload: body, silent: true });

/** Lecture publique : aucune session, aucun jeton d'accès, donc un `fetch` simple. */
async function publicGet<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, { headers: { Accept: 'application/json' } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(String((body as { error?: string } | null)?.error ?? response.statusText)), { status: response.status, code: (body as { code?: string } | null)?.code });
  return body as T;
}

export const fetchPublicShared = (token: string) => publicGet<WrappedPublicResponse>(`/api/public/wrapped/share/${encodeURIComponent(token)}`);
export const fetchPublicServer = (guildId: string) => publicGet<WrappedPublicServerResponse>(`/api/public/wrapped/server/${encodeURIComponent(guildId)}`);

/** Adresse publique d'un Wrapped partagé. */
export const shareUrl = (token: string): string => `${window.location.origin}/w/${token}`;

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
