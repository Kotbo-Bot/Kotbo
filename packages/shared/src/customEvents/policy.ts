/**
 * Règles des événements personnalisés (type CUSTOM) : places et rappel. Les
 * réglages vivent dans `Event.config`, lus de la même façon par le bot et le dashboard.
 */

export const CUSTOM_EVENT_MAX_ENTRIES = 1000;
/** Délais de rappel proposés, en minutes avant le début. */
export const CUSTOM_EVENT_REMINDER_MINUTES = [15, 30, 60, 180, 1440] as const;

export const CUSTOM_EVENT_MAX_TEAM_SIZE = 10;

export interface CustomEventSettings {
  /** 0 = pas de limite. Compte des équipes quand `teamSize` dépasse 1. */
  maxEntries: number;
  /** 0 = pas de rappel. */
  reminderMinutes: number;
  /** Personnes par inscription, capitaine compris. 1 = en solo. */
  teamSize: number;
}

export function readCustomEventSettings(config: unknown): CustomEventSettings {
  const raw = (config && typeof config === 'object' ? config : {}) as Record<string, unknown>;
  const maxEntries = Math.trunc(Number(raw.maxEntries));
  const reminderMinutes = Number(raw.reminderMinutes);
  const teamSize = Math.trunc(Number(raw.teamSize));
  return {
    teamSize: Number.isFinite(teamSize) ? Math.min(CUSTOM_EVENT_MAX_TEAM_SIZE, Math.max(1, teamSize)) : 1,
    maxEntries: Number.isFinite(maxEntries) ? Math.min(CUSTOM_EVENT_MAX_ENTRIES, Math.max(0, maxEntries)) : 0,
    reminderMinutes: (CUSTOM_EVENT_REMINDER_MINUTES as readonly number[]).includes(reminderMinutes) ? reminderMinutes : 0,
  };
}

/** Pourquoi on ne peut plus s'inscrire, ou null si c'est ouvert. */
export function customEventBlocker(event: { status: string; config: unknown }, count: number): string | null {
  if (event.status === 'COMPLETED' || event.status === 'CANCELLED') return 'Les inscriptions sont fermées pour cet événement.';
  const { maxEntries } = readCustomEventSettings(event.config);
  if (maxEntries && count >= maxEntries) return `Cet événement est complet (${maxEntries} places).`;
  return null;
}

/** Vrai entre l'heure du rappel et le début : un événement commencé n'est plus rappelé. */
export function isCustomEventReminderDue(config: unknown, startsAt: Date, now: Date): boolean {
  const { reminderMinutes } = readCustomEventSettings(config);
  const left = startsAt.getTime() - now.getTime();
  return reminderMinutes > 0 && left > 0 && left <= reminderMinutes * 60_000;
}
