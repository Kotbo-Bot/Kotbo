/**
 * Le mini rapport d'une question : pour chaque vue d'Analytics, un grand chiffre,
 * sa courbe, quelques repères et un classement, composés depuis les réponses de
 * l'API. Aucun modèle de langage : chaque vue a sa recette.
 */
import {
  fetchActivityAnalytics, fetchActivityCohorts, fetchActivityRankings, fetchAlertRules, fetchBoostAnalytics,
  fetchChannelHealthReport, fetchClimateAnalytics, fetchCommandAnalytics, fetchConcentration, fetchContentAnalytics,
  fetchConversationNetwork, fetchEngagement, fetchGhostOverview, fetchHeatmapComparison, fetchLifecycle, fetchMentionImpact,
  fetchModerationTrends, fetchOnboardingFunnel, fetchPulseData, fetchReactionRoleAnalytics, fetchReportSchedules,
  fetchResponseTimes, fetchRisingWords, fetchServerTagAnalytics, fetchSiteAnalytics, fetchStaffInsights,
  fetchWeeklyComparison, type ActivityAnalytics, type ActivityRankings, type AnalyticsQuery,
} from '../../api';
import { dateLocale, m } from '../../i18n';
import { DIMENSIONS, scoreLabel, type PulsePayload } from '../pulse/pulseFormat';
import { relativeDelta } from './analyticsFilters.svelte';
import { fmtDuration, fmtNumber, fmtPct } from './analyticsFormat';
import { summarizeDays, type StatMetric, type StatQuery } from './statsSearch';

export interface ReportItem {
  id: string;
  label: string;
  value: string;
  sub?: string;
  /** `<#salon>` ou `<@membre>` : remplace le nom dans le texte copié ou envoyé. */
  mention?: string;
  /** Ouvre la fiche correspondante. */
  open?: { kind: 'member' | 'channel'; id: string; name: string | null };
}

export interface ReportFact {
  label: string;
  value: string;
  sub?: string;
}

export interface StatReport {
  headline?: ReportFact;
  chart?: { label: string; dates: string[]; values: number[]; previous?: number[]; format: (v: number) => string };
  facts: ReportFact[];
  lists: Array<{ title: string; items: ReportItem[] }>;
  /** Constats tirés des chiffres par des règles, sans modèle de langage. */
  insights?: string[];
  /** Les vues qui prolongent la question. */
  next?: string[];
  /** Rien à chiffrer : une phrase dit pourquoi. */
  note?: string;
  /** Noms cités par les constats → mention Discord, pour le texte copié. */
  refs?: Record<string, string>;
}

export interface ReportRequest {
  view: string;
  parsed: StatQuery;
  query: AnalyticsQuery;
  days: number;
}

const minutes = (value: number) => (value >= 60 ? m.anx_unit_hours({ count: fmtNumber(Math.round(value / 60)) }) : m.anx_unit_minutes({ count: fmtNumber(Math.round(value)) }));
const num = (value: number) => fmtNumber(Math.round(value));
const pctOrDash = (value: number | null) => (value === null ? '–' : fmtPct(value));
const day = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' });

/** « Période précédente : 1 200 · +12 % » */
function versus(value: number, previous: number, format: (v: number) => string = num): string {
  const delta = relativeDelta(value, previous);
  const trend = delta === null ? '' : ` · ${delta > 0 ? '+' : ''}${fmtNumber(Math.round(delta))} %`;
  return `${m.anx_previous_period({ value: format(previous) })}${trend}`;
}

/** « X en hausse de 12 % » ; rien quand la période précédente est vide. */
function trend(label: string, value: number, previous: number): string[] {
  const delta = relativeDelta(value, previous);
  if (delta === null) return [];
  return [Math.abs(delta) < 3 ? m.anx_ins_trend_flat({ label }) : (delta > 0 ? m.anx_ins_trend_up : m.anx_ins_trend_down)({ label, pct: fmtNumber(Math.round(Math.abs(delta))) })];
}

const fact = (label: string, value: string | number, sub?: string): ReportFact => ({ label, value: typeof value === 'number' ? num(value) : value, sub });
const compared = (label: string, value: number, previous: number, format: (v: number) => string = num): ReportFact => ({ label, value: format(value), sub: versus(value, previous, format) });
const list = (title: string, items: ReportItem[]) => ({ title, items });
const item = (id: string, label: string, value: string | number, sub?: string): ReportItem => ({ id, label, value: typeof value === 'number' ? num(value) : value, sub });
const member = (id: string, name: string | null, value: string | number, sub?: string): ReportItem => ({
  ...item(id, name ?? m.an_member_fallback(), value, sub),
  mention: `<@${id}>`,
  open: { kind: 'member', id, name },
});
const channel = (id: string, name: string | null, value: string | number, sub?: string): ReportItem => ({
  ...item(id, `#${name ?? id}`, value, sub),
  mention: `<#${id}>`,
  open: { kind: 'channel', id, name },
});
const empty = (note: string): StatReport => ({ facts: [], lists: [], note });
const required = <T>(data: T | null | undefined): T => {
  if (!data) throw new Error(m.an_error_generic());
  return data;
};

const metricLabel = (metric: StatMetric) =>
  ({
    messages: m.anx_kpi_messages(), voiceMinutes: m.anx_alert_m_voice(), activeMembers: m.anx_kpi_active_members(),
    joined: m.anx_live_joins(), left: m.anx_growth_left(), netJoins: m.anx_metric_net_joins(),
  })[metric];

/** La mesure que montre une vue quand la question n'en nomme aucune. */
const VIEW_METRIC: Record<string, StatMetric> = { voice: 'voiceMinutes', members: 'activeMembers', growth: 'netJoins' };

async function activityReport({ view, parsed, query }: ReportRequest): Promise<StatReport> {
  const asked = parsed.metric ?? VIEW_METRIC[view] ?? 'messages';
  // « Les salons les plus actifs » se classe sur les messages.
  const metric: StatMetric = parsed.top && asked === 'activeMembers' ? 'messages' : asked;
  const joins = metric === 'joined' || metric === 'left' || metric === 'netJoins';
  const rankBy = metric === 'voiceMinutes' ? 'voice' : 'messages';
  const preferred = parsed.top ?? (view === 'channels' ? 'channels' : view === 'members' ? 'members' : null);
  const dimensions = joins ? [] : preferred ? [preferred] : (['members', 'channels'] as const);
  // Un classement refusé (offre, droits) ne prive pas du reste du rapport.
  const [activity, ...rankings] = await Promise.all([
    fetchActivityAnalytics(query),
    ...dimensions.map((d) => fetchActivityRankings(query, rankBy, d, parsed.topN ?? (preferred ? 10 : 3)).catch(() => null)),
  ]);
  const data = required<ActivityAnalytics>(activity);
  const k = data.kpis;
  const format = metric === 'voiceMinutes' ? minutes : num;
  if (metric === 'voiceMinutes' && !data.voiceAvailable) return empty(m.anx_top_unavailable());

  const dates = data.series.map((d) => d.dateKey);
  const read = (d: ActivityAnalytics['series'][number]) => (metric === 'netJoins' ? (d.joined ?? 0) - (d.left ?? 0) : (d[metric] ?? 0));
  const values = data.series.map(read);
  const readPrevious = (d: ActivityAnalytics['series'][number]) =>
    ({ messages: d.prevMessages, voiceMinutes: d.prevVoiceMinutes, activeMembers: d.prevActiveMembers ?? 0, joined: d.prevJoined ?? 0, left: d.prevLeft ?? 0, netJoins: (d.prevJoined ?? 0) - (d.prevLeft ?? 0) })[metric];
  const summary = summarizeDays(data.series.map((d) => ({ date: d.dateKey, value: read(d) })));

  let headline: ReportFact;
  if (metric === 'joined' || metric === 'left') headline = fact(metricLabel(metric), k[metric]);
  else if (metric === 'netJoins') headline = { label: metricLabel(metric), value: num(k.netJoins.value), sub: m.anx_previous_period({ value: num(k.netJoins.previous) }) };
  else headline = compared(metricLabel(metric), k[metric].value, k[metric].previous, format);

  const facts: ReportFact[] = [];
  const insights: string[] = [];
  const refs: Record<string, string> = {};
  const cmp = metric === 'messages' || metric === 'voiceMinutes' || metric === 'activeMembers' ? k[metric] : null;
  if (cmp) insights.push(...trend(metricLabel(metric), cmp.value, cmp.previous));
  if (summary) {
    // Une petite moyenne garde sa décimale : « 1,2 départ par jour » n'est pas « 1 ».
    const small = metric !== 'voiceMinutes' && Math.abs(summary.average) < 10;
    const average = fact(m.anx_ask_average(), small ? fmtNumber(Math.round(summary.average * 10) / 10) : format(summary.average), metricLabel(metric));
    // « Par jour » : la moyenne est la réponse, le total devient un repère.
    if (parsed.perDay) {
      facts.push({ ...headline, label: m.anx_ask_total() });
      headline = average;
    } else facts.push(average);
    facts.push(
      fact(m.anx_ask_best_day(), format(summary.best.value), day(summary.best.date)),
      fact(m.anx_ask_low_day(), format(summary.low.value), day(summary.low.date)),
    );
    // Moyenne par jour de la semaine (et non somme) : une période qui finit en cours de semaine ne fausse rien.
    if (data.series.length >= 14) {
      const sums = Array.from({ length: 7 }, () => ({ total: 0, count: 0 }));
      for (const d of data.series) {
        const slot = sums[new Date(`${d.dateKey}T12:00:00`).getDay()]!;
        slot.total += read(d);
        slot.count++;
      }
      const names = [m.anx_rep_day_0(), m.anx_rep_day_1(), m.anx_rep_day_2(), m.anx_rep_day_3(), m.anx_rep_day_4(), m.anx_rep_day_5(), m.anx_rep_day_6()];
      const means = sums.map((s, i) => ({ name: names[i]!, value: s.count ? s.total / s.count : 0 })).sort((a, b) => b.value - a.value);
      facts.push(fact(m.anx_ask_best_weekday(), means[0]!.name, `${format(means[0]!.value)} · ${m.anx_ask_average().toLowerCase()}`));
      insights.push(m.anx_ins_weekday({ day: means[0]!.name, value: format(means[0]!.value) }));
    }
    for (const a of (data.anomalies ?? []).filter((a) => a.metric === metric).slice(-2)) {
      if (a.driver) refs[`#${a.driver.name ?? a.driver.channelId}`] = `<#${a.driver.channelId}>`;
      const driver = a.driver ? m.anx_ins_driver({ name: a.driver.name ?? a.driver.channelId, share: fmtNumber(Math.round(a.driver.share)) }) : '';
      insights.push((a.direction === 'up' ? m.anx_ins_peak : m.anx_ins_dip)({ day: day(a.dateKey), value: format(a.value), expected: format(a.expected), driver }));
      facts.push(fact(a.direction === 'up' ? m.anx_ask_unusual_up() : m.anx_ask_unusual_down(), format(a.value), `${day(a.dateKey)} · ${m.anx_ask_usual({ value: format(a.expected) })}`));
    }
  }

  const lists = rankings.filter((r): r is ActivityRankings => r !== null && r.items.length > 0).map((ranking) => {
    const channels = ranking.dimension === 'channels';
    return list(
      channels ? m.anx_section_channels() : m.an_tab_members(),
      ranking.items.map((it) => (channels ? channel : member)(it.id, it.name, ranking.metric === 'voice' ? minutes(it.value) : num(it.value), m.anx_ask_share({ share: fmtNumber(Math.round((it.value / Math.max(1, ranking.total)) * 100)) }))),
    );
  });
  for (const ranking of rankings) {
    const top = ranking?.items.length && ranking.items.length >= 3 ? ranking.items[0]! : null;
    const share = top ? Math.round((top.value / Math.max(1, ranking!.total)) * 100) : 0;
    if (top && share >= 25) {
      const channels = ranking!.dimension === 'channels';
      const name = channels ? `#${top.name ?? top.id}` : (top.name ?? m.an_member_fallback());
      refs[name] = channels ? `<#${top.id}>` : `<@${top.id}>`;
      insights.push(m.anx_ins_concentration({ name, share: fmtNumber(share) }));
    }
  }
  if (parsed.perDay && dates.length <= 31) {
    lists.unshift(list(m.anx_ask_by_day(), data.series.map((d) => item(d.dateKey, day(d.dateKey), format(read(d)))).reverse()));
  }
  const others = (['messages', 'voiceMinutes', 'activeMembers'] as const)
    .filter((key) => key !== metric && (key !== 'voiceMinutes' || data.voiceAvailable))
    .map((key) => item(key, metricLabel(key), (key === 'voiceMinutes' ? minutes : num)(k[key].value), versus(k[key].value, k[key].previous, key === 'voiceMinutes' ? minutes : num)));
  lists.push(list(m.anx_ask_other(), [...others, item('joined', m.anx_live_joins(), k.joined), item('left', m.anx_growth_left(), k.left)]));
  if (parsed.why) {
    // « Pourquoi » : ce qui a le plus varié passe devant, puis les salons qui perdent de la vitesse.
    const moved = (['messages', 'voiceMinutes', 'activeMembers'] as const)
      .filter((key) => data.voiceAvailable || key !== 'voiceMinutes')
      .map((key) => ({ key, delta: relativeDelta(k[key].value, k[key].previous) ?? 0 }))
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    lists.unshift(list(m.anx_why_title(), moved.map(({ key }) => item(key, metricLabel(key), (key === 'voiceMinutes' ? minutes : num)(k[key].value), versus(k[key].value, k[key].previous, key === 'voiceMinutes' ? minutes : num)))));
    const health = await fetchChannelHealthReport(query).catch(() => null);
    const watch = (health?.channels ?? []).filter((r) => r.status === 'dead' || r.status === 'declining').sort((a, b) => a.score - b.score).slice(0, 5);
    if (watch.length) lists.splice(1, 0, list(m.anx_ask_to_watch(), watch.map((r) => channel(r.channelId, r.name, r.status === 'dead' ? m.anx_ch_dead() : m.anx_ch_declining(), `${num(r.messages)} ${m.anx_kpi_messages().toLowerCase()}`))));
  }

  return {
    headline,
    chart: dates.length > 1 ? { label: metricLabel(metric), dates, values, previous: parsed.compare ? data.series.map(readPrevious) : undefined, format } : undefined,
    insights: insights.slice(0, 4),
    refs,
    facts,
    // « Qui parle le plus » : le classement passe devant le détail jour par jour.
    lists: parsed.top ? [...lists].sort((a, b) => Number(b.title !== m.anx_ask_by_day()) - Number(a.title !== m.anx_ask_by_day())) : lists,
  };
}

async function heatmapReport({ parsed, days, query }: ReportRequest): Promise<StatReport> {
  const key = parsed.metric === 'voiceMinutes' ? 'voice' : 'messages';
  const data = required(await fetchHeatmapComparison(query.startDate ? { startDate: query.startDate, endDate: query.endDate } : { days }));
  const names = [m.anx_rep_day_0(), m.anx_rep_day_1(), m.anx_rep_day_2(), m.anx_rep_day_3(), m.anx_rep_day_4(), m.anx_rep_day_5(), m.anx_rep_day_6()];
  const fmt = (v: number) => (key === 'voice' ? minutes(v) : fmtNumber(Math.round(v * 10) / 10));
  const slots = names.flatMap((name, dow) => Array.from({ length: 24 }, (_, hour) => ({ id: `${dow}-${hour}`, label: `${name} ${hour} h`, value: data.current[dow]?.[hour]?.[key] ?? 0 })));
  const sorted = [...slots].sort((a, b) => b.value - a.value);
  if (!sorted[0]?.value) return empty(m.anx_ask_empty());
  const byDay = names.map((name, dow) => ({ name, value: slots.slice(dow * 24, dow * 24 + 24).reduce((s, c) => s + c.value, 0) })).sort((a, b) => b.value - a.value);
  return {
    headline: fact(m.anx_ask_best_slot(), sorted[0].label, `${fmt(sorted[0].value)} · ${data.timezone}`),
    facts: [fact(m.anx_ask_best_weekday(), byDay[0]!.name), fact(m.anx_ask_low_weekday(), byDay.at(-1)!.name)],
    lists: [list(m.anx_ask_top_slots(), sorted.slice(0, 5).map((s) => item(s.id, s.label, fmt(s.value))))],
  };
}

async function contentReport({ view, query }: ReportRequest): Promise<StatReport> {
  const data = required(await fetchContentAnalytics(query));
  const sum = (source: Record<string, number>, ...keys: string[]) => keys.reduce((s, k) => s + (source[k] ?? 0), 0);
  const total = (label: string, ...keys: string[]) => compared(label, sum(data.totals, ...keys), sum(data.previous, ...keys));
  const share = (label: string, key: string) => fact(label, fmtPct((sum(data.totals, key) / Math.max(1, data.totals.messages ?? 0)) * 100), num(sum(data.totals, key)));
  const named = (rows: Array<{ key: string; name: string | null; count: number }>) => rows.slice(0, 5).map((r) => item(r.key, r.name ?? r.key, r.count));

  if (view === 'emojis') {
    return {
      headline: total(m.anx_emojis_kpi_uses(), 'emojiUnicode', 'emojiGuild', 'emojiExternal'),
      facts: [total(m.anx_emojis_kpi_reactions(), 'reactUnicode', 'reactGuild', 'reactExternal')],
      lists: [list(m.anx_tab_emojis(), named(data.emojis)), list(m.anx_emojis_mode_reactions(), named(data.reactions))],
    };
  }
  if (view === 'stickers') {
    return { headline: total(m.anx_stickers_kpi_uses(), 'stickerGuild', 'stickerExternal', 'stickerStandard'), facts: [], lists: [list(m.anx_tab_stickers(), named(data.stickers))] };
  }
  if (view === 'gifs') {
    return {
      headline: total(m.anx_gif_kpi_count(), 'gifTenor', 'gifGiphy', 'gifUpload', 'gifOther'),
      facts: [],
      lists: [list(m.anx_gif_channels_title(), data.gifChannels.slice(0, 5).map((c) => channel(c.channelId, c.name, c.count)))],
    };
  }
  if (view === 'sites') {
    return { headline: total(m.anx_sites_kpi_messages(), 'withLink'), facts: [], lists: [list(m.anx_tab_sites(), data.domains.slice(0, 8).map((d) => item(d.domain, d.domain, d.count)))] };
  }
  return {
    headline: total(m.anx_kpi_messages(), 'messages'),
    facts: [share(m.anx_content_kpi_emoji(), 'withEmoji'), share(m.anx_content_kpi_reaction(), 'reactedMessages'), share(m.anx_content_kpi_link(), 'withLink'), share(m.anx_content_kpi_media(), 'withMedia'), share(m.anx_content_kpi_markdown(), 'withMarkdown')],
    lists: [list(m.anx_tab_emojis(), named(data.emojis))],
  };
}

async function moderationReport({ query }: ReportRequest): Promise<StatReport> {
  const data = required(await fetchModerationTrends(query));
  const types: Record<string, () => string> = { WARN: m.anx_mod_warn, TIMEOUT: m.anx_mod_timeout, KICK: m.anx_mod_kick, SOFTBAN: m.anx_mod_softban, TEMPBAN: m.anx_mod_tempban, BAN: m.anx_mod_ban };
  const values = data.byType.dates.map((_, i) => data.byType.series.reduce((s, t) => s + (t.values[i] ?? 0), 0));
  return {
    headline: compared(m.anx_fact_sanctions(), data.total, data.previousTotal),
    insights: trend(m.anx_fact_sanctions(), data.total, data.previousTotal),
    chart: data.byType.dates.length > 1 ? { label: m.anx_fact_sanctions(), dates: data.byType.dates, values, format: num } : undefined,
    facts: [fact(m.anx_modt_sanctioned(), data.recidivism.sanctioned), fact(m.anx_modt_recidivism(), pctOrDash(data.recidivism.rate)), fact(m.anx_modt_delay(), fmtDuration(data.reportDelay.medianSec))],
    lists: [
      list(m.anx_modt_by_type(), data.byType.series.map((t) => item(t.type, types[t.type.toUpperCase()]?.() ?? t.type, t.total))),
      list(m.anx_modt_moderators(), data.moderators.slice(0, 5).map((p) => member(p.userId, p.name, p.count))),
    ],
  };
}

async function staffReport({ query }: ReportRequest): Promise<StatReport> {
  const data = required(await fetchStaffInsights(query));
  const t = data.tickets;
  return {
    headline: compared(m.anx_staff_opened(), t.opened, t.previousOpened),
    insights: trend(m.anx_staff_opened(), t.opened, t.previousOpened),
    facts: [fact(m.anx_staff_first(), fmtDuration(t.firstResponseMedianSec)), fact(m.anx_staff_within1h(), pctOrDash(t.within1h)), fact(m.anx_staff_resolution(), fmtDuration(t.resolutionMedianSec)), fact(m.anx_staff_unresolved(), t.unresolved)],
    lists: [list(m.anx_section_staff(), [...data.staff].sort((a, b) => b.closed - a.closed).slice(0, 5).map((s) => member(s.userId, s.name, s.closed, `${m.anx_staff_first_short()} : ${fmtDuration(s.firstResponseMedianSec)}`)))],
  };
}

async function lifecycleReport({ view, query }: ReportRequest): Promise<StatReport> {
  const data = required(await fetchLifecycle(query));
  const labels = { new: m.anx_seg_new, regular: m.anx_seg_regular, casual: m.anx_seg_casual, reactivated: m.anx_seg_reactivated, declining: m.anx_seg_declining, dormant: m.anx_seg_dormant, silent: m.anx_seg_silent };
  const focus = view === 'churn' ? 'declining' : 'regular';
  return {
    headline: compared(labels[focus](), data.counts[focus] ?? 0, data.prevCounts[focus] ?? 0),
    facts: (Object.keys(labels) as Array<keyof typeof labels>).filter((s) => s !== focus).map((s) => compared(labels[s](), data.counts[s] ?? 0, data.prevCounts[s] ?? 0)),
    lists: [list(labels[focus](), (data.lists[focus] ?? []).slice(0, 5).map((p) => member(p.userId, p.name, m.anx_fact_days({ count: p.recentDays }))))],
  };
}

async function networkReport({ query }: ReportRequest): Promise<StatReport> {
  const data = required(await fetchConversationNetwork(query));
  const t = data.totals;
  return {
    headline: fact(m.anx_net_links(), t.links),
    facts: [fact(m.anx_net_members(), t.members), fact(m.anx_net_reciprocity(), pctOrDash(t.reciprocity)), fact(m.anx_net_isolated(), t.isolatedCount)],
    lists: [list(m.anx_net_pairs(), data.pairs.slice(0, 5).map((p) => ({ ...item(`${p.a.userId}-${p.b.userId}`, `${p.a.name ?? m.an_member_fallback()} · ${p.b.name ?? m.an_member_fallback()}`, p.replies + p.mentions, m.anx_net_pair_counts({ replies: p.replies, mentions: p.mentions })), mention: `<@${p.a.userId}> · <@${p.b.userId}>` })))],
  };
}

async function mentionReport({ query }: ReportRequest): Promise<StatReport> {
  const data = required(await fetchMentionImpact(query));
  const t = data.total;
  if (t.pings === 0) return empty(m.anx_mention_empty());
  const one = (v: number | null) => (v === null ? '–' : fmtNumber(Math.round(v * 10) / 10));
  const change = (before: number | null, after: number | null) => `${one(before)} → ${one(after)}`;
  const kinds = { everyone: () => '@everyone', here: () => '@here', role: m.anx_mention_role };
  return {
    headline: t.compared ? fact(m.anx_mention_leaves_after(), t.leavesAfter, m.anx_mention_leaves_before({ value: num(t.leavesBefore) })) : undefined,
    facts: [fact(m.anx_mention_count(), t.pings), fact(m.anx_mention_messages(), change(t.messagesBefore, t.messagesAfter), m.anx_mention_before_after()), fact(m.anx_mention_active(), change(t.activeBefore, t.activeAfter), m.anx_mention_before_after())],
    lists: [list(m.anx_mention_leaves_by_kind(), data.byKind.filter((k) => k.compared).map((k) => item(k.kind, kinds[k.kind](), change(k.leavesBefore, k.leavesAfter), `${m.anx_mention_count()} : ${num(k.pings)}`)))],
  };
}

type Builder = (request: ReportRequest) => Promise<StatReport>;

const BUILDERS: Record<string, Builder> = {
  heatmap: heatmapReport,
  content: contentReport,
  emojis: contentReport,
  stickers: contentReport,
  gifs: contentReport,
  sites: contentReport,
  formatting: contentReport,
  moderation: moderationReport,
  'mod-advanced': moderationReport,
  staff: staffReport,
  performance: staffReport,
  tickets: staffReport,
  lifecycle: lifecycleReport,
  churn: lifecycleReport,
  interactions: networkReport,
  social: networkReport,

  weekly: async () => {
    const data = required(await fetchWeeklyComparison({}));
    const now = data.thisWeek;
    const before = data.lastWeekToDate;
    return {
      headline: compared(m.anx_kpi_messages(), now.messages, before.messages),
      facts: [compared(m.anx_alert_m_voice(), now.voiceMinutes, before.voiceMinutes, minutes), compared(m.anx_live_joins(), now.joins, before.joins), compared(m.anx_growth_left(), now.leaves, before.leaves), compared(m.anx_fact_sanctions(), now.sanctions, before.sanctions)],
      lists: [],
    };
  },

  pulse: async () => {
    const data = required((await fetchPulseData()) as PulsePayload | null);
    if (!data.hasData) return empty(m.anx_ask_empty());
    return {
      headline: fact(m.an_tab_pulse(), `${data.current.score}/100`, scoreLabel(data.current.score)),
      chart: data.history.length > 1 ? { label: m.an_tab_pulse(), dates: data.history.map((p) => p.dateKey), values: data.history.map((p) => p.score), format: num } : undefined,
      facts: DIMENSIONS.map((d) => fact(d.label(), `${data.current[d.field]}/100`)),
      lists: [],
    };
  },

  commands: async ({ query }) => {
    const data = required(await fetchCommandAnalytics(query));
    return {
      headline: compared(m.anx_cmd_uses(), data.totals.uses, data.totals.previousUses),
      insights: trend(m.anx_cmd_uses(), data.totals.uses, data.totals.previousUses),
      chart: data.daily.length > 1 ? { label: m.anx_cmd_uses(), dates: data.daily.map((d) => d.dateKey), values: data.daily.map((d) => d.uses), previous: data.daily.map((d) => d.previous), format: num } : undefined,
      facts: [compared(m.anx_cmd_users(), data.totals.users, data.totals.previousUsers), fact(m.anx_cmd_distinct(), data.totals.commands), fact(m.anx_cmd_error_rate(), pctOrDash(data.totals.errorRate))],
      lists: [list(m.an_tab_commands(), data.commands.slice(0, 5).map((c) => item(c.name, `/${c.name}`, c.uses))), list(m.anx_cmd_top_users(), data.topUsers.slice(0, 3).map((u) => member(u.userId, u.name, u.uses)))],
    };
  },

  engagement: async ({ query }) => {
    const data = required(await fetchEngagement(query));
    const last = data.points.at(-1);
    if (!last) return empty(m.anx_ask_empty());
    return {
      headline: compared(m.anx_eng_dau(), last.dau, last.prevDau),
      insights: [...trend(m.anx_eng_dau(), last.dau, last.prevDau), ...trend(m.anx_eng_mau(), last.mau, last.prevMau)],
      chart: data.points.length > 1 ? { label: m.anx_eng_dau(), dates: data.points.map((p) => p.dateKey), values: data.points.map((p) => p.dau), previous: data.points.map((p) => p.prevDau), format: num } : undefined,
      facts: [compared(m.anx_eng_wau(), last.wau, last.prevWau), compared(m.anx_eng_mau(), last.mau, last.prevMau), fact(m.anx_eng_stickiness(), fmtPct((last.dau / Math.max(1, last.mau)) * 100))],
      lists: [],
    };
  },

  funnel: async ({ query }) => {
    const f = required(await fetchOnboardingFunnel(query)).overall;
    const rate = (value: number, base: number) => fmtPct((value / Math.max(1, base)) * 100, 0);
    return {
      headline: fact(m.anx_funnel_joined(), f.joined),
      facts: [fact(m.anx_funnel_stayed(), f.stayed, rate(f.stayed, f.joined)), fact(m.anx_funnel_first(), f.firstMessage, rate(f.firstMessage, f.joined)), fact(m.anx_funnel_active7(), f.active7, rate(f.active7, f.eligible7)), fact(m.anx_funnel_active30(), f.active30, rate(f.active30, f.eligible30)), fact(m.anx_funnel_median_first(), f.medianDaysToFirstMessage === null ? '–' : m.anx_fact_days({ count: f.medianDaysToFirstMessage }))],
      lists: [],
    };
  },

  cohorts: async ({ query }) => {
    const data = required(await fetchActivityCohorts(query));
    const rows = data.cohorts.filter((c) => c.size > 0);
    if (rows.length === 0) return empty(m.anx_ask_empty());
    return {
      headline: fact(m.anx_funnel_joined(), rows.reduce((s, c) => s + c.size, 0)),
      facts: [],
      lists: [list(m.anx_cohort_title(), rows.slice(-6).reverse().map((c) => {
        const kept = c.retention.filter((v): v is number => v !== null).at(-1) ?? null;
        return item(c.week, day(c.week), c.size, pctOrDash(kept));
      }))],
    };
  },

  responses: async (request) => {
    if (request.parsed.mentionImpact) return mentionReport(request);
    const { query } = request;
    const data = required(await fetchResponseTimes(query));
    return {
      headline: { label: m.anx_resp_median(), value: fmtDuration(data.total.medianSec), sub: m.anx_previous_period({ value: fmtDuration(data.previous.medianSec) }) },
      chart: data.daily.length > 1 ? { label: m.anx_resp_median(), dates: data.daily.map((d) => d.dateKey), values: data.daily.map((d) => d.medianSec ?? 0), format: fmtDuration } : undefined,
      facts: [fact(m.anx_resp_unanswered(), pctOrDash(data.total.unansweredRate)), compared(m.anx_resp_turns(), data.total.turns, data.previous.turns)],
      lists: [list(m.anx_section_channels(), data.channels.slice(0, 5).map((c) => channel(c.channelId, c.name, fmtDuration(c.medianSec), pctOrDash(c.unansweredRate))))],
    };
  },

  'channel-health': async ({ query }) => {
    const rows = required(await fetchChannelHealthReport(query)).channels;
    const labels = { dead: m.anx_ch_dead, declining: m.anx_ch_declining, saturated: m.anx_ch_saturated, quiet: m.anx_ch_quiet, healthy: m.anx_ch_healthy, growing: m.anx_ch_growing };
    const watch = rows.filter((r) => r.status === 'dead' || r.status === 'declining' || r.status === 'saturated').sort((a, b) => a.score - b.score);
    return {
      headline: fact(m.anx_ask_to_watch(), watch.length),
      facts: (Object.keys(labels) as Array<keyof typeof labels>).map((s) => fact(labels[s](), rows.filter((r) => r.status === s).length)),
      lists: [list(m.anx_ask_to_watch(), watch.slice(0, 6).map((r) => channel(r.channelId, r.name, labels[r.status](), `${num(r.messages)} ${m.anx_kpi_messages().toLowerCase()}`)))],
    };
  },

  concentration: async ({ parsed, query }) => {
    const data = required(await fetchConcentration(query, parsed.metric === 'voiceMinutes' ? 'voice' : 'messages'));
    const cur = data.current;
    if (!data.available || !cur) return empty(m.anx_top_unavailable());
    const prev = data.previous;
    return {
      headline: { label: m.anx_conc_top10(), value: fmtPct(cur.top10Share), sub: prev ? m.anx_previous_period({ value: fmtPct(prev.top10Share) }) : undefined },
      facts: [fact(m.anx_conc_top1(), fmtPct(cur.top1Share)), fact(m.anx_conc_half(), cur.membersForHalf), fact(m.anx_conc_gini(), fmtNumber(Math.round(cur.gini * 100) / 100))],
      lists: [],
    };
  },

  words: async ({ query }) => {
    const data = required(await fetchRisingWords(query));
    if (!data.enabled) return empty(m.anx_words_disabled());
    if (!data.hasData) return empty(m.anx_words_no_data());
    const words = (rows: typeof data.rising) => rows.slice(0, 5).map((w) => item(w.word, w.word, w.count));
    return { facts: [], lists: [list(m.anx_words_rising(), words(data.rising)), list(m.anx_words_fresh(), words(data.fresh)), list(m.anx_words_falling(), words(data.falling))] };
  },

  'reaction-roles': async ({ query }) => {
    const data = required(await fetchReactionRoleAnalytics(query));
    return {
      headline: compared(m.anx_rr_added(), data.totals.added, data.totals.previousAdded),
      insights: trend(m.anx_rr_added(), data.totals.added, data.totals.previousAdded),
      chart: data.daily.length > 1 ? { label: m.anx_rr_added(), dates: data.daily.map((d) => d.dateKey), values: data.daily.map((d) => d.added), previous: data.daily.map((d) => d.previousAdded), format: num } : undefined,
      facts: [compared(m.anx_rr_removed(), data.totals.removed, data.totals.previousRemoved), fact(m.anx_rr_net(), data.totals.net)],
      lists: [list(m.anx_tab_reaction_roles(), data.roles.slice(0, 5).map((r) => item(`${r.menuId}-${r.roleId}`, r.roleName ?? m.anx_rr_role_deleted(), r.added)))],
    };
  },

  boosts: async ({ days }) => {
    const data = required(await fetchBoostAnalytics(days));
    const series = data.series.filter((p) => p.boostCount !== null);
    return {
      headline: fact(m.boost_kpi_boosts(), data.boostCount, m.boost_tier_label({ tier: data.tier })),
      chart: series.length > 1 ? { label: m.boost_kpi_boosts(), dates: series.map((p) => p.date), values: series.map((p) => p.boostCount ?? 0), format: num } : undefined,
      facts: [fact(m.boost_kpi_boosters(), data.boosterCount), fact(m.boost_kpi_movements(), `+${data.started} / −${data.stopped}`)],
      lists: [],
    };
  },

  'server-tags': async ({ query }) => {
    const data = required(await fetchServerTagAnalytics({ includeBots: query.includeBots }));
    return {
      headline: fact(m.anx_tags_kpi_tagged(), data.taggedMembers, fmtPct((data.taggedMembers / Math.max(1, data.totalMembers)) * 100)),
      facts: [fact(m.anx_tags_kpi_own(), data.ownGuildTagged), fact(m.anx_tags_kpi_external(), data.externalTagged), fact(m.anx_tags_kpi_servers(), data.serverCount)],
      lists: [list(m.anx_tags_servers_title(), data.servers.slice(0, 5).map((s) => item(s.guildId, s.name ?? m.anx_tags_private_server({ id: s.guildId }), s.count, s.tag ?? undefined)))],
    };
  },

  ghosts: async () => {
    const { distribution } = required(await fetchGhostOverview());
    const c = distribution.counts;
    return {
      headline: fact(m.ghost_status_inactive(), c.INACTIVE, fmtPct((c.INACTIVE / Math.max(1, distribution.total)) * 100)),
      facts: [fact(m.ghost_status_spectator(), c.SPECTATOR), fact(m.ghost_status_active(), c.ACTIVE), fact(m.ghost_status_new(), c.NEW)],
      lists: [],
    };
  },

  climate: async ({ query }) => {
    const data = required(await fetchClimateAnalytics(query));
    if (!data.enabled) return empty(m.aegis_climate_off_title());
    return {
      headline: { label: m.aegis_metric_toxic_rate(), value: pctOrDash(data.current.toxicRate), sub: m.anx_previous_period({ value: pctOrDash(data.previous.toxicRate) }) },
      chart: data.daily.length > 1 ? { label: m.aegis_metric_toxic(), dates: data.daily.map((d) => d.dateKey), values: data.daily.map((d) => d.toxic), format: num } : undefined,
      facts: [compared(m.aegis_metric_analyzed(), data.current.analyzed, data.previous.analyzed), compared(m.aegis_metric_toxic(), data.current.toxic, data.previous.toxic)],
      lists: [list(m.aegis_channels_title(), data.channels.slice(0, 5).map((c) => channel(c.channelId, c.name, pctOrDash(c.toxicRate))))],
    };
  },

  website: async ({ days }) => {
    const { report } = required(await fetchSiteAnalytics(days));
    return {
      headline: compared(m.ste_views(), report.totals.views, report.previous.views),
      insights: [...trend(m.ste_views(), report.totals.views, report.previous.views), ...trend(m.ste_visitors(), report.totals.visitors, report.previous.visitors)],
      chart: report.daily.length > 1 ? { label: m.ste_views(), dates: report.daily.map((d) => d.date), values: report.daily.map((d) => d.views), format: num } : undefined,
      facts: [compared(m.ste_visitors(), report.totals.visitors, report.previous.visitors)],
      lists: [list(m.ste_top_pages(), report.pages.slice(0, 5).map((p) => item(p.path, p.path, p.views)))],
    };
  },

  alerts: async () => {
    const { rules, events } = required(await fetchAlertRules());
    return {
      headline: fact(m.anx_tab_alerts(), rules.filter((r) => r.enabled).length),
      facts: [],
      lists: [list(m.anx_tab_alerts(), rules.slice(0, 6).map((r) => item(r.id, r.name, events.filter((e) => e.ruleId === r.id).length)))],
    };
  },

  reports: async () => {
    const { schedules } = required(await fetchReportSchedules());
    return { headline: fact(m.anx_tab_reports(), schedules.filter((s) => s.enabled).length), facts: [], lists: [] };
  },
};

BUILDERS.emotions = BUILDERS.topics = BUILDERS.climate!;

const FOLLOW_UPS: Record<string, string[]> = {
  overview: ['weekly', 'pulse', 'growth'],
  messages: ['heatmap', 'channel-health', 'members'],
  voice: ['heatmap', 'members', 'channels'],
  members: ['engagement', 'lifecycle', 'concentration'],
  channels: ['channel-health', 'responses', 'heatmap'],
  growth: ['funnel', 'churn', 'cohorts'],
  heatmap: ['messages', 'engagement'],
  weekly: ['messages', 'growth', 'moderation'],
  pulse: ['engagement', 'channel-health', 'climate'],
  engagement: ['lifecycle', 'cohorts', 'churn'],
  lifecycle: ['churn', 'ghosts', 'engagement'],
  churn: ['lifecycle', 'ghosts', 'funnel'],
  funnel: ['cohorts', 'growth', 'ghosts'],
  cohorts: ['funnel', 'churn'],
  'channel-health': ['channels', 'responses', 'messages'],
  responses: ['channel-health', 'staff', 'tickets'],
  moderation: ['mod-advanced', 'climate', 'staff'],
  climate: ['moderation', 'channel-health'],
  tickets: ['responses', 'staff', 'performance'],
  staff: ['tickets', 'performance', 'moderation'],
  content: ['emojis', 'gifs', 'sites'],
  commands: ['members', 'engagement'],
};

/** Les vues sans recette propre (aperçu, messages, vocal, direct, comparaison, salons…) se lisent sur l'activité. */
export async function buildReport(request: ReportRequest): Promise<StatReport> {
  const report = await (BUILDERS[request.view] ?? activityReport)(request);
  return { ...report, next: FOLLOW_UPS[request.view]?.filter((id) => id !== request.view) };
}
