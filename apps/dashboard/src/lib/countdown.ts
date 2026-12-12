const MINUTE_MS = 60 * 1000;
/** En dessous de deux jours, les heures restent plus précises que « dans 1 jour ». */
const DAYS_FROM_HOURS = 48;

/**
 * Échéance future en temps relatif (« dans 12 minutes », « dans 3 heures », « dans
 * 5 jours »). Arrondie au-dessus en minutes, au plus proche au-delà : une échéance dans
 * 30 secondes ne s'annonce pas « dans 0 minute ». L'échéance passée est laissée à
 * l'appelant, qui sait ce qui la retient.
 */
export function countdown(dueAt: Date, now: Date, locale: string): string {
  const minutes = Math.max(1, Math.ceil((dueAt.getTime() - now.getTime()) / MINUTE_MS));
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'always' });
  if (minutes < 60) return format.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  return hours < DAYS_FROM_HOURS ? format.format(hours, 'hour') : format.format(Math.round(hours / 24), 'day');
}
