/**
 * Dates à retenir de la fiche d'un membre : son prochain anniversaire
 * d'arrivée sur le serveur, son anniversaire s'il l'a donné, et la fin de sa
 * sanction temporaire en cours. Sans accès à la base ni à Discord.
 *
 * Les jours se comptent dans le fuseau de la personne qui consulte la fiche.
 */
import {
  addDays,
  daysUntilBirthday,
  localDateIn,
  type BirthdayDate,
  type CalendarDate,
} from '../features/birthdayCalendar.js';

export type MemberKeyDate =
  | { kind: 'join_anniversary'; on: string; inDays: number; years: number }
  | { kind: 'birthday'; on: string; inDays: number }
  | { kind: 'sanction_end'; on: string; inDays: number; sanctionType: string; at: string };

export interface KeyDateInputs {
  now: Date;
  timeZone: string;
  joinedAt: Date | null;
  birthday: BirthdayDate | null;
  /** Fin la plus proche parmi les sanctions temporaires en cours. */
  sanctionEnd: { type: string; at: Date } | null;
}

const DAY_MS = 86_400_000;

const isoDay = (date: CalendarDate) =>
  `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;

const daysBetween = (from: CalendarDate, to: CalendarDate) =>
  Math.round((Date.UTC(to.year, to.month - 1, to.day) - Date.UTC(from.year, from.month - 1, from.day)) / DAY_MS);

/** Prochaine fête d'une date annuelle : jours restants et date du calendrier. */
function nextOccurrence(date: BirthdayDate, today: CalendarDate): { inDays: number; on: CalendarDate } {
  const inDays = daysUntilBirthday(date, today);
  return { inDays, on: addDays(today, inDays) };
}

export function buildKeyDates(input: KeyDateInputs): MemberKeyDate[] {
  const today = localDateIn(input.now, input.timeZone);
  const dates: MemberKeyDate[] = [];

  if (input.joinedAt && input.joinedAt.getTime() <= input.now.getTime()) {
    const joined = localDateIn(input.joinedAt, input.timeZone);
    let next = nextOccurrence(joined, today);
    // Arrivé aujourd'hui : le premier anniversaire est dans un an.
    if (next.on.year <= joined.year) {
      const later = nextOccurrence(joined, addDays(today, 1));
      next = { inDays: later.inDays + 1, on: later.on };
    }
    dates.push({ kind: 'join_anniversary', on: isoDay(next.on), inDays: next.inDays, years: next.on.year - joined.year });
  }

  if (input.birthday) {
    const next = nextOccurrence(input.birthday, today);
    dates.push({ kind: 'birthday', on: isoDay(next.on), inDays: next.inDays });
  }

  if (input.sanctionEnd && input.sanctionEnd.at.getTime() > input.now.getTime()) {
    const endDay = localDateIn(input.sanctionEnd.at, input.timeZone);
    dates.push({
      kind: 'sanction_end',
      on: isoDay(endDay),
      inDays: daysBetween(today, endDay),
      sanctionType: input.sanctionEnd.type,
      at: input.sanctionEnd.at.toISOString(),
    });
  }

  return dates.sort((a, b) => a.inDays - b.inDays);
}
