/** Calculs du sélecteur de date. Toujours par `setDate` : une journée ne fait pas 24 h au changement d'heure. */
export function addDays(date: Date, n: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + n);
  return next;
}

/** Lundi de la semaine, à minuit. */
export function mondayOf(date: Date): Date {
  const monday = addDays(date, -((date.getDay() + 6) % 7));
  monday.setHours(0, 0, 0, 0);
  return monday;
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Six semaines à partir du lundi qui précède (ou est) le 1er du mois. */
export function monthCells(year: number, monthIndex: number): Date[] {
  const first = mondayOf(new Date(year, monthIndex, 1));
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
}

export function yearsPage(year: number): number[] {
  const from = Math.floor(year / 12) * 12;
  return Array.from({ length: 12 }, (_, i) => from + i);
}
