/** Calculs purs des grilles du planning : aucune dépendance au DOM. */
import { layoutDay } from '../calendarLayout';
import type { PendingAbsence } from './types';

export const SNAP = 15;
export const SLOT = 30;
export const DAY = 1440;
/** Hauteur minimale d'un bloc, en minutes : en dessous il n'est plus cliquable. */
const MIN_SPAN = 20;

export const GHOST_KEY = ':ghost';

export type Span = { start: number; end: number };

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const snap = (v: number, step = SNAP) => Math.round(v / step) * step;

export function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Heure murale : `setMinutes` reste juste les jours de changement d'heure. */
export function slotDate(day: Date, minutes: number) {
  const d = startOfDay(day);
  d.setMinutes(minutes);
  return d;
}

export const sameDay = (a: Date, b: Date) => startOfDay(a).getTime() === startOfDay(b).getTime();

/** Portion d'un intervalle visible ce jour-là, en minutes depuis minuit ; null s'il n'y touche pas. */
export function daySpan(item: { start: Date; end: Date }, day: Date): Span | null {
  const from = startOfDay(day);
  const next = slotDate(day, DAY);
  const s = item.start.getTime();
  if (s >= next.getTime() || Math.max(item.end.getTime(), s + 1) <= from.getTime()) return null;
  const wall = (d: Date) => d.getHours() * 60 + d.getMinutes();
  const start = item.start < from ? 0 : wall(item.start);
  const end = item.end >= next ? DAY : wall(item.end);
  return { start, end: Math.max(end, start + MIN_SPAN) };
}

/** Minutes sous le pointeur, sur un axe qui va de `from` à `to`. */
export function minutesAt(pointer: number, origin: number, size: number, from = 0, to = DAY) {
  return from + clamp((pointer - origin) / size, 0, 1) * (to - from);
}

/** Créneau de 30 min contenant `minutes`. */
export function slotAt(minutes: number, from = 0, to = DAY) {
  return clamp(Math.floor(minutes / SLOT) * SLOT, from, to - SLOT);
}

export function selectionRange(a: number, b: number): Span {
  return { start: Math.min(a, b), end: Math.max(a, b) + SLOT };
}

/**
 * Début d'un élément lâché : pas de 15 min compté depuis son horaire d'origine
 * (`phase`), pour qu'un 10:10 changé de jour reste à 10:10.
 */
export function placeStart(raw: number, duration: number, phase = 0, from = 0, to = DAY) {
  const start = snap(raw - phase) + phase;
  // Plus long que la fenêtre : le borner le décalerait, on le laisse déborder.
  return duration > to - from ? start : clamp(start, from, to - duration);
}

/** Voies des éléments qui se chevauchent ; à début égal, le fantôme passe après. */
export function lanes(items: Array<Span & { key: string }>, ghost?: Span | null) {
  return layoutDay(ghost ? [...items, { key: GHOST_KEY, start: ghost.start + 0.001, end: ghost.end }] : items);
}

export function clashes(items: Array<Span & { title: string }>, ghost: Span) {
  return items.filter((e) => e.start < ghost.end && ghost.start < e.end).map((e) => e.title);
}

type Interval = { start: Date; end: Date };

/** Dernier jour touché : une fin à minuit appartient à la veille. */
export const lastDay = (item: Interval) => startOfDay(new Date(Math.max(item.end.getTime() - 1, item.start.getTime())));

/** Journée entière ou à cheval sur plusieurs jours : va dans la bande, pas dans les heures. */
export const isBanner = (item: Interval & { allDay: boolean }) => item.allDay || !sameDay(item.start, lastDay(item));

export type Bar<T> = {
  item: T;
  /** Indices de colonnes, bornes incluses. */
  from: number;
  to: number;
  row: number;
  /** Commence avant la première colonne, ou finit après la dernière. */
  before: boolean;
  after: boolean;
};

/** Range les barres sur le moins de lignes possible : par début, puis la plus longue d'abord. */
export function packBars<T extends Interval>(items: T[], days: Date[]): Bar<T>[] {
  const ends: number[] = [];
  return [...items]
    .sort((a, b) => startOfDay(a.start).getTime() - startOfDay(b.start).getTime() || b.end.getTime() - a.end.getTime())
    .flatMap((item) => {
      const covered = days.flatMap((day, i) => (daySpan(item, day) ? [i] : []));
      if (!covered.length) return [];
      const from = covered[0];
      const to = covered[covered.length - 1];
      let row = ends.findIndex((end) => end < from);
      if (row === -1) row = ends.length;
      ends[row] = to;
      return [{ item, from, to, row, before: item.start < startOfDay(days[from]), after: lastDay(item) > startOfDay(days[to]) }];
    });
}

export function coversDay(absence: Pick<PendingAbsence, 'start' | 'end'>, day: Date) {
  const d = startOfDay(day).getTime();
  return d >= startOfDay(absence.start).getTime() && (!absence.end || d <= startOfDay(absence.end).getTime());
}

export function coveredDays(absence: Pick<PendingAbsence, 'start' | 'end'>, days: Date[]) {
  return days.filter((d) => coversDay(absence, d));
}

/** Plage horaire de la frise d'équipe : 08:00–23:00, élargie aux heures pleines des blocs qui dépassent. */
export function visibleRange(spans: Span[], from = 8 * 60, to = 23 * 60): Span {
  return {
    start: Math.min(from, ...spans.map((s) => Math.floor(s.start / 60) * 60)),
    end: Math.min(DAY, Math.max(to, ...spans.map((s) => Math.ceil(s.end / 60) * 60))),
  };
}
