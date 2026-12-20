/** Administration du bot (instance globale). */
import { m } from '../i18n';
import { authStore } from '../stores/auth.svelte';
import { API_BASE_URL, BASE_URL, JSON_HEADERS, authorizedFetch, dashboardMutation } from './client';

export async function fetchAdminStats() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/stats`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_admin_statistics_try_again());
  return response.json();
}

export async function fetchAdminModuleStats(options?: {
  guildId?: string;
  moduleName?: string;
  startDate?: string;
  endDate?: string;
  periodDays?: number;
  summary?: boolean;
}) {
  const params = new URLSearchParams();
  if (options?.guildId) params.set('guildId', options.guildId);
  if (options?.moduleName) params.set('moduleName', options.moduleName);
  if (options?.startDate) params.set('startDate', options.startDate);
  if (options?.endDate) params.set('endDate', options.endDate);
  if (options?.periodDays) params.set('period', options.periodDays.toString());
  if (options?.summary) params.set('summary', 'true');

  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/stats/modules?${params.toString()}`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_module_statistics_try_again());
  return response.json();
}

export async function fetchAdminGuilds() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/guilds`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_servers_try_again());
  return response.json();
}

// ── Facturation globale ───────────────────────────────────────────────────────────────

export type AdminPlanKey = 'FREE' | 'PLUS' | 'PRO' | 'ULTIMATE' | 'CUSTOM';

export interface AdminBillingGuild {
  id: string;
  name: string | null;
  present: boolean;
  plan: AdminPlanKey;
  accessType: string | null;
  accessExpiresAt: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  stripeSubscriptionStatus: string | null;
  stripeCurrentPeriodEnd: string | null;
  stripeCancelAtPeriodEnd: boolean;
  trial: {
    discordUserId: string;
    consumed: boolean;
    reservedAt: string;
    startedAt: string | null;
  } | null;
}

export interface AdminBillingState {
  enabled: boolean;
  plans: { key: AdminPlanKey; name: string }[];
  counts: Record<AdminPlanKey, number>;
  trialDays: number;
  subscriptions: number;
  trials: number;
  guilds: AdminBillingGuild[];
}

async function adminBillingMutation(path: string, method: 'PUT' | 'POST', body?: unknown) {
  const response = await authorizedFetch(`${API_BASE_URL}${path}`, {
    method,
    headers: JSON_HEADERS,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || m.adm_err_couldn_t_update_billing_try_again());
  return result as { ok: boolean; message: string; plan?: AdminPlanKey; status?: string };
}

export async function fetchAdminBilling(): Promise<AdminBillingState> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/billing`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_billing_try_again());
  return response.json();
}

export function setAdminGuildPlan(guildId: string, plan: AdminPlanKey, reason: string) {
  return adminBillingMutation(`/api/admin/guilds/${guildId}/plan`, 'PUT', { plan, reason });
}

export function detachAdminGuildBilling(guildId: string) {
  return adminBillingMutation(`/api/admin/guilds/${guildId}/billing/detach`, 'POST');
}

export function resetAdminGuildBillingTrial(guildId: string) {
  return adminBillingMutation(`/api/admin/guilds/${guildId}/billing/trial-reset`, 'POST');
}

export function transferAdminGuildBilling(guildId: string, targetGuildId: string) {
  return adminBillingMutation(`/api/admin/guilds/${guildId}/billing/transfer`, 'POST', { targetGuildId });
}

export function resyncAdminGuildBilling(guildId: string) {
  return adminBillingMutation(`/api/admin/guilds/${guildId}/billing/resync`, 'POST');
}

export async function fetchAdminShards() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/shards`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_shards_try_again());
  return response.json();
}

export async function restartAdminShard(shardId: number) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/shards/${shardId}/restart`, { method: 'POST' });
  if (!response.ok) throw new Error(m.adm_err_error_while_restarting_the_shard());
  return response.json();
}

export async function restartAllAdminShards() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/shards/restart-all`, { method: 'POST' });
  if (!response.ok) throw new Error(m.adm_err_error_during_the_global_restart());
  return response.json();
}

export async function reconfigureAdminShards(payload: { mode: 'auto' | 'fixed'; shardCount?: number | null }) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/shards/reconfigure`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error('Erreur lors de la reconfiguration des shards');
  return response.json();
}

export async function fetchAdminGuildInvite(guildId: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/guilds/${guildId}/invite`, { method: 'POST' });
  if (!response.ok) throw new Error(m.adm_err_error_while_creating_the_invitation());
  return response.json();
}

export async function leaveAdminGuild(guildId: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/guilds/${guildId}/leave`, { method: 'POST' });
  if (!response.ok) throw new Error(m.adm_err_error_while_leaving_the_server());
  return response.json();
}

export async function fetchGlobalAdmins() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/admins`, { method: 'GET' });
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_global_admins_try_again());
  return response.json();
}

export async function addGlobalAdmin(userId: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/admins`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId })
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erreur lors de l'ajout de l'admin global");
  }
  return response.json();
}

export async function removeGlobalAdmin(userId: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/admins/${userId}`, { method: 'DELETE' });
  if (!response.ok) throw new Error("Erreur lors de la suppression de l'admin global");
  return response.json();
}

export async function fetchGlobalBlacklist() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/blacklist`, { method: 'GET' });
  if (!response.ok) throw new Error('Erreur chargement blacklist');
  return response.json();
}

export async function addGlobalBlacklist(userId: string, reason: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/blacklist`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, reason })
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erreur d'ajout blacklist");
  }
  return response.json();
}

export async function removeGlobalBlacklist(userId: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/blacklist/${userId}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('Erreur suppression blacklist');
  return response.json();
}

export interface GdprPreviewTable { key: string; label: string; count: number; }
export interface GdprPreviewCategory { key: string; label: string; description: string; count: number; tables: GdprPreviewTable[]; }
export interface GdprPreview {
  meta: { userId: string; username: string | null; globalName: string | null; generatedAt: string; totalRecords: number; guildCount: number; errors: string[]; };
  identity: { discordUser: Record<string, unknown> | null; guilds: { id: string; name: string }[]; staffMemberIds: string[]; };
  categories: GdprPreviewCategory[];
}

export async function fetchGdprPreview(userId: string): Promise<GdprPreview> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/gdpr/${userId}/preview`, { method: 'GET' });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || m.adm_err_error_while_collecting_the_gdpr_data());
  }
  return response.json();
}

export async function downloadGdprExport(userId: string): Promise<void> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/gdpr/${userId}/export`, {
    method: 'GET',
    headers: { 'Accept': 'application/zip' },
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || m.adm_err_error_while_generating_the_archive());
  }
  const disposition = response.headers.get('Content-Disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/);
  const filename = match?.[1] || `kotbo_rgpd_${userId}.zip`;
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchMaintenanceConfig() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/config`, { method: 'GET' });
  if (!response.ok) throw new Error('Erreur chargement config');
  return response.json();
}

export async function updateMaintenanceConfig(maintenance: boolean) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ maintenance })
  });
  if (!response.ok) throw new Error('Erreur maj maintenance');
  return response.json();
}

export interface BotStatusEntry {
  type: 'CUSTOM' | 'PLAYING' | 'WATCHING' | 'LISTENING' | 'COMPETING' | 'STREAMING';
  text: string;
  url?: string;
}

export interface BotStatusSettings {
  status: 'ONLINE' | 'IDLE' | 'DND' | 'INVISIBLE';
  intervalSeconds: number;
  entries: BotStatusEntry[];
}

export async function fetchBotStatus(): Promise<BotStatusSettings> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/bot-status`, { method: 'GET' });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `HTTP ${response.status}`);
  return response.json();
}

export async function updateBotStatus(settings: BotStatusSettings): Promise<BotStatusSettings> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/bot-status`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings)
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `HTTP ${response.status}`);
  return response.json();
}

export interface SupportServerSettings {
  guildId: string | null;
  statusChannelId: string | null;
  betaRoleId: string | null;
  betaUserIds: string[];
  premiumRoleId: string | null;
  premiumUserIds: string[];
}

export interface SupportServerView {
  settings: SupportServerSettings;
  channels: { id: string; name: string }[];
  roles: { id: string; name: string; assignable: boolean }[];
  unreachable: boolean;
  betaUsers: { id: string; name: string | null }[];
  premiumOwners: { id: string; name: string | null }[] | null;
}

export async function fetchSupportServer(guildId?: string): Promise<SupportServerView> {
  const query = guildId ? `?guildId=${encodeURIComponent(guildId)}` : '';
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/support-server${query}`, { method: 'GET' });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `HTTP ${response.status}`);
  return response.json();
}

export async function updateSupportServer(settings: SupportServerSettings): Promise<SupportServerSettings> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/support-server`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings)
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `HTTP ${response.status}`);
  return response.json();
}

/** Erreurs identiques (même message, même source), regroupées par le bot. */
export interface BotErrorGroup {
  /** Une ligne du groupe : c'est elle qui désigne le groupe dans les requêtes. */
  id: string;
  message: string;
  source: string | null;
  count: number;
  firstAt: string;
  lastAt: string;
  status: 'open' | 'resolved' | 'regressed';
  fixedIn: string | null;
}

export interface BotErrorStats {
  days: { date: string; count: number }[];
  sources: { source: string | null; count: number }[];
  newSinceStart: number;
  startedAt: string;
}

export interface BotErrorOccurrence {
  guildId: string | null;
  userId: string | null;
  id: string;
  message: string;
  stack: string | null;
  source: string | null;
  createdAt: string;
}

export async function fetchBotErrorGroups(): Promise<{ groups: BotErrorGroup[] }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/errors?view=groups`, { method: 'GET' });
  if (!response.ok) throw new Error('Erreur chargement erreurs');
  return response.json();
}

export async function fetchBotErrorOccurrences(
  groupId: string,
  cursor: string | null = null,
): Promise<{ errors: BotErrorOccurrence[]; nextCursor: string | null }> {
  const params = new URLSearchParams({ group: groupId });
  if (cursor) params.set('cursor', cursor);
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/errors?${params.toString()}`, { method: 'GET' });
  if (!response.ok) throw new Error('Erreur chargement des occurrences');
  return response.json();
}

export async function fetchBotErrorStats(): Promise<BotErrorStats> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/errors?view=stats`, { method: 'GET' });
  if (!response.ok) throw new Error('Erreur chargement des statistiques');
  return response.json();
}

/** Marque un groupe corrigé dans la version courante, ou le rouvre. */
export async function setBotErrorResolved(groupId: string, resolved: boolean) {
  const query = new URLSearchParams({ group: groupId }).toString();
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/errors/resolve?${query}`, { method: resolved ? 'POST' : 'DELETE' });
  if (!response.ok) throw new Error('Impossible de changer le statut');
}

/** Purge un groupe, ou tout le journal sans groupe. */
export async function clearBotErrors(groupId?: string) {
  const query = groupId !== undefined ? `?${new URLSearchParams({ group: groupId }).toString()}` : '';
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/errors${query}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('Erreur suppression erreurs');
  return response.json();
}

// ─── Broadcast System ───

export interface BroadcastTranslations {
  en?: { title?: string; message?: string; footerText?: string };
}

export interface BroadcastPayload {
  title?: string;
  message: string;
  color?: string;
  thumbnailUrl?: string;
  imageUrl?: string;
  footerText?: string;
  target?: 'ALL' | 'ACTIVATED' | 'CUSTOM';
  targetGuilds?: string[];
  channelPref?: 'AUTO' | 'NEWS' | 'PUBLIC' | 'STAFF' | 'FALLBACK';
  /** 2 a 5 choix = sondage interserveur. */
  pollOptions?: string[];
  /** ISO 8601. */
  pollClosesAt?: string;
  /** Libellé du bouton = demande d'avis (bouton → formulaire), exclusif avec le sondage. */
  feedbackLabel?: string;
  /** Variante anglaise, envoyée aux serveurs configurés en anglais. */
  translations?: BroadcastTranslations;
  dryRun?: boolean;
  /** ISO 8601. Present = annonce programmee au lieu d'un envoi immediat. */
  scheduledAt?: string;
}

export interface BroadcastGuildChannel {
  id: string;
  name: string;
  type?: number;
  category: string | null;
  position: number;
}

export interface BroadcastSourceConfig {
  guildId: string;
  channelId: string;
}

export interface BroadcastSubscribeResult {
  guildId: string;
  guildName: string;
  channelId: string | null;
  channelName: string | null;
  status: 'SUBSCRIBED' | 'ALREADY_SUBSCRIBED' | 'SKIPPED' | 'FAILED';
  reason: string | null;
}

export interface BroadcastSubscribeAllSummary {
  total: number;
  subscribed: number;
  alreadySubscribed: number;
  skipped: number;
  failed: number;
  pending?: number;
  results: BroadcastSubscribeResult[];
}

export interface BroadcastGuildConfig {
  id: string;
  name: string;
  icon: string | null;
  memberCount: number;
  broadcastChannelId: string | null;
  broadcastChannelName: string | null;
  channelStatus: 'OK' | 'MISSING' | 'UNSET';
  channels: BroadcastGuildChannel[];
}

export interface BroadcastDelivery {
  id: string;
  broadcastId: string;
  guildId: string;
  guildName: string;
  channelId: string | null;
  channelName: string | null;
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  reason: string | null;
  messageId: string | null;
  createdAt: string;
}

export interface BroadcastResult {
  success: boolean;
  successCount: number;
  failCount: number;
  totalTargeted: number;
  dryRun?: boolean;
  scheduled?: boolean;
  scheduledAt?: string;
  broadcastId?: string;
  /** Avertissements non bloquants (image en HTTP, etc.). */
  warnings?: string[];
  /** Nombre de serveurs cibles sans salon de diffusion configure (simulation). */
  unconfiguredCount?: number;
  /** Echecs detailles, tronques a 50 entrees. */
  failures?: Omit<BroadcastDelivery, 'id' | 'broadcastId' | 'createdAt'>[];
}

export interface BroadcastLogEntry {
  id: string;
  sentBy: string;
  username?: string;
  avatarUrl?: string | null;
  title: string;
  message: string;
  color: string;
  thumbnailUrl: string | null;
  imageUrl: string | null;
  footerText: string | null;
  target: string;
  targetGuilds: string[];
  channelPref: string;
  pollOptions: string[];
  pollClosesAt: string | null;
  feedbackLabel: string | null;
  translations: BroadcastTranslations | null;
  successCount: number;
  failCount: number;
  totalTargeted: number;
  status: 'DRAFT' | 'SCHEDULED' | 'SENDING' | 'SENT' | 'CANCELLED' | 'FAILED';
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  cancelledBy: string | null;
  createdAt: string;
}

export interface BroadcastEmoji {
  key: string;
  discordName: string;
  formatted: string;
  unicode?: string;
}

export async function sendBroadcast(payload: BroadcastPayload): Promise<BroadcastResult> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || 'Erreur broadcast');
  }
  return response.json();
}

export interface BroadcastPollResults {
  options: { label: string; votes: number }[];
  total: number;
  closesAt: string | null;
  byGuild: { guildId: string; guildName: string; votes: number }[];
}

export async function fetchBroadcastPoll(broadcastId: string): Promise<BroadcastPollResults> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/${broadcastId}/poll`);
  if (!response.ok) throw new Error(m.adm_err_error_while_loading_the_results());
  return response.json();
}

export interface BroadcastFeedbackEntry {
  id: string;
  userId: string;
  guildId: string;
  guildName: string;
  content: string;
  createdAt: string;
}

export async function fetchBroadcastFeedback(broadcastId: string): Promise<{ feedbacks: BroadcastFeedbackEntry[] }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/${broadcastId}/feedback`);
  if (!response.ok) throw new Error('Erreur chargement des retours');
  return response.json();
}

export async function fetchBroadcastHistory(limit = 20): Promise<{ logs: BroadcastLogEntry[] }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast?limit=${limit}`);
  if (!response.ok) throw new Error('Erreur chargement historique');
  return response.json();
}

export async function deleteBroadcastLog(id: string): Promise<void> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error('Erreur suppression');
}

export async function fetchBroadcastEmojis(): Promise<{ emojis: BroadcastEmoji[] }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/emojis`);
  if (!response.ok) throw new Error('Erreur chargement emojis');
  return response.json();
}

export async function fetchBroadcastChannels(): Promise<{ guilds: BroadcastGuildConfig[]; sourceChannel?: BroadcastSourceConfig | null; sourceChannelEn?: BroadcastSourceConfig | null }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/channels`);
  if (!response.ok) throw new Error('Erreur chargement des salons de diffusion');
  return response.json();
}

export async function setBroadcastSource(
  guildId: string | null,
  channelId: string | null,
  lang: 'fr' | 'en' = 'fr',
): Promise<{ ok: boolean; sourceChannel: BroadcastSourceConfig | null; subscribeSummary?: BroadcastSubscribeAllSummary | null }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/source`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ guildId, channelId, lang }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erreur lors de la configuration du salon d'annonces source");
  }
  return response.json();
}

export async function subscribeAllBroadcastGuilds(): Promise<BroadcastSubscribeAllSummary> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/source/subscribe-all`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erreur lors de l'abonnement des serveurs");
  }
  return response.json();
}

export async function subscribeBroadcastGuild(guildId: string): Promise<BroadcastSubscribeResult> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/channels/${guildId}/subscribe`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erreur lors de l'abonnement du serveur");
  }
  return response.json();
}

export async function setBroadcastChannel(
  guildId: string,
  channelId: string | null,
): Promise<{ ok: boolean; subscription?: BroadcastSubscribeResult | null }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/channels/${guildId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channelId }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || 'Erreur lors de la configuration du salon');
  }
  return response.json();
}

export async function updateRecruitmentConfig(payload: Record<string, unknown>, guildId: string = authStore.selectedGuildId) {
  return dashboardMutation('/recruitment/config', {
    method: 'PATCH',
    payload,
    guildId,
    errorContext: 'API Error (Update Recruitment Config):'
  });
}

export async function fetchActivationCodes() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/activation-codes`, { method: 'GET' });
  if (!response.ok) throw new Error("Erreur lors du chargement des codes d'activation");
  return response.json();
}

export interface AccessGrant {
  /** PERMANENT : accès sans expiration. TRIAL/SUBSCRIPTION : nécessite durationMinutes. */
  accessType?: 'PERMANENT' | 'TRIAL' | 'SUBSCRIPTION';
  /** Durée en minutes, l'unité de stockage unique, du test de 30 min à l'essai de 15 jours. */
  durationMinutes?: number | null;
  label?: string | null;
}

export async function createActivationCode(grant: AccessGrant = {}) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/activation-codes`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(grant),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || m.adm_err_error_while_generating_the_activation_code());
  }
  return response.json();
}

export async function deleteActivationCode(id: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/activation-codes/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error("Erreur lors de la suppression du code d'activation");
  return response.json();
}

/** Prolonge l'accès à durée limitée d'un serveur (geste commercial, renouvellement). */
export async function extendAdminGuildAccess(guildId: string, minutes: number, accessType?: AccessGrant['accessType']) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/guilds/${guildId}/access/extend`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ minutes, accessType }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || m.adm_err_error_while_extending_the_access());
  }
  return response.json();
}

export async function reconcileStaffServers() {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/staff-servers/reconcile`, { method: 'POST' });
  if (!response.ok) throw new Error(m.adm_err_couldn_t_sync_the_staff_servers_try_again());
  return response.json();
}

export async function rescanAdminGuildStats(guildId: string, force = false) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/guilds/${guildId}/rescan-stats`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ force })
  });
  if (!response.ok) throw new Error(m.adm_err_couldn_t_start_the_statistics_rescan_try_again());
  return response.json();
}

export async function resyncAdminGuildData(guildId: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/guilds/${guildId}/resync-all`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || m.adm_err_couldn_t_start_the_full_sync_try_again());
  }
  return response.json();
}

export async function resetAdminGuildServerTemplate(guildId: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/guilds/${guildId}/reset-server-template`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || m.adm_err_couldn_t_reset_the_setup_try_again());
  }
  return response.json();
}

export async function skipAdminGuildOnboarding(guildId: string) {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/guilds/${guildId}/skip-onboarding`, {
    method: 'POST',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || m.adm_err_couldn_t_skip_the_walkthrough_try_again());
  }
  return response.json();
}

export async function activateGuildWithCode(code: string, guildId = authStore.selectedGuildId) {
  const response = await authorizedFetch(`${BASE_URL}/guilds/${guildId}/activate`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ code })
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || m.mdn_activation_failed());
  }
  return response.json();
}

// ── Médias de broadcast ─────────────────────────────────────────────────────
// Discord ne charge ni les URL `data:` ni les liens CDN signés, qui expirent.
// L'upload passe donc par Kotbo, qui héberge l'image derrière une URL stable.

export interface BroadcastMedia {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  url: string;
  uploadedBy: string;
  usageCount: number;
  createdAt: string;
}

export interface BroadcastMediaLibrary {
  media: BroadcastMedia[];
  usedBytes: number;
  quotaBytes: number;
}

export const BROADCAST_MEDIA_MAX_BYTES = 8 * 1024 * 1024;
export const BROADCAST_MEDIA_ACCEPTED = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** Lit un fichier en base64 nu (sans le préfixe `data:...;base64,`). */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const separator = result.indexOf(',');
      resolve(separator >= 0 ? result.slice(separator + 1) : result);
    };
    reader.onerror = () => reject(new Error('Lecture du fichier impossible'));
    reader.readAsDataURL(file);
  });
}

export async function uploadBroadcastMedia(file: File): Promise<BroadcastMedia> {
  if (!BROADCAST_MEDIA_ACCEPTED.includes(file.type)) {
    throw new Error(m.adm_err_unsupported_format({ type: file.type || m.adm_unknown() }));
  }
  if (file.size > BROADCAST_MEDIA_MAX_BYTES) {
    throw new Error(`Image trop lourde : ${Math.round(BROADCAST_MEDIA_MAX_BYTES / 1024 / 1024)} Mo maximum.`);
  }

  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/media`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type,
      data: await fileToBase64(file),
    }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erreur lors de l'upload de l'image");
  }
  return response.json();
}

export async function fetchBroadcastMedia(limit = 60): Promise<BroadcastMediaLibrary> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/media?limit=${limit}`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_images_try_again());
  return response.json();
}

export async function deleteBroadcastMedia(id: string): Promise<void> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/media/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error("Erreur lors de la suppression de l'image");
}

// ── Modèles d'annonce ───────────────────────────────────────────────────────

export interface BroadcastTemplate {
  id: string;
  name: string;
  title: string | null;
  message: string;
  color: string;
  thumbnailUrl: string | null;
  imageUrl: string | null;
  footerText: string | null;
  target: string;
  targetGuilds: string[];
  channelPref: string;
  translations: BroadcastTranslations | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export async function fetchBroadcastTemplates(): Promise<{ templates: BroadcastTemplate[] }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/templates`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_templates_try_again());
  return response.json();
}

export async function createBroadcastTemplate(payload: BroadcastPayload & { name: string }): Promise<BroadcastTemplate> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/templates`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || m.adm_err_couldn_t_create_the_template_try_again());
  }
  return response.json();
}

export async function deleteBroadcastTemplate(id: string): Promise<void> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/templates/${id}`, { method: 'DELETE' });
  if (!response.ok) throw new Error(m.adm_err_couldn_t_delete_the_template_try_again());
}

// ── Rapport de diffusion et annulation ──────────────────────────────────────

export async function fetchBroadcastDeliveries(
  broadcastId: string,
  status: 'ALL' | 'SENT' | 'FAILED' | 'SKIPPED' = 'ALL',
): Promise<{ deliveries: BroadcastDelivery[] }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/${broadcastId}/deliveries?status=${status}`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_broadcast_report_try_again());
  return response.json();
}

export async function cancelScheduledBroadcast(broadcastId: string): Promise<void> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/broadcast/${broadcastId}/cancel`, { method: 'POST' });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "Erreur lors de l'annulation");
  }
}

// ── Historique de santé ─────────────────────────────────────────────────────

export interface AdminHealthSample {
  t: number;
  heapUsed: number;
  heapTotal: number;
  rss: number;
  external: number;
  averagePing: number;
  onlineShards: number;
  totalShards: number;
  guilds: number;
  members: number;
  cpu: number;
  uptime: number;
}

export interface AdminHealthSeries {
  samples: AdminHealthSample[];
  intervalMs: number;
  heapTrendPerHour: number;
  peak: { heapUsed: number; rss: number; averagePing: number; cpu: number } | null;
}

export async function fetchAdminHealthSeries(minutes = 60): Promise<AdminHealthSeries> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/health/series?minutes=${minutes}`);
  if (!response.ok) throw new Error(m.adm_err_error_while_loading_the_health_history());
  return response.json();
}

// ── Journal d'audit ─────────────────────────────────────────────────────────

export interface AdminAuditEntry {
  id: string;
  actorId: string;
  actorName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  metadata: unknown;
  outcome: 'OK' | 'FAILED';
  ip: string | null;
  createdAt: string;
}

export interface AdminAuditQuery {
  action?: string;
  actorId?: string;
  targetId?: string;
  outcome?: 'OK' | 'FAILED';
  search?: string;
  sinceHours?: number;
  limit?: number;
  cursor?: string;
}

export async function fetchAdminAudit(query: AdminAuditQuery = {}): Promise<{
  entries: AdminAuditEntry[];
  nextCursor: string | null;
  /** Sur toute la fenêtre filtrée ; absent des pages suivantes. */
  totals?: { entries: number; failed: number; actors: number };
}> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/audit?${params.toString()}`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_log_try_again());
  return response.json();
}

export async function fetchAdminAuditActions(): Promise<{ actions: { action: string; count: number }[] }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/audit/actions`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_actions_try_again());
  return response.json();
}

export interface LinkedGroupAccount {
  userId: string;
  name: string | null;
  username: string | null;
  avatarUrl: string | null;
  guildCount: number;
}

export interface LinkedGroupLink {
  guildId: string;
  guildName: string;
  user1Id: string;
  user2Id: string;
  type: 'MANUAL' | 'AUTOMATIC';
  status: 'VALIDATED' | 'PENDING' | 'REJECTED';
  reason: string | null;
  createdAt: string;
}

export interface LinkedGroup {
  id: string;
  accounts: LinkedGroupAccount[];
  links: LinkedGroupLink[];
  guildCount: number;
  validatedCount: number;
  manualCount: number;
  lastLinkedAt: string;
}

export async function fetchAdminLinkedGroups(query: {
  search?: string;
  status?: 'VALIDATED' | 'PENDING';
  minAccounts?: number;
  offset?: number;
  limit?: number;
} = {}): Promise<{ groups: LinkedGroup[]; total: number; totalAccounts: number; truncated: boolean }> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/linked-accounts?${params.toString()}`);
  if (!response.ok) throw new Error(m.adm_err_couldn_t_load_the_duplicate_accounts_try_again());
  return response.json();
}

export interface ManualAchievementHolder {
  userId: string;
  unlockedAt: string;
  grantedBy: string | null;
  note: string | null;
}

export interface DiscordProfile {
  username: string | null;
  avatarUrl: string | null;
}

async function adminAchievementError(response: Response, fallback: string): Promise<Error> {
  const error = await response.json().catch(() => ({}));
  return new Error(error.error || fallback);
}

export async function fetchManualAchievements(): Promise<{
  holders: Record<string, ManualAchievementHolder[]>;
  profiles: Record<string, DiscordProfile>;
}> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/achievements`, { method: 'GET' });
  if (!response.ok) throw await adminAchievementError(response, m.adm_err_couldn_t_load_the_achievements_try_again());
  return response.json();
}

export async function grantManualAchievement(userId: string, achievementId: string, note: string): Promise<{
  holder: ManualAchievementHolder;
  profiles: Record<string, DiscordProfile>;
}> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/achievements/grants`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, achievementId, note }),
  });
  if (!response.ok) throw await adminAchievementError(response, m.adm_err_error_while_granting_the_achievement());
  return response.json();
}

export async function revokeManualAchievement(userId: string, achievementId: string): Promise<void> {
  const response = await authorizedFetch(
    `${API_BASE_URL}/api/admin/achievements/grants/${encodeURIComponent(achievementId)}/${userId}`,
    { method: 'DELETE' },
  );
  if (!response.ok) throw await adminAchievementError(response, m.adm_err_couldn_t_remove_the_achievement_try_again());
}

// ── Pages fonctionnalités du site vitrine (kotbo.fr) ─────────────────────────

export type FeaturePageLocale = 'fr' | 'en';

export interface FeaturePageSection {
  h2: string;
  body: string;
  points?: string[];
}

export interface FeaturePageText {
  name: string;
  title: string;
  description: string;
  h1: string;
  lead: string;
  sections: FeaturePageSection[];
  faq: { q: string; a: string }[];
}

export interface FeaturePage {
  id: string;
  key: string;
  slug: Record<FeaturePageLocale, string>;
  modules: string[];
  content: Record<FeaturePageLocale, FeaturePageText>;
  published: boolean;
  position: number;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Ce qui manque pour publier ; vide quand la page est publiable. */
  missing: string[];
}

export type FeaturePageInput = Pick<FeaturePage, 'slug' | 'modules' | 'content' | 'published' | 'position'> & { key?: string };

async function featurePageError(response: Response, fallback: string): Promise<Error> {
  const error = await response.json().catch(() => ({}));
  return new Error(error.error || fallback);
}

export async function fetchFeaturePages(): Promise<{
  pages: FeaturePage[];
  rebuildConfigured: boolean;
  modulesWithoutSeed: string[];
}> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/feature-pages`, { method: 'GET' });
  if (!response.ok) throw await featurePageError(response, 'Erreur lors du chargement des pages');
  return response.json();
}

export async function createFeaturePage(input: FeaturePageInput): Promise<FeaturePage> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/feature-pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await featurePageError(response, m.adm_err_error_while_creating_the_page());
  return (await response.json()).page;
}

export async function updateFeaturePage(id: string, input: FeaturePageInput): Promise<FeaturePage> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/feature-pages/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await featurePageError(response, 'Erreur lors de l’enregistrement de la page');
  return (await response.json()).page;
}

export async function deleteFeaturePage(id: string): Promise<void> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/feature-pages/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!response.ok) throw await featurePageError(response, 'Erreur lors de la suppression de la page');
}

export async function importFeaturePages(): Promise<{ created: number; published: number; skipped: number }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/feature-pages/import`, { method: 'POST' });
  if (!response.ok) throw await featurePageError(response, 'Erreur lors de l’import des pages');
  return response.json();
}

export interface SupportServerSettings {
  guildId: string | null;
  statusChannelId: string | null;
  betaRoleId: string | null;
  betaUserIds: string[];
  premiumRoleId: string | null;
  premiumUserIds: string[];
}

export interface SupportServerView {
  settings: SupportServerSettings;
  channels: { id: string; name: string }[];
  roles: { id: string; name: string; assignable: boolean }[];
  unreachable: boolean;
  betaUsers: { id: string; name: string | null }[];
  premiumOwners: { id: string; name: string | null }[] | null;
}

export async function fetchSupportServer(guildId?: string): Promise<SupportServerView> {
  const query = guildId ? `?guildId=${encodeURIComponent(guildId)}` : '';
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/support-server${query}`, { method: 'GET' });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `HTTP ${response.status}`);
  return response.json();
}

export async function updateSupportServer(settings: SupportServerSettings): Promise<SupportServerSettings> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/support-server`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings)
  });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? `HTTP ${response.status}`);
  return response.json();
}
