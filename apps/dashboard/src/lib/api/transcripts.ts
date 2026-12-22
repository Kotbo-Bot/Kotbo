/** Transcripts et pieces jointes de preuve. */
import { authStore } from '../stores/auth.svelte';
import { API_BASE_URL, dashboardFetch, dashboardMutation, dashboardRequest } from './client';

import { m } from '../i18n';
import type { ConversationAuthor, DiscordApiMessage } from '../discordConversation';
// ─────────────────────────────────────────────────────────────
// Transcripts
// ─────────────────────────────────────────────────────────────

export interface TranscriptSummary {
  id: string;
  guildId: string;
  channelId: string;
  channelName: string;
  startMessageId: string | null;
  endMessageId: string | null;
  startTime: string | null;
  endTime: string | null;
  createdAt: string;
  /** Messages qui contiennent le mot cherché (recherche dans le contenu), `null` hors recherche. */
  hits?: TranscriptHits | null;
}

/** Les premiers messages trouvés, au format de l'API Discord, et le nombre total. */
export interface TranscriptHits {
  total: number;
  messages: DiscordApiMessage[];
  authors: Record<string, ConversationAuthor>;
}

export interface TranscriptListResult {
  transcripts: TranscriptSummary[];
  total: number | null;
  limit: number;
  offset: number;
}

export async function fetchTranscripts(
  params: { q?: string; from?: string; to?: string; limit?: number; offset?: number; includeTotal?: boolean } = {},
  guildId = authStore.selectedGuildId,
): Promise<TranscriptListResult> {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.from) search.set('from', params.from);
  if (params.to) search.set('to', params.to);
  if (params.limit != null) search.set('limit', String(params.limit));
  if (params.offset != null) search.set('offset', String(params.offset));
  if (params.includeTotal === false) search.set('includeTotal', 'false');
  const qs = search.toString();
  const data = await dashboardRequest(`/tickets/transcripts${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Transcripts):',
  });
  return data || { transcripts: [], total: 0, limit: 50, offset: 0 };
}

export async function deleteTranscript(transcriptId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/tickets/transcripts/${transcriptId}`, {
    method: 'DELETE',
    guildId,
    errorContext: 'API Error (Delete Transcript):',
  });
}

export async function uploadEvidenceFile(
  fileName: string,
  mimeType: string,
  data: string, // base64
  sanctionId: string | null = null,
  guildId = authStore.selectedGuildId,
): Promise<{ id: string } | null> {
  return await dashboardRequest(`/sanctions/evidence-files`, {
    method: 'POST',
    successMessage: m.api_ok_upload_evidence_file(),
    payload: { sanctionId, fileName, mimeType, data },
    guildId,
    errorContext: 'API Error (Upload Evidence):',
  });
}

export async function deleteEvidenceFile(
  fileId: string,
  guildId = authStore.selectedGuildId,
): Promise<boolean> {
  return await dashboardMutation(`/sanctions/evidence-files/${fileId}`, {
    method: 'DELETE',
    guildId,
    errorContext: 'API Error (Delete Evidence):',
  });
}

export async function fetchEvidenceFileSignedUrl(
  fileId: string,
  guildId = authStore.selectedGuildId,
): Promise<string | null> {
  const data = await dashboardRequest(`/sanctions/evidence-files/${fileId}/signed-url`, {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Evidence URL):',
    silent: true,
  });
  return data?.signedUrl ? `${API_BASE_URL}${data.signedUrl}` : null;
}

// ─────────────────────────────────────────────────────────────
// Transcriptions unifiées : messages, tickets et logs
// ─────────────────────────────────────────────────────────────

export type TranscriptKind = 'messages' | 'ticket' | 'logs' | (string & NonNullable<unknown>);
export type LogSource = 'moderation' | 'server' | 'staff' | 'custom';
export type ShareExpiry = '24h' | '7d' | '30d' | 'never';

export interface TranscriptItem {
  id: string;
  kind: TranscriptKind;
  title: string | null;
  sourceId: string | null;
  channelName: string | null;
  messageCount: number;
  startTime: string | null;
  endTime: string | null;
  createdAt: string;
  updatedAt: string;
  shared: boolean;
}

export interface TranscriptGap {
  /** Les données avant cette date ont été purgées (rétention). */
  before: string;
  reason: string;
}

export interface TranscriptMask { entryId: string; field: string }

export interface TranscriptMeta extends TranscriptItem {
  notes: string | null;
  revision: number;
  gaps: TranscriptGap[];
  /** Copie modifiable (hypothèse : le serveur la pose ; sinon `copyOfId` suffit). */
  isCopy?: boolean;
  copyOfId?: string | null;
  removedEntryIds?: string[];
  masks?: TranscriptMask[];
  pseudonymize?: string[];
  share?: { token: string; url: string; expiresAt: string | null; requireLogin: boolean } | null;
}

/** Acteur ou cible d'une entrée : un nom seul, ou un objet avec identifiant Discord. */
export type EntryParty = string | { id?: string | null; name?: string | null; tag?: string | null } | null;

export interface LogTranscriptEntry {
  id: string;
  at: string;
  type: string;
  source: LogSource | (string & NonNullable<unknown>);
  actor: EntryParty;
  target: EntryParty;
  channelId: string | null;
  summary: string;
  content: string | null;
  fields: Record<string, string> | null;
  deleted?: boolean;
  removed?: boolean;
  /** Rôles liés à un grade, résolus à la lecture par l'API du dashboard. */
  roleIds?: string[];
}

export interface TranscriptDetail {
  meta: TranscriptMeta;
  /** `entries` pour les logs ; la conversation existante pour messages et tickets. */
  data: { entries?: LogTranscriptEntry[]; [key: string]: unknown };
}

export interface TranscriptListQuery {
  kind?: string;
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface TranscriptFilters { channelId?: string; memberId?: string; eventTypes?: string[] }

export interface CreateFromLogsInput {
  title?: string;
  sources: LogSource[];
  from: string;
  to: string;
  filters?: TranscriptFilters;
  includeDeleted: boolean;
}

export interface CopyTranscriptInput {
  title?: string;
  from?: string;
  to?: string;
  anchorEntryId?: string;
  contextBefore?: number;
  contextAfter?: number;
  includeDeleted?: boolean;
  removeEntryIds?: string[];
  masks?: TranscriptMask[];
  pseudonymize?: string[];
}

export interface PatchTranscriptInput {
  title?: string;
  notes?: string;
  removedEntryIds?: string[];
  masks?: TranscriptMask[];
  pseudonymize?: string[];
}

const BASE = '/transcripts';

export async function fetchTranscriptItems(
  query: TranscriptListQuery = {},
  guildId = authStore.selectedGuildId,
): Promise<{ items: TranscriptItem[]; total: number }> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const qs = search.toString();
  const data = await dashboardRequest(`${BASE}${qs ? `?${qs}` : ''}`, { method: 'GET', guildId, errorContext: 'API Error (Transcripts):' });
  return { items: data?.items ?? [], total: data?.total ?? 0 };
}

export async function fetchTranscriptDetail(id: string, guildId = authStore.selectedGuildId): Promise<TranscriptDetail | null> {
  return dashboardRequest(`${BASE}/${id}`, { method: 'GET', guildId, errorContext: 'API Error (Transcript):' });
}

export async function createTranscriptFromLogs(input: CreateFromLogsInput, guildId = authStore.selectedGuildId): Promise<{ id: string } | null> {
  return dashboardRequest(`${BASE}/from-logs`, {
    method: 'POST', payload: input, guildId, successMessage: m.tl_ok_created(), errorContext: 'API Error (Create Transcript):',
  });
}

export async function copyTranscript(id: string, input: CopyTranscriptInput = {}, guildId = authStore.selectedGuildId): Promise<{ id: string } | null> {
  return dashboardRequest(`${BASE}/${id}/copy`, {
    method: 'POST', payload: input, guildId, successMessage: m.tl_ok_copied(), errorContext: 'API Error (Copy Transcript):',
  });
}

export async function patchTranscript(id: string, input: PatchTranscriptInput, guildId = authStore.selectedGuildId): Promise<TranscriptMeta | null> {
  return dashboardRequest(`${BASE}/${id}`, { method: 'PATCH', payload: input, guildId, errorContext: 'API Error (Edit Transcript):' });
}

export async function resyncTranscript(id: string, guildId = authStore.selectedGuildId): Promise<TranscriptMeta | null> {
  return dashboardRequest(`${BASE}/${id}/resync`, {
    method: 'POST', guildId, successMessage: m.tl_ok_resynced(), errorContext: 'API Error (Resync Transcript):',
  });
}

export async function shareTranscript(
  id: string,
  input: { expiresIn: ShareExpiry; requireLogin: boolean },
  guildId = authStore.selectedGuildId,
): Promise<{ url: string; token: string; expiresAt: string | null } | null> {
  return dashboardRequest(`${BASE}/${id}/share`, { method: 'POST', payload: input, guildId, errorContext: 'API Error (Share Transcript):' });
}

export async function unshareTranscript(id: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`${BASE}/${id}/share`, {
    method: 'DELETE', guildId, successMessage: m.tl_ok_unshared(), errorContext: 'API Error (Unshare Transcript):',
  });
}

export async function postTranscriptToChannel(id: string, channelId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`${BASE}/${id}/post`, {
    method: 'POST', payload: { channelId }, guildId, successMessage: m.tl_ok_posted(), errorContext: 'API Error (Post Transcript):',
  });
}

export async function deleteTranscriptItem(id: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`${BASE}/${id}`, { method: 'DELETE', guildId, errorContext: 'API Error (Delete Transcript):' });
}

/** Télécharge l'export (JSON ou HTML) dans le navigateur. */
export async function downloadTranscriptExport(id: string, format: 'json' | 'html', fileName: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  const res = await dashboardFetch(`${BASE}/${id}/export?format=${format}`, { guildId });
  if (!res.ok) return false;
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = `${fileName}.${format}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Réponse de GET /api/public/t/:token (lecture seule, déjà masquée par le serveur). */
export interface PublicTranscript {
  meta: Pick<TranscriptMeta, 'kind' | 'title' | 'notes' | 'gaps' | 'startTime' | 'endTime' | 'messageCount' | 'createdAt'>;
  data: TranscriptDetail['data'];
}

/** Statut d'une lecture publique : le jeton peut exiger une connexion, être révoqué ou expiré. */
export type PublicTranscriptResult =
  | { status: 'ok'; transcript: PublicTranscript }
  | { status: 'login' | 'gone' | 'notFound' | 'error' };

export async function fetchPublicTranscript(token: string): Promise<PublicTranscriptResult> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/public/t/${encodeURIComponent(token)}`, { credentials: 'include' });
    if (res.status === 401) return { status: 'login' };
    if (res.status === 404) return { status: 'notFound' };
    if (res.status === 410) return { status: 'gone' };
    if (!res.ok) return { status: 'error' };
    return { status: 'ok', transcript: (await res.json()) as PublicTranscript };
  } catch {
    return { status: 'error' };
  }
}
