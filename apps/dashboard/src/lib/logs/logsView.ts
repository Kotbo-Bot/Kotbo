/**
 * Calculs purs de la page Journaux : période, cases de la bande d'activité,
 * filtres, regroupement par jour et lien de vue. Rien ici ne touche au réseau
 * ni au DOM, pour que tout reste testable.
 */
import {
  EMPTY_FILTERS,
  type LogBucket,
  type LogEntry,
  type LogFilters,
  type LogGranularity,
  type LogPeriod,
  type LogPeriodKey,
  type LogFeedSource,
} from './types';

const DAY_MS = 86_400_000;

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, n: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
}

/** `AAAA-MM-JJ` en heure locale. */
export function dayKey(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

export function parseDayKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface PeriodRange {
  from: Date;
  /** Exclusive : le lendemain minuit du dernier jour. */
  to: Date;
  days: number;
}

/** Fenêtre de dates d'une période ; une période personnalisée invalide retombe sur 7 jours. */
export function periodRange(period: LogPeriod, now = new Date()): PeriodRange {
  const today = startOfDay(now);
  const custom = period.key === 'custom' ? [parseDayKey(period.from ?? ''), parseDayKey(period.to ?? '')] : null;
  if (custom?.[0] && custom[1]) {
    const [a, b] = custom[0] <= custom[1] ? [custom[0], custom[1]] : [custom[1], custom[0]];
    const to = addDays(b, 1);
    return { from: a, to, days: Math.round((to.getTime() - a.getTime()) / DAY_MS) };
  }
  const days = period.key === '30' ? 30 : period.key === '90' ? 90 : 7;
  return { from: addDays(today, -(days - 1)), to: addDays(today, 1), days };
}

/** Période qui précède immédiatement `range`, de même durée. */
export function previousRange(range: PeriodRange): PeriodRange {
  return { from: addDays(range.from, -range.days), to: range.from, days: range.days };
}

export function granularityFor(days: number): LogGranularity {
  return days <= 14 ? 'day' : days <= 100 ? 'week' : 'month';
}

/** Cases vides de la bande, du plus ancien au plus récent. Les semaines se comptent depuis la fin. */
export function buildBuckets(range: PeriodRange, granularity = granularityFor(range.days)): LogBucket[] {
  const buckets: LogBucket[] = [];
  if (granularity === 'day') {
    for (let d = range.from; d < range.to; d = addDays(d, 1)) {
      buckets.push({ key: dayKey(d), from: d, to: addDays(d, 1), count: 0 });
    }
  } else if (granularity === 'week') {
    for (let end = range.to; end > range.from; end = addDays(end, -7)) {
      const from = addDays(end, -7) < range.from ? range.from : addDays(end, -7);
      buckets.unshift({ key: dayKey(from), from, to: end, count: 0 });
    }
  } else {
    let from = range.from;
    while (from < range.to) {
      const next = new Date(from.getFullYear(), from.getMonth() + 1, 1);
      const to = next > range.to ? range.to : next;
      buckets.push({ key: dayKey(from), from, to, count: 0 });
      from = next;
    }
  }
  return buckets;
}

export function bucketize(entries: LogEntry[], buckets: LogBucket[]): LogBucket[] {
  const out = buckets.map((b) => ({ ...b, count: 0 }));
  for (const entry of entries) {
    const t = new Date(entry.at).getTime();
    const bucket = out.find((b) => t >= b.from.getTime() && t < b.to.getTime());
    if (bucket) bucket.count++;
  }
  return out;
}

export function inRange(entries: LogEntry[], range: PeriodRange): LogEntry[] {
  const a = range.from.getTime();
  const b = range.to.getTime();
  return entries.filter((e) => {
    const t = new Date(e.at).getTime();
    return t >= a && t < b;
  });
}

// ── Raccourcis ──────────────────────────────────────────────────────────

export interface LogPreset {
  id: string;
  match: (entry: LogEntry) => boolean;
}

const SANCTIONS = /sanction|mod[ée]ration|moderation|ban|avertis/i;
const ROLES = /r[ôo]le|staff|grade/i;

/** Le module est du texte libre posé par le bot : les raccourcis le reconnaissent par mots-clés. */
export const PRESETS: Record<LogFeedSource, LogPreset[]> = {
  staff: [
    { id: 'all', match: () => true },
    { id: 'sensitive', match: (e) => e.sensitive },
    { id: 'sanctions', match: (e) => SANCTIONS.test(e.module) },
    { id: 'roles', match: (e) => ROLES.test(e.module) },
    { id: 'config', match: (e) => !SANCTIONS.test(e.module) && !ROLES.test(e.module) },
  ],
  discord: [
    { id: 'all', match: () => true },
    { id: 'messages', match: (e) => /message/i.test(e.module) },
    { id: 'members', match: (e) => /membre|member|arriv|accueil|r[ôo]le/i.test(e.module) },
    { id: 'voice', match: (e) => /vocal|voice/i.test(e.module) },
    { id: 'channels', match: (e) => /salon|channel/i.test(e.module) },
  ],
  audit: [
    { id: 'all', match: () => true },
    { id: 'messages', match: (e) => e.eventType === 'MESSAGE_UPDATE' },
    { id: 'members', match: (e) => e.eventType === 'MEMBER_UPDATE' },
    { id: 'roles', match: (e) => e.eventType === 'ROLE_UPDATE' },
    { id: 'channels', match: (e) => e.eventType.startsWith('CHANNEL') },
  ],
  automod: [
    { id: 'all', match: () => true },
    { id: 'block', match: (e) => e.eventType === 'BLOCK' },
    { id: 'timeout', match: (e) => e.eventType === 'TIMEOUT' },
    { id: 'alert', match: (e) => e.eventType === 'ALERT' },
  ],
};

export function presetOf(source: LogFeedSource, id: string): LogPreset {
  return PRESETS[source].find((p) => p.id === id) ?? PRESETS[source][0];
}

// ── Filtres ─────────────────────────────────────────────────────────────

export function entryMatchesQuery(entry: LogEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [entry.actor.name, entry.verb, entry.target?.label ?? '', entry.detail, entry.module].join(' ').toLowerCase();
  return hay.includes(q);
}

type Skip = 'who' | 'mod' | 'chan' | 'bucket';

/** Applique les filtres ; `skip` laisse de côté une dimension (pour compter ses propres options). */
export function applyFilters(
  entries: LogEntry[],
  source: LogFeedSource,
  filters: LogFilters,
  buckets: LogBucket[] = [],
  skip: Skip[] = [],
): LogEntry[] {
  const preset = presetOf(source, filters.preset);
  const bucket = filters.bucket ? buckets.find((b) => b.key === filters.bucket) : undefined;
  return entries.filter((e) => {
    if (!preset.match(e)) return false;
    if (!skip.includes('mod') && filters.mod.length && !filters.mod.includes(e.module)) return false;
    if (!skip.includes('who') && filters.who.length && !filters.who.includes(e.actor.name)) return false;
    if (!skip.includes('chan') && filters.chan.length && !filters.chan.includes(e.channelId ?? '')) return false;
    if (!entryMatchesQuery(e, filters.q)) return false;
    if (!skip.includes('bucket') && bucket) {
      const t = new Date(e.at).getTime();
      if (t < bucket.from.getTime() || t >= bucket.to.getTime()) return false;
    }
    return true;
  });
}

export function hasActiveFilters(filters: LogFilters): boolean {
  return !!(filters.who.length || filters.mod.length || filters.chan.length || filters.q.trim() || filters.preset !== 'all');
}

/** Nombre d'occurrences de chaque valeur, de la plus fréquente à la plus rare. */
export function countBy(entries: LogEntry[], pick: (e: LogEntry) => string | null | undefined): Array<[string, number]> {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const v = pick(e);
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

// ── Regroupement ────────────────────────────────────────────────────────

export interface LogDayGroup {
  key: string;
  date: Date;
  entries: LogEntry[];
}

/** Entrées triées de la plus récente à la plus ancienne, regroupées par jour local. */
export function groupByDay(entries: LogEntry[]): LogDayGroup[] {
  const sorted = [...entries].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  const groups: LogDayGroup[] = [];
  for (const entry of sorted) {
    const date = startOfDay(new Date(entry.at));
    const key = dayKey(date);
    const last = groups[groups.length - 1];
    if (last?.key === key) last.entries.push(entry);
    else groups.push({ key, date, entries: [entry] });
  }
  return groups;
}

export interface LogSummary {
  total: number;
  people: number;
  /** Variation en pourcent par rapport à la période précédente ; `null` sans point de comparaison. */
  deltaPct: number | null;
  peakBucket: LogBucket | null;
  /** Heure (0-23) la plus chargée. */
  peakHour: number | null;
}

export function summarize(entries: LogEntry[], buckets: LogBucket[], previousTotal: number): LogSummary {
  const peak = buckets.reduce<LogBucket | null>((best, b) => (b.count > (best?.count ?? 0) ? b : best), null);
  const hours = new Map<number, number>();
  for (const e of entries) {
    const h = new Date(e.at).getHours();
    hours.set(h, (hours.get(h) ?? 0) + 1);
  }
  const peakHour = [...hours.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return {
    total: entries.length,
    people: new Set(entries.map((e) => e.actor.userId ?? e.actor.name)).size,
    deltaPct: previousTotal > 0 ? Math.round(((entries.length - previousTotal) / previousTotal) * 100) : null,
    peakBucket: peak,
    peakHour: entries.length ? peakHour : null,
  };
}

// ── Vue « Par membre » ──────────────────────────────────────────────────

export interface LogTeamRow {
  name: string;
  userId: string | null;
  total: number;
  last: string;
  /** Une entrée par case de la bande. */
  cells: number[];
}

export function teamRows(entries: LogEntry[], buckets: LogBucket[]): LogTeamRow[] {
  const byActor = new Map<string, LogEntry[]>();
  for (const e of entries) {
    const key = e.actor.userId ?? e.actor.name;
    byActor.set(key, [...(byActor.get(key) ?? []), e]);
  }
  return [...byActor.values()]
    .map((list) => {
      const counted = bucketize(list, buckets);
      return {
        name: list[0].actor.name,
        userId: list[0].actor.userId,
        total: list.length,
        last: list.reduce((a, b) => (a > b.at ? a : b.at), ''),
        cells: counted.map((b) => b.count),
      };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

// ── Lien de vue ─────────────────────────────────────────────────────────

export interface LogViewState {
  source: LogFeedSource;
  period: LogPeriod;
  filters: LogFilters;
}

/** Paramètres d'URL d'une vue : seuls les réglages non par défaut y figurent. */
export function viewToParams(view: LogViewState): URLSearchParams {
  const p = new URLSearchParams();
  if (view.source !== 'staff') p.set('src', view.source);
  if (view.period.key !== '7') p.set('p', view.period.key);
  if (view.period.key === 'custom') {
    if (view.period.from) p.set('from', view.period.from);
    if (view.period.to) p.set('to', view.period.to);
  }
  const f = view.filters;
  if (f.preset !== 'all') p.set('preset', f.preset);
  if (f.who.length) p.set('who', f.who.join('|'));
  if (f.mod.length) p.set('mod', f.mod.join('|'));
  if (f.chan.length) p.set('chan', f.chan.join('|'));
  if (f.q.trim()) p.set('q', f.q.trim());
  if (f.bucket) p.set('day', f.bucket);
  return p;
}

const split = (v: string | null) => (v ? v.split('|').filter(Boolean) : []);

export function paramsToView(p: URLSearchParams): LogViewState {
  const src = p.get('src');
  const source: LogFeedSource = src && Object.hasOwn(PRESETS, src) ? (src as LogFeedSource) : 'staff';
  const pk = p.get('p');
  const key: LogPeriodKey = pk === '30' || pk === '90' || pk === 'custom' ? pk : '7';
  const from = p.get('from') ?? '';
  const to = p.get('to') ?? '';
  const period: LogPeriod = key === 'custom' ? (parseDayKey(from) && parseDayKey(to) ? { key, from, to } : { key: '7' }) : { key };
  const preset = p.get('preset');
  return {
    source,
    period,
    filters: {
      ...EMPTY_FILTERS,
      preset: PRESETS[source].some((x) => x.id === preset) ? preset! : 'all',
      who: split(p.get('who')),
      mod: split(p.get('mod')),
      chan: split(p.get('chan')),
      q: p.get('q') ?? '',
      bucket: /^\d{4}-\d{2}(-\d{2})?$/.test(p.get('day') ?? '') ? p.get('day') : null,
    },
  };
}

/** Deux vues sont « les mêmes » quand leurs réglages le sont (pour la pastille « modifiée »). */
export function sameView(a: LogViewState, b: LogViewState): boolean {
  return viewToParams(a).toString() === viewToParams(b).toString();
}

/** Trois « afficher plus » en dix secondes : le lecteur cherche à tout voir. */
export const isExpandBurst = (clicks: number[], now: number) => clicks.filter((t) => now - t < 10_000).length >= 3;
