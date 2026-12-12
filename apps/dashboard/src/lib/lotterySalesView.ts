/**
 * Mise en forme des ventes d'une loterie pour ses graphiques. L'API les rend par heure
 * pleine en UTC ; ici elles passent dans le fuseau du lecteur.
 */
import type { LotterySalesStats } from '@kotbo/shared';

type Timeline = LotterySalesStats['timeline'];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Au-delà de cet écart entre la première et la dernière vente, la courbe passe par jour. */
const HOURLY_SPAN_MS = 48 * HOUR_MS;

export interface SalesOverTime {
  /** `hour` : `at` est le début de l'heure (ISO). `day` : `at` est le jour du lecteur (AAAA-MM-JJ). */
  by: 'hour' | 'day';
  points: Array<{ at: string; tickets: number }>;
}

export const readerTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Jour (AAAA-MM-JJ) et heure (0-23) d'un instant dans le fuseau donné. */
function localParts(date: Date, timeZone: string): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? '';
  return { day: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')) };
}

/** Jour suivant d'une date AAAA-MM-JJ, sans passer par un fuseau. */
function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
}

/** Tickets vendus de la première à la dernière vente, par heure ou par jour, creux compris. */
export function salesOverTime(timeline: Timeline, timeZone = readerTimeZone()): SalesOverTime {
  if (timeline.length === 0) return { by: 'hour', points: [] };
  const first = Date.parse(timeline[0].hour);
  const last = Date.parse(timeline[timeline.length - 1].hour);

  if (last - first <= HOURLY_SPAN_MS) {
    const sold = new Map(timeline.map((slot) => [Date.parse(slot.hour), slot.tickets]));
    const points = [];
    for (let at = first; at <= last; at += HOUR_MS) points.push({ at: new Date(at).toISOString(), tickets: sold.get(at) ?? 0 });
    return { by: 'hour', points };
  }

  const sold = new Map<string, number>();
  for (const slot of timeline) {
    const { day } = localParts(new Date(slot.hour), timeZone);
    sold.set(day, (sold.get(day) ?? 0) + slot.tickets);
  }
  const lastDay = localParts(new Date(last), timeZone).day;
  const points = [];
  for (let day = localParts(new Date(first), timeZone).day; day <= lastDay; day = nextDay(day)) points.push({ at: day, tickets: sold.get(day) ?? 0 });
  return { by: 'day', points };
}

/** Tickets vendus à chaque heure de la journée (0 à 23), tous jours confondus. */
export function salesByHourOfDay(timeline: Timeline, timeZone = readerTimeZone()): number[] {
  const hours = Array.from({ length: 24 }, () => 0);
  for (const slot of timeline) hours[localParts(new Date(slot.hour), timeZone).hour] += slot.tickets;
  return hours;
}
