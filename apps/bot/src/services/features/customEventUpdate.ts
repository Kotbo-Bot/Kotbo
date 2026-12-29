/** Modification d'un événement hors du dashboard : dates contrôlées, réglages rangés dans `Event.config`. */
import type { Event, Prisma } from '@prisma/client';
import { UserFacingError } from '../../utils/userFacingError.js';

/** Réglages d'un événement personnalisé ou d'un tournoi rapide, tels que la publication les relit. */
export interface CustomEventConfigChanges {
  createDiscordEvent?: boolean;
  location?: string;
  endTime?: string;
  maxEntries?: number;
  reminderMinutes?: number;
}

/** Réglages actuels, avec les seuls changements fournis. */
export function mergeEventConfig(config: unknown, changes: CustomEventConfigChanges): Prisma.InputJsonObject {
  const current = config && typeof config === 'object' && !Array.isArray(config) ? config as Prisma.InputJsonObject : {};
  const { createDiscordEvent, location, endTime, maxEntries, reminderMinutes } = changes;
  const provided = Object.entries({ createDiscordEvent, location, endTime, maxEntries, reminderMinutes })
    .filter((entry): entry is [string, string | number | boolean] => entry[1] !== undefined);
  return { ...current, ...Object.fromEntries(provided) };
}

function parseDate(value: string, label: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new UserFacingError(`${label} illisible : attendu une date ISO, par exemple 2026-06-30T18:00:00Z.`);
  return date;
}

type EventDates = { start?: string | Date | null; end?: unknown };
const toMinute = (value: unknown) => value ? Math.floor(new Date(value as string | Date).getTime() / 60_000) : NaN;

/**
 * Refuse un début passé ou une fin qui ne le suit pas. Seules les dates modifiées sont jugées,
 * à la minute près (précision du champ du dashboard) : un événement déjà passé reste modifiable.
 */
export function assertEventDates(next: EventDates, previous: EventDates = {}, now = new Date()): void {
  const start = toMinute(next.start);
  const end = toMinute(next.end);
  const moved = !Object.is(start, toMinute(previous.start));
  if (moved && start < toMinute(now)) throw new UserFacingError('La date de début est déjà passée.');
  if ((moved || !Object.is(end, toMinute(previous.end))) && end <= start) {
    throw new UserFacingError('La date de fin doit suivre la date de début : précise les deux.');
  }
}

/** Champs à écrire pour déplacer ou régler un événement. Lève si la demande n'a pas de sens pour lui. */
export function buildEventUpdate(
  event: Pick<Event, 'type' | 'triggerType' | 'triggerValue' | 'config'>,
  changes: Omit<CustomEventConfigChanges, 'createDiscordEvent'> & { startTime?: string },
): Prisma.EventUncheckedUpdateInput {
  const { startTime, ...settings } = changes;
  const hasSettings = Object.values(settings).some((value) => value !== undefined);
  if (hasSettings && event.type !== 'CUSTOM' && event.type !== 'TOURNAMENT') {
    throw new UserFacingError("La date de fin, le lieu, les places et le rappel n'existent que pour un événement personnalisé.");
  }
  if (event.type === 'TOURNAMENT' && (settings.maxEntries !== undefined || settings.reminderMinutes !== undefined)) {
    throw new UserFacingError("Les places et le rappel d'un tournoi ne se règlent pas ici.");
  }

  const previousStart = event.triggerType === 'SCHEDULED' && event.triggerValue ? new Date(event.triggerValue) : null;
  const start = startTime === undefined ? previousStart : parseDate(startTime, 'Date de début');
  if (settings.endTime !== undefined) settings.endTime = parseDate(settings.endTime, 'Date de fin').toISOString();
  const config = mergeEventConfig(event.config, settings);

  assertEventDates({ start, end: config.endTime }, { start: previousStart, end: mergeEventConfig(event.config, {}).endTime });

  const moved = startTime !== undefined && start && start.getTime() !== previousStart?.getTime();
  return {
    ...(hasSettings ? { config } : {}),
    // Nouvelle date : la publication automatique et le rappel aux inscrits repartent.
    ...(moved ? { triggerType: 'SCHEDULED', triggerValue: start.toISOString(), triggerStatus: 'PENDING', reminderSentAt: null } : {}),
  };
}
