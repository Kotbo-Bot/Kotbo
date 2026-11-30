/**
 * Grille du calendrier des anniversaires, sans dessin ni accès à la base : les
 * semaines complètes du mois et les membres placés au jour où ils sont fêtés.
 */
import { storedDatesCelebratedOn, type BirthdayDate, type CalendarDate } from './birthdayCalendar.js';

export interface GridCell extends CalendarDate {
  /** Faux pour les jours du mois d'avant ou d'après qui complètent les semaines. */
  inMonth: boolean;
}

/** Premier jour de la semaine : 0 pour dimanche, 1 pour lundi. */
export type WeekStart = 0 | 1;

/** Le dimanche ouvre la semaine en anglais, le lundi ailleurs (ISO 8601). */
export function weekStartFor(locale: string): WeekStart {
  return locale.toLowerCase().startsWith('en') ? 0 : 1;
}

/** Semaines complètes (sept jours) qui couvrent le mois, de quatre à six. */
export function monthGrid(year: number, month: number, weekStart: WeekStart): GridCell[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const lead = (first.getUTCDay() - weekStart + 7) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const weekCount = Math.ceil((lead + daysInMonth) / 7);

  const weeks: GridCell[][] = [];
  for (let week = 0; week < weekCount; week++) {
    const cells: GridCell[] = [];
    for (let weekday = 0; weekday < 7; weekday++) {
      const date = new Date(Date.UTC(year, month - 1, 1 - lead + week * 7 + weekday));
      cells.push({
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        inMonth: date.getUTCMonth() + 1 === month,
      });
    }
    weeks.push(cells);
  }
  return weeks;
}

/** Membres fêtés chaque jour du mois, dans l'ordre reçu. */
export function celebratedByDay(
  entries: Array<BirthdayDate & { userId: string }>,
  year: number,
  month: number,
): Map<number, string[]> {
  const byDay = new Map<number, string[]>();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let day = 1; day <= daysInMonth; day++) {
    const dates = storedDatesCelebratedOn({ year, month, day });
    const userIds = entries
      .filter((entry) => dates.some((date) => date.day === entry.day && date.month === entry.month))
      .map((entry) => entry.userId);
    if (userIds.length > 0) byDay.set(day, userIds);
  }
  return byDay;
}
