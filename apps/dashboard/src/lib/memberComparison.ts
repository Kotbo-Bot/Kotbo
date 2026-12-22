/**
 * Comparaison de deux fiches membres côte à côte : une ligne par mesure, et
 * pour chacune le côté qui l'emporte quand la question a un sens (plus de
 * messages, moins de sanctions). Une valeur inconnue ne désigne personne.
 */
import type { MemberActivityStats, MemberSummary } from './api/memberProfile';

export type ComparisonPrefer = 'high' | 'low' | 'none';
export type ComparisonSection = 'activity' | 'progress' | 'community' | 'moderation';

/** Ligne de la liste des membres, d'où part la comparaison. */
export type CompareMember = {
  id: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  guildJoinedAt: string | null;
  lastSeenAt: string | null;
  messageCount: number;
};

/** Ce que la liste et la fiche donnent d'un membre. */
export interface ComparisonSide {
  joinedAt: string | null;
  lastSeenAt: string | null;
  messageCount: number;
  summary: MemberSummary | null;
  insights: MemberActivityStats | null;
}

export interface ComparisonRow {
  key: string;
  section: ComparisonSection;
  /** `date` : valeurs en millisecondes depuis 1970. */
  kind: 'number' | 'date';
  a: number | null;
  b: number | null;
  best: 'a' | 'b' | null;
}

export function pickBest(a: number | null, b: number | null, prefer: ComparisonPrefer): 'a' | 'b' | null {
  if (a === null || b === null || a === b || prefer === 'none') return null;
  return (a > b) === (prefer === 'high') ? 'a' : 'b';
}

type Measure = {
  key: string;
  section: ComparisonSection;
  kind?: 'number' | 'date';
  prefer: ComparisonPrefer;
  read: (side: ComparisonSide) => number | null;
};

const time = (iso: string | null) => {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? null : ms;
};

/** Sanctions en cours : le signal de la fiche, absent quand il n'y en a aucune. */
const activeSanctions = (s: MemberSummary) => s.signals.find((signal) => signal.key === 'active_sanction')?.count ?? 0;

const fromSummary = (read: (s: MemberSummary) => number | null | undefined) =>
  (side: ComparisonSide) => (side.summary ? read(side.summary) ?? null : null);
const fromInsights = (read: (i: MemberActivityStats) => number) =>
  (side: ComparisonSide) => (side.insights ? read(side.insights) : null);

const MEASURES: Measure[] = [
  // L'arrivée la plus ancienne l'emporte : c'est l'ancienneté qu'on compare.
  { key: 'joined', section: 'activity', kind: 'date', prefer: 'low', read: (s) => time(s.joinedAt) },
  { key: 'last_seen', section: 'activity', kind: 'date', prefer: 'high', read: (s) => time(s.lastSeenAt) },
  { key: 'messages', section: 'activity', prefer: 'high', read: (s) => s.messageCount },
  { key: 'messages_90d', section: 'activity', prefer: 'high', read: fromInsights((i) => i.activity.totalMessages) },
  { key: 'voice_90d', section: 'activity', prefer: 'high', read: fromInsights((i) => i.activity.totalVoiceMinutes) },
  { key: 'active_days_90d', section: 'activity', prefer: 'high', read: fromInsights((i) => i.activity.activeDays) },
  { key: 'level', section: 'progress', prefer: 'high', read: fromSummary((s) => s.level?.level) },
  { key: 'reputation', section: 'progress', prefer: 'high', read: fromSummary((s) => s.reputation.received) },
  { key: 'balance', section: 'progress', prefer: 'high', read: fromSummary((s) => s.economy?.balance) },
  { key: 'invites_kept', section: 'progress', prefer: 'high', read: fromSummary((s) => s.invites.stillHere) },
  { key: 'suggestions', section: 'community', prefer: 'high', read: fromSummary((s) => s.community.suggestions) },
  { key: 'tickets', section: 'community', prefer: 'none', read: fromSummary((s) => s.support.tickets) },
  { key: 'giveaway_wins', section: 'community', prefer: 'none', read: fromSummary((s) => s.community.giveawayWins) },
  { key: 'active_sanctions', section: 'moderation', prefer: 'low', read: fromSummary(activeSanctions) },
  { key: 'warns', section: 'moderation', prefer: 'low', read: fromInsights((i) => i.risk.warnCount) },
];

export function buildMemberComparison(a: ComparisonSide, b: ComparisonSide): ComparisonRow[] {
  return MEASURES.map((measure) => {
    const valueA = measure.read(a);
    const valueB = measure.read(b);
    return {
      key: measure.key,
      section: measure.section,
      kind: measure.kind ?? 'number',
      a: valueA,
      b: valueB,
      best: pickBest(valueA, valueB, measure.prefer),
    };
  });
}
