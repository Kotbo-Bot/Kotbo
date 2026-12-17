/**
 * Tournois, loteries et boosts d'XP vus par le planning : à quelle date ils tombent, et ce
 * que la fiche en montre. Sans accès à la base, pour se tester seul.
 */
import type { PlanningExtra } from './planningExtrasService.js';

type Range = { start: Date; end: Date };

const inRange = (range: Range, from: Date, to: Date | null) =>
  from.getTime() <= range.end.getTime() && (to ?? from).getTime() >= range.start.getTime();

export interface TournamentPlanningRow {
  id: string;
  title: string;
  description: string;
  status: string;
  scheduledAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  entrantCount: number;
}

/** Au début prévu tant qu'il n'est pas lancé, puis sur sa vraie période. */
export function tournamentPlanningItem(t: TournamentPlanningRow, range: Range): PlanningExtra | null {
  const from = t.startedAt ?? t.scheduledAt;
  if (t.status === 'CANCELLED' || !from) return null;
  const to = t.startedAt ? t.finishedAt : null;
  if (!inRange(range, from, to)) return null;
  return {
    kind: 'tournament',
    id: t.id,
    title: t.title,
    start: from.toISOString(),
    end: to?.toISOString() ?? null,
    description: t.description || null,
    href: '/tournaments',
    externalUrl: null,
    meta: { status: t.status, entrants: t.entrantCount },
  };
}

export interface LotteryPlanningRow {
  id: string;
  title: string;
  description: string;
  status: string;
  endsAt: Date;
  drawnAt: Date | null;
  ticketCount: number;
}

/** Au tirage : le réel s'il a eu lieu, sinon celui prévu. */
export function lotteryPlanningItem(l: LotteryPlanningRow, range: Range): PlanningExtra | null {
  const at = l.drawnAt ?? l.endsAt;
  if (l.status === 'CANCELLED' || !inRange(range, at, null)) return null;
  return {
    kind: 'lottery',
    id: l.id,
    title: l.title,
    start: at.toISOString(),
    end: null,
    description: l.description || null,
    href: '/lotteries',
    externalUrl: null,
    meta: { status: l.status, tickets: l.ticketCount },
  };
}

export interface XpBoostPlanningRow {
  id: string;
  label: string | null;
  multiplier: number;
  startsAt: Date;
  endsAt: Date;
  announceChannelId: string | null;
}

/**
 * Sur toute sa période, comme un événement. Sans nom, le titre reste vide :
 * le dashboard le compose avec le multiplicateur, dans la langue de la page.
 */
export function xpBoostPlanningItem(b: XpBoostPlanningRow, range: Range): PlanningExtra | null {
  if (!inRange(range, b.startsAt, b.endsAt)) return null;
  return {
    kind: 'xp_boost',
    id: b.id,
    title: b.label ?? '',
    start: b.startsAt.toISOString(),
    end: b.endsAt.toISOString(),
    description: null,
    href: '/leveling/gains',
    externalUrl: null,
    meta: { multiplier: b.multiplier, channelId: b.announceChannelId },
  };
}
