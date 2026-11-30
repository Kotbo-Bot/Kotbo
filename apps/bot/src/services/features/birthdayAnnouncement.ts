/**
 * Annonce des anniversaires, sans accès à la base ni à Discord : choix du
 * message, liste des membres fêtés, heure d'envoi, calendrier du mois et
 * courbe des inscriptions.
 */
import type { BotLocale } from '../../utils/i18n.js';
import type { BirthdayDate } from './birthdayCalendar.js';

/**
 * Tire un message parmi ceux qui sont écrits. Plusieurs variantes évitent de
 * répéter la même phrase à chaque anniversaire. `null` : aucun message écrit,
 * l'appelant prend le texte par défaut.
 */
export function pickMessage(templates: Array<string | null>, random: () => number = Math.random): string | null {
  const written = templates.filter((template): template is string => !!template?.trim());
  if (written.length === 0) return null;
  return written[Math.min(written.length - 1, Math.floor(random() * written.length))];
}

/** Mentions reliées dans la langue du serveur : « <@1>, <@2> et <@3> ». */
export function joinMentions(userIds: string[], locale: BotLocale): string {
  return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(userIds.map((id) => `<@${id}>`));
}

/**
 * L'annonce part à l'heure choisie, puis reste due le reste de la journée :
 * un bot redémarré à 10 h fête encore ceux de 9 h.
 */
export function isAnnounceDue(localHour: number, announceHour: number): boolean {
  return localHour >= announceHour;
}

/** Anniversaires d'un mois rangés par jour, pour le calendrier. */
export function birthdaysByDay(entries: Array<BirthdayDate & { userId: string }>): Array<{ day: number; userIds: string[] }> {
  const byDay = new Map<number, string[]>();
  for (const entry of entries) byDay.set(entry.day, [...(byDay.get(entry.day) ?? []), entry.userId]);
  return [...byDay.entries()]
    .sort(([a], [b]) => a - b)
    .map(([day, userIds]) => ({ day, userIds }));
}

/** Inscriptions des `months` derniers mois (UTC), du plus ancien au mois en cours, mois vides compris. */
export function signupsByMonth(createdAt: Date[], now: Date, months: number): Array<{ month: string; count: number }> {
  const key = (year: number, monthIndex: number) => `${year}-${String(monthIndex + 1).padStart(2, '0')}`;
  const buckets = new Map<string, number>();
  for (let offset = months - 1; offset >= 0; offset--) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
    buckets.set(key(date.getUTCFullYear(), date.getUTCMonth()), 0);
  }
  for (const date of createdAt) {
    const bucket = key(date.getUTCFullYear(), date.getUTCMonth());
    if (buckets.has(bucket)) buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
  }
  return [...buckets.entries()].map(([month, count]) => ({ month, count }));
}
