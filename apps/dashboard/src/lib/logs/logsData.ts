/**
 * Couche d'accès de la page Journaux.
 *
 * L'API des journaux (`logs/activity`, `logs/entries`, `logs/views`,
 * `logs/roles/:id`, branche feat/logs-api) répond de préférence. Tant qu'elle
 * n'existe pas côté serveur, ou si elle échoue, chaque fonction retombe sur le
 * journal déjà chargé dans le store (`auditTrail`), paginé comme l'API le serait,
 * et les vues enregistrées restent dans ce navigateur. Le reste de la page ne
 * voit pas la différence.
 */
import type { AuditEntry } from '@kotbo/contracts';
import { dashboardRequest } from '../api/client';
import { authStore } from '../stores/auth.svelte';
import { dashboardStore } from '../stores/dashboard.svelte';
import { logEntryUser } from '../logEntryUser';
import { parseDetailsMetadata, renderLogPlainText } from '../logDetails';
import { m } from '../i18n';
import {
  applyFilters,
  bucketize,
  buildBuckets,
  granularityFor,
  inRange,
  periodRange,
  previousRange,
  summarize,
} from './logsView';
import type {
  LogBucket,
  LogEntry,
  LogFeedSource,
  LogFilters,
  LogGranularity,
  LogPeriod,
  LogSavedView,
  LogViewVisibility,
} from './types';

// ── Formes de l'API (miroir de packages/shared/src/logs/contract.ts) ────────
// À remplacer par un import de `@kotbo/shared` quand la branche feat/logs-api est fusionnée.

interface ApiBucket { key: string; label: string; from: string; to: string; count: number; topModule: string | null }
interface ApiActivity {
  buckets: ApiBucket[];
  granularity: LogGranularity;
  total: number;
  previousTotal: number;
  people: number;
  peakBucketKey: string | null;
  peakHour: number | null;
  averagePerDay: number;
}
interface ApiEntry {
  id: string; user: string; action: string; context: string; module: string; eventType: string;
  source: 'dashboard' | 'discord'; details: string; dateIso: string; channelId: string | null; sensitive: boolean;
}
interface ApiEntries { entries: ApiEntry[]; nextCursor: string | null }
interface ApiView {
  id: string; name: string; visibility: 'private' | 'team' | 'link'; ownerId: string; ownerName: string;
  shareToken: string | null; source: LogFeedSource; preset: string;
  filters: { who: string[]; module: string[]; channel: string[]; q: string };
  period: { preset: '7' | '30' | '90' | 'custom'; from?: string; to?: string };
  day: string | null; createdAt: string; updatedAt: string;
}

// ── Requête ─────────────────────────────────────────────────────────────

export interface LogQuery {
  source: LogFeedSource;
  period: LogPeriod;
  filters: LogFilters;
  /** Fenêtre plus étroite que la période (une case de la bande sélectionnée). */
  window?: { from: Date; to: Date } | null;
}

export interface LogActivityData {
  buckets: LogBucket[];
  granularity: LogGranularity;
  total: number;
  previousTotal: number;
  people: number;
  peakKey: string | null;
  peakHour: number | null;
}

export interface LogEntriesPage {
  entries: LogEntry[];
  nextCursor: string | null;
}

const PAGE_SIZE = 80;
/** Évite qu'un chargement très court ne clignote : un loader reste au moins ce temps affiché. */
const MIN_SHOWN_MS = 220;

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

async function atLeast<T>(work: Promise<T>): Promise<T> {
  const [value] = await Promise.all([work, new Promise((r) => setTimeout(r, MIN_SHOWN_MS))]);
  return value;
}

function apiPeriod(q: LogQuery): { preset: string; from?: string; to?: string } {
  if (q.window) return { preset: 'custom', from: q.window.from.toISOString(), to: q.window.to.toISOString() };
  if (q.period.key !== 'custom') return { preset: q.period.key };
  const range = periodRange(q.period);
  return { preset: 'custom', from: range.from.toISOString(), to: range.to.toISOString() };
}

function queryString(q: LogQuery, extra: Record<string, string> = {}): string {
  const p = new URLSearchParams({ source: q.source, preset: q.filters.preset, tz: timeZone(), ...extra });
  const period = apiPeriod(q);
  p.set('period', period.preset);
  if (period.from) p.set('from', period.from);
  if (period.to) p.set('to', period.to);
  for (const v of q.filters.who) p.append('who', v);
  for (const v of q.filters.mod) p.append('module', v);
  for (const v of q.filters.chan) p.append('channel', v);
  if (q.filters.q.trim()) p.set('q', q.filters.q.trim());
  return p.toString();
}

// ── Entrées ─────────────────────────────────────────────────────────────

const labels = () => ({ details: m.lg_details(), unknownChannel: m.lg_unknown_channel_name(), unknownRole: 'role-inconnu' });

/** Une entrée d'audit (API ou store) en entrée de la page. */
export function toLogEntry(raw: AuditEntry | ApiEntry): LogEntry {
  // Une action du staff nomme son auteur dans `user` ; les détails parlent du membre visé.
  // Un événement Discord, lui, écrit le membre concerné en tête des détails.
  const actor = raw.source === 'discord' ? logEntryUser(raw) : logEntryUser({ user: raw.user, details: '' });
  const lbl = labels();
  // Dans une action du staff, le membre écrit en tête des détails est celui qui est visé.
  const lead = raw.source === 'discord' ? null : logEntryUser({ user: '', details: raw.details });
  return {
    id: raw.id,
    source: raw.source === 'discord' ? 'discord' : 'staff',
    at: raw.dateIso,
    actor,
    verb: raw.action,
    target: lead?.userId ? { kind: 'member', id: lead.userId, label: lead.name } : null,
    detail: renderLogPlainText(raw.details.replace(/^[^|]+?\(<@!?\d{15,25}>\)\s*\|?\s*/, '').replace(/\|?\s*Salon:\s*<#\d+>\s*\|?/gi, ' | '), lbl).replace(/\s*\|\s*/g, ' · ').replace(/^[\s·]+|[\s·]+$/g, ''),
    rawDetails: raw.details,
    module: raw.module,
    channelId: parseDetailsMetadata(raw.details, lbl).extractedChannelId ?? raw.channelId,
    // Le store ne marque rien : le champ n'existe que dans les réponses de l'API.
    sensitive: 'sensitive' in raw ? raw.sensitive : false,
    undone: false,
    undoable: false,
    changes: [],
    eventType: raw.eventType,
  };
}

/** Le journal du store, tel que l'API le servirait : filtré, du plus récent au plus ancien. */
function storeEntries(source: LogFeedSource): LogEntry[] {
  return dashboardStore.state.auditTrail
    .filter((e) => (source === 'discord' ? e.source === 'discord' : e.source !== 'discord'))
    .map(toLogEntry)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

function localQuery(q: LogQuery) {
  const range = periodRange(q.period);
  const buckets = buildBuckets(range);
  const all = storeEntries(q.source);
  const inPeriod = inRange(all, range);
  const matching = applyFilters(inPeriod, q.source, q.filters, buckets, ['bucket']);
  return { range, buckets, all, matching };
}

function topModuleOf(entries: LogEntry[], b: LogBucket): string | null {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const t = new Date(e.at).getTime();
    if (t >= b.from.getTime() && t < b.to.getTime()) counts.set(e.module, (counts.get(e.module) ?? 0) + 1);
  }
  return [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
}

export async function fetchLogActivity(q: LogQuery): Promise<LogActivityData> {
  try {
    const res = await dashboardRequest<ApiActivity>(`/logs/activity?${queryString({ ...q, window: null })}`, { silent: true });
    if (res && Array.isArray(res.buckets)) {
      return {
        buckets: res.buckets.map((b) => ({ key: b.key, from: new Date(b.from), to: new Date(b.to), count: b.count, topModule: b.topModule })),
        granularity: res.granularity,
        total: res.total,
        previousTotal: res.previousTotal,
        people: res.people,
        peakKey: res.peakBucketKey,
        peakHour: res.peakHour,
      };
    }
  } catch {
    /* API absente ou en panne : repli local. */
  }
  const { range, buckets, all, matching } = localQuery(q);
  const counted = bucketize(matching, buckets).map((b) => ({ ...b, topModule: topModuleOf(matching, b) }));
  const previous = applyFilters(inRange(all, previousRange(range)), q.source, q.filters, buckets, ['bucket']);
  const s = summarize(matching, counted, previous.length);
  return {
    buckets: counted,
    granularity: granularityFor(range.days),
    total: s.total,
    previousTotal: previous.length,
    people: s.people,
    peakKey: s.peakBucket?.key ?? null,
    peakHour: s.peakHour,
  };
}

export async function fetchLogEntries(q: LogQuery, cursor: string | null = null): Promise<LogEntriesPage> {
  const run = async (): Promise<LogEntriesPage> => {
    try {
      const res = await dashboardRequest<ApiEntries>(`/logs/entries?${queryString(q, cursor ? { cursor } : {})}`, { silent: true });
      if (res && Array.isArray(res.entries)) return { entries: res.entries.map(toLogEntry), nextCursor: res.nextCursor };
    } catch {
      /* repli local */
    }
    const { matching } = localQuery(q);
    const win = q.window;
    const list = win
      ? matching.filter((e) => new Date(e.at).getTime() >= win.from.getTime() && new Date(e.at).getTime() < win.to.getTime())
      : matching;
    const offset = cursor ? Number(cursor) || 0 : 0;
    const next = offset + PAGE_SIZE;
    return { entries: list.slice(offset, next), nextCursor: next < list.length ? String(next) : null };
  };
  return atLeast(run());
}

/** Toutes les pages d'une requête, jusqu'à `cap` entrées (export). `truncated` : il en restait. */
export async function fetchAllLogEntries(q: LogQuery, cap = 5000): Promise<{ entries: LogEntry[]; truncated: boolean }> {
  const entries: LogEntry[] = [];
  let cursor: string | null = null;
  do {
    const page: LogEntriesPage = await fetchLogEntries(q, cursor);
    entries.push(...page.entries);
    cursor = page.nextCursor;
  } while (cursor && entries.length < cap);
  return { entries: entries.slice(0, cap), truncated: !!cursor || entries.length > cap };
}

/** Entrées du store plus récentes que `since`, pour la pastille « N nouvelles actions ». */
export function newerEntryCount(source: LogFeedSource, since: string | null, knownIds: Set<string>): number {
  if (!since) return 0;
  const t = new Date(since).getTime();
  return storeEntries(source).filter((e) => !knownIds.has(e.id) && new Date(e.at).getTime() > t).length;
}

// ── Vues enregistrées ───────────────────────────────────────────────────

const viewsKey = () => `kotbo:logs:views:${authStore.selectedGuildId ?? ''}`;

function readLocalViews(): LogSavedView[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(viewsKey()) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalViews(views: LogSavedView[]) {
  try {
    localStorage.setItem(viewsKey(), JSON.stringify(views));
  } catch {
    /* stockage plein ou refusé : la vue vit le temps de la page */
  }
}

const VIS_FROM_API: Record<ApiView['visibility'], LogViewVisibility> = { private: 'me', team: 'team', link: 'link' };
const VIS_TO_API: Record<LogViewVisibility, ApiView['visibility']> = { me: 'private', team: 'team', link: 'link' };

function fromApiView(v: ApiView): LogSavedView {
  return {
    id: v.id,
    name: v.name,
    visibility: VIS_FROM_API[v.visibility],
    owner: v.ownerName,
    mine: v.ownerId === authStore.user?.id,
    source: v.source,
    filters: { who: v.filters.who, mod: v.filters.module, chan: v.filters.channel, q: v.filters.q, preset: v.preset, bucket: v.day },
    period: { key: v.period.preset, from: v.period.from?.slice(0, 10), to: v.period.to?.slice(0, 10) },
  };
}

function toApiBody(v: Pick<LogSavedView, 'name' | 'visibility' | 'source' | 'filters' | 'period'>) {
  const period = v.period.key === 'custom'
    ? { preset: 'custom', from: v.period.from, to: v.period.to }
    : { preset: v.period.key };
  return {
    name: v.name,
    visibility: VIS_TO_API[v.visibility],
    source: v.source,
    preset: v.filters.preset,
    filters: { who: v.filters.who, module: v.filters.mod, channel: v.filters.chan, q: v.filters.q },
    period,
    day: v.filters.bucket,
  };
}

export async function fetchLogViews(): Promise<{ views: LogSavedView[]; shared: boolean }> {
  try {
    const res = await dashboardRequest<{ views: ApiView[] }>('/logs/views', { silent: true });
    if (res && Array.isArray(res.views)) return { views: res.views.map(fromApiView), shared: true };
  } catch {
    /* repli local */
  }
  return { views: readLocalViews(), shared: false };
}

type ViewDraft = Pick<LogSavedView, 'name' | 'visibility' | 'source' | 'filters' | 'period'>;

export async function saveLogView(draft: ViewDraft, existingId?: string): Promise<LogSavedView> {
  try {
    const res = await dashboardRequest<ApiView>(existingId ? `/logs/views/${existingId}` : '/logs/views', {
      method: existingId ? 'PUT' : 'POST',
      payload: toApiBody(draft),
      silent: true,
    });
    if (res?.id) return fromApiView(res);
  } catch {
    /* repli local */
  }
  const views = readLocalViews();
  const saved: LogSavedView = { ...draft, id: existingId ?? `local-${Date.now().toString(36)}`, owner: '', mine: true };
  writeLocalViews(existingId ? views.map((v) => (v.id === existingId ? { ...v, ...saved } : v)) : [...views, saved]);
  return saved;
}

// ── Fiche d'un rôle ─────────────────────────────────────────────────────

export interface LogRoleCardData {
  id: string;
  name: string;
  color: string;
  position: number;
  positionCount: number;
  memberCount: number | null;
  createdAt: string | null;
  hoist: boolean | null;
  mentionable: boolean | null;
  permissions: Array<{ key: string; label: string; granted: boolean; recentlyChanged: boolean }>;
  members: Array<{ id: string; displayName: string; avatarUrl: string | null }>;
  recentEntries: LogEntry[];
  /** Vrai quand la fiche vient de l'API : les compteurs et les membres sont alors fiables. */
  complete: boolean;
}

interface ApiRoleCard {
  id: string; name: string; color: string; position: number; positionCount: number; memberCount: number; createdAt: string;
  hoist: boolean; mentionable: boolean; permissions: LogRoleCardData['permissions'];
  members: Array<{ id: string; displayName: string; avatarUrl: string | null }>; recentEntries: ApiEntry[];
}

export async function fetchRoleCard(roleId: string): Promise<LogRoleCardData | null> {
  try {
    const res = await dashboardRequest<ApiRoleCard>(`/logs/roles/${encodeURIComponent(roleId)}`, { silent: true });
    if (res?.id) return { ...res, recentEntries: res.recentEntries.map(toLogEntry), complete: true };
  } catch {
    /* repli local */
  }
  const roles = dashboardStore.state.discordRoles;
  const role = roles.find((r) => r.id === roleId);
  if (!role) return null;
  const needle = role.name.toLowerCase();
  return {
    id: role.id,
    name: role.name,
    color: role.color && role.color !== '#000000' ? role.color : '#64748b',
    position: role.position ?? 0,
    positionCount: roles.length,
    memberCount: null,
    createdAt: null,
    hoist: null,
    mentionable: null,
    permissions: (role.permissions ?? []).map((p) => ({ key: p, label: p, granted: true, recentlyChanged: false })),
    members: [],
    recentEntries: storeEntries('staff').filter((e) => `${e.verb} ${e.detail}`.toLowerCase().includes(needle)).slice(0, 4),
    complete: false,
  };
}
