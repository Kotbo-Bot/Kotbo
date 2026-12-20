/**
 * adminInsights.ts
 *
 * Client des lectures transverses de la console admin
 * (`/api/admin/insights/*`) : activite de la flotte, fiche d'un serveur,
 * supervision AegisAI et Kotbo Vision, profil des requetes.
 */
import { m } from '../i18n';
import { API_BASE_URL, authorizedFetch } from './client';

async function read<T>(path: string): Promise<T> {
  const response = await authorizedFetch(`${API_BASE_URL}${path}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || m.adm_err_couldn_t_load_these_statistics_try_again());
  return body as T;
}

/** Repartition des messages : types, styles et longueurs. */
export interface ContentMix {
  messages: number;
  withLink: number;
  withMedia: number;
  withEmoji: number;
  typeText: number;
  typeImage: number;
  typeGif: number;
  typeVideo: number;
  typeSticker: number;
  typeFile: number;
  typeVoice: number;
  typePoll: number;
  styleReply: number;
  styleMention: number;
  styleThread: number;
  lenShort: number;
  lenMedium: number;
  lenLong: number;
}

// ── Activite de la flotte ────────────────────────────────────────────────────

export interface FleetTotals {
  messagesCount: number;
  reactionsCount: number;
  voiceMinutes: number;
  membersJoined: number;
  membersLeft: number;
  activeMembers: number;
  sanctionsCount: number;
}

export interface FleetChannel {
  channelId: string;
  guildId: string;
  name: string | null;
  type: number | null;
  categoryId: string | null;
  categoryName: string | null;
  guildName: string | null;
  messages: number;
  voiceMinutes: number;
}

export interface FleetActivity {
  days: number;
  series: (FleetTotals & { dateKey: string; activeGuilds: number })[];
  totals: FleetTotals;
  previousTotals: FleetTotals;
  /** Messages par jour de semaine (0 = lundi) et par heure UTC. */
  heat: number[][];
  guilds: { guildId: string; name: string | null; icon: string | null; memberCount: number; messages: number; voiceMinutes: number; activeMembers: number }[];
  measuredGuilds: number;
  silentGuilds: number;
  channels: FleetChannel[];
  categories: { categoryId: string | null; name: string | null; guildId: string; guildName: string | null; messages: number; voiceMinutes: number; channels: number }[];
  content: ContentMix;
}

export const fetchFleetActivity = (days = 30) => read<FleetActivity>(`/api/admin/insights/activity?days=${days}`);

// ── Recherche de messages ────────────────────────────────────────────────────

export interface FoundGuild {
  id: string;
  name: string | null;
  icon: string | null;
  memberCount: number;
}

export interface FoundMessage {
  id: string;
  guildId: string;
  guild: FoundGuild;
  channelId: string;
  channelName: string;
  messageId: string;
  authorId: string;
  authorName: string;
  authorAvatar: string | null;
  isBot: boolean;
  content: string;
  attachments: { name: string; url: string }[] | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
}

export interface MessageSearchResult {
  kind: 'link' | 'id' | 'text';
  linkGuild: FoundGuild | null;
  messages: FoundMessage[];
  hasMore: boolean;
}

export const searchAdminMessages = (query: string, offset = 0) =>
  read<MessageSearchResult>(`/api/admin/messages/search?q=${encodeURIComponent(query)}&offset=${offset}`);

export interface FoundUserGuild {
  id: string;
  name: string | null;
  icon: string | null;
  displayName: string | null;
  joinedAt: string | null;
  leftAt: string | null;
  lastSeenAt: string;
  present: boolean;
}
export interface FoundUser {
  userId: string;
  username: string | null;
  globalName: string | null;
  avatarUrl: string | null;
  isBot: boolean;
  guilds: FoundUserGuild[];
}
export interface UserSearchResult { truncated: boolean; users: FoundUser[]; }

export const searchAdminUsers = (query: string) =>
  read<UserSearchResult>(`/api/admin/users/search?q=${encodeURIComponent(query)}`);

// ── Fiche d'un serveur ───────────────────────────────────────────────────────

export interface GuildSheetDay {
  dateKey: string;
  messages: number;
  reactions: number;
  voiceMinutes: number;
  activeMembers: number;
  joined: number;
  left: number;
  totalMembers: number;
  peakOnline: number;
  sanctions: number;
  warns: number;
  timeouts: number;
  kicks: number;
  bans: number;
}

export interface GuildSheet {
  days: number;
  /** Faux quand le bot n'est plus sur le serveur : il ne reste que l'historique. */
  present: boolean;
  guild: {
    id: string;
    name: string | null;
    icon?: string | null;
    banner?: string | null;
    description?: string | null;
    ownerId?: string;
    memberCount?: number;
    createdAt?: string;
    joinedAt?: string | null;
    premiumTier?: number;
    boosts?: number;
    locale?: string;
    features?: string[];
    rolesCount?: number;
    emojisCount?: number;
    channelsCount?: number;
    shardId?: number;
    botIsAdmin?: boolean;
  };
  access: {
    activatedAt: string | null;
    activationCode: string | null;
    plan: string;
    accessType: string;
    accessExpiresAt: string | null;
    onboardingCompletedAt: string | null;
    stripeSubscriptionStatus: string | null;
    stripeCancelAtPeriodEnd: boolean;
    stripeCurrentPeriodEnd: string | null;
    createdAt: string;
  } | null;
  health: { score: number; signals: { tone: 'danger' | 'warning' | 'info' | 'success'; label: string }[] };
  totals: {
    messages: number;
    reactions: number;
    voiceMinutes: number;
    joined: number;
    left: number;
    sanctions: number;
    warns: number;
    timeouts: number;
    kicks: number;
    bans: number;
    activeMembersAvg: number;
    memberCount: number;
  };
  fleet: { rank: number | null; of: number; median: number };
  series: GuildSheetDay[];
  heat: number[][];
  channels: { channelId: string; name: string | null; type: number | null; categoryId: string | null; categoryName: string | null; messages: number; voiceMinutes: number; authors: number }[];
  categories: { categoryId: string | null; name: string | null; messages: number; voiceMinutes: number; channels: number }[];
  content: ContentMix;
  modules: { name: string; enabled: boolean; activatedAt: string | null; lastUsedAt: string | null }[];
  aegis: {
    enabled: boolean;
    reviewThreshold: number | null;
    autoThreshold: number | null;
    analyzed: number;
    toxic: number;
    severe: number;
    averageToxicity: number;
    detections: Record<string, number>;
  };
  vision: { lists: number; images: number; reviews: Record<string, number> };
  timeline: {
    id: string;
    kind: 'admin' | 'staff' | 'error' | 'billing' | 'feedback';
    at: string;
    title: string;
    detail: string;
    failed: boolean;
  }[];
}

export const fetchGuildSheet = (guildId: string, days = 30) => read<GuildSheet>(`/api/admin/insights/guilds/${guildId}?days=${days}`);

// ── Supervision AegisAI et Kotbo Vision ──────────────────────────────────────

export interface AiSupervision {
  days: number;
  aegis: {
    queue: { backend: 'redis' | 'memory' | 'stopped'; depth: number; active: number; concurrency: number; processed: number; failed: number; dropped: number };
    enabledGuilds: number;
    trainingConsentGuilds: number;
    analyzed: number;
    toxic: number;
    severe: number;
    late: number;
    pendingReviews: number;
    series: { dateKey: string; analyzed: number; toxic: number; severe: number; averageToxicity: number }[];
    emotions: { analyzed: number; joy: number; sad: number; anger: number; fear: number; surprise: number; neutral: number };
    kinds: Record<string, number>;
    status: Record<string, number>;
    actions: Record<string, number>;
    guilds: { guildId: string; name: string | null; analyzed: number; toxic: number; severe: number }[];
  };
  vision: {
    enabledLists: number;
    guildsWithLists: number;
    images: number;
    globalImages: number;
    newImages: number;
    imageSources: Record<string, number>;
    domains: number;
    globalDomains: number;
    textSamples: number;
    reviews: Record<string, number>;
    topDomains: { domain: string; hits: number; source: string; global: boolean; lastSeenAt: string }[];
  };
}

export const fetchAiSupervision = (days = 30) => read<AiSupervision>(`/api/admin/insights/ai?days=${days}`);

export interface AdminVisionImage {
  id: string;
  guildId: string | null;
  guildName: string | null;
  filename: string | null;
  thumb: string | null;
  source: string;
  status: 'BLOCKED' | 'ALLOWED';
  hits: number;
  lastSeenAt: string | null;
  createdAt: string;
  addedBy: string | null;
}

export const fetchAdminVisionImages = (opts: { thumbsOnly?: boolean; source?: string; limit?: number } = {}) => {
  const params = new URLSearchParams();
  if (opts.thumbsOnly) params.set('thumbs', '1');
  if (opts.source) params.set('source', opts.source);
  if (opts.limit) params.set('limit', String(opts.limit));
  const query = params.toString();
  return read<{ images: AdminVisionImage[] }>(`/api/admin/insights/ai/vision-images${query ? `?${query}` : ''}`);
};

// ── Renvoi de l'historique pour l'entraînement d'AegisAI ─────────────────────

export type AegisTrainingStatus = 'NEVER' | 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'INTERRUPTED';

export interface AegisTrainingGuild {
  guildId: string;
  name: string | null;
  consentAt: string | null;
  status: AegisTrainingStatus;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  channelsDone: number;
  channelsTotal: number;
  channelsSkipped: number;
  currentChannel: string | null;
  scanned: number;
  queued: number;
}

export interface AegisTraining {
  configured: boolean;
  queue: AiSupervision['aegis']['queue'];
  guilds: AegisTrainingGuild[];
}

export const fetchAegisTraining = () => read<AegisTraining>('/api/admin/aegis/training');

/** Sans `guildId`, tous les serveurs qui ont accepté l'entraînement. */
export async function startAegisTrainingSync(guildId?: string): Promise<{ started: string[]; alreadyRunning: string[] }> {
  const response = await authorizedFetch(`${API_BASE_URL}/api/admin/aegis/training/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(guildId ? { guildId } : {}),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || m.adm_err_couldn_t_start_the_resend_try_again());
  return body;
}

// ── Profil des requetes ──────────────────────────────────────────────────────

export interface QueryStats {
  uptimeSeconds: number;
  readReplicaConfigured: boolean;
  entries: { key: string; count: number; totalMs: number; maxMs: number; avgMs: number; slowCount: number; errorCount: number }[];
}

export const fetchQueryStats = (limit = 60) => read<QueryStats>(`/api/admin/query-stats?limit=${limit}`);

// ── Fiche serveur : membres ──────────────────────────────────────────────────

type AdminPerson = { userId: string; name: string; avatarUrl: string | null };
type AdminServerLabel = { guildId: string; name: string | null; iconUrl: string | null; tag: string | null };

export interface GuildMembersSheet {
  cohorts: { month: string; joined: number; stillHere: number | null; d1: number | null; d7: number | null; d30: number | null }[];
  profile: {
    humans: number;
    bots: number;
    accountAge: { known: number; buckets: { key: string; count: number }[] };
    locales: { locale: string; count: number }[];
    tags: (AdminServerLabel & { count: number })[];
    roles: { roleId: string; name: string; color: string | null; count: number }[];
  };
  topMembers: (AdminPerson & { messages: number; voiceMinutes: number; staff: boolean })[];
  staff: { declared: number; acting: number; idleDeclared: number; moderators: (AdminPerson & { sanctions: number; declared: boolean })[] };
  atRisk: { sanctions: (AdminPerson & { count: number })[]; toxic: (AdminPerson & { toxic: number; analyzed: number })[] };
  sources: { tracked: number; kinds: { kind: string; joined: number; retention: number | null }[]; links: { code: string; label: string | null; joined: number; retention: number | null; isVanity: boolean }[] } | null;
  newcomers: { joined: number; left24h: { count: number; rate: number | null } } | null;
  overlap: (AdminServerLabel & { shared: number })[];
}

export const fetchGuildMembersSheet = (guildId: string, days = 30) =>
  read<GuildMembersSheet>(`/api/admin/insights/guilds/${guildId}/members?days=${days}`);

export const fetchSharedMembers = (guildId: string, otherGuildId: string) =>
  read<{ members: { userId: string; name: string; username: string | null; avatarUrl: string | null }[] }>(`/api/admin/insights/guilds/${guildId}/overlap/${otherGuildId}`);
