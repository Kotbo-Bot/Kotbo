/**
 * Calendrier des anniversaires, sans accès à la base ni à Discord.
 *
 * Seuls le jour et le mois sont connus : l'année de naissance n'est jamais
 * demandée. Un anniversaire du 29 février se fête le 1er mars les années non
 * bissextiles.
 */

export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

export interface BirthdayDate {
  day: number;
  month: number;
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Nombre de jours du mois, une année bissextile servant de référence pour accepter le 29 février. */
function daysInMonth(month: number): number {
  return new Date(Date.UTC(2000, month, 0)).getUTCDate();
}

export function isValidBirthday(day: number, month: number): boolean {
  if (!Number.isInteger(day) || !Number.isInteger(month)) return false;
  if (month < 1 || month > 12) return false;
  return day >= 1 && day <= daysInMonth(month);
}

/** Dates enregistrées qui se fêtent le jour donné. */
export function storedDatesCelebratedOn(today: CalendarDate): BirthdayDate[] {
  const dates: BirthdayDate[] = [{ day: today.day, month: today.month }];
  if (today.month === 3 && today.day === 1 && !isLeapYear(today.year)) {
    dates.push({ day: 29, month: 2 });
  }
  return dates;
}

/** Jour où une date enregistrée se fête l'année donnée. */
function celebrationDay(date: BirthdayDate, year: number): number {
  const month = date.month === 2 && date.day === 29 && !isLeapYear(year) ? 3 : date.month;
  const day = month === date.month ? date.day : 1;
  return Date.UTC(year, month - 1, day);
}

/** Jours restants avant la prochaine fête, zéro si c'est aujourd'hui. */
export function daysUntilBirthday(date: BirthdayDate, today: CalendarDate): number {
  const start = Date.UTC(today.year, today.month - 1, today.day);
  let next = celebrationDay(date, today.year);
  if (next < start) next = celebrationDay(date, today.year + 1);
  return Math.round((next - start) / 86_400_000);
}

/** Date du calendrier à cet instant dans le fuseau donné. */
export function localDateIn(instant: Date, timeZone: string): CalendarDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(instant);
  const read = (type: 'year' | 'month' | 'day') => Number(parts.find((part) => part.type === type)?.value);
  return { year: read('year'), month: read('month'), day: read('day') };
}

/** Heure (0 à 23) à cet instant dans le fuseau donné. */
export function localHourIn(instant: Date, timeZone: string): number {
  const hour = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(instant)
    .find((part) => part.type === 'hour')?.value;
  return Number(hour) % 24;
}

/** Date du calendrier décalée de `days` jours. */
export function addDays(date: CalendarDate, days: number): CalendarDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/**
 * Mois à lire pour trouver les fêtes des `days` prochains jours. Février suit
 * mars : un 29 février se fête le 1er mars les années non bissextiles.
 */
export function monthsToScan(today: CalendarDate, days: number): number[] {
  const span = Math.min(12, Math.ceil(days / 28) + 1);
  const months = Array.from({ length: span }, (_, offset) => ((today.month - 1 + offset) % 12) + 1);
  if (months.includes(3) && !months.includes(2)) months.push(2);
  return months;
}
