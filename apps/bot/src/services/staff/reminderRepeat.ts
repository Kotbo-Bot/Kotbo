import { formatWallClockInTimezone, zonedTimeToInstant } from '@kotbo/contracts';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

export const REMINDER_REPEATS = ['daily', 'weekly', 'monthly'] as const;
export type ReminderRepeat = (typeof REMINDER_REPEATS)[number];

/** Répétition reçue d'une saisie ou lue en base ; inconnue ou vide, `null` (le rappel ne part qu'une fois). */
export function parseReminderRepeat(value: unknown): ReminderRepeat | null {
  return REMINDER_REPEATS.find((repeat) => repeat === value) ?? null;
}

const REPEAT_LABELS = {
  daily: m.x9_reminder_repeat_daily,
  weekly: m.x9_reminder_repeat_weekly,
  monthly: m.x9_reminder_repeat_monthly,
} as const satisfies Record<ReminderRepeat, unknown>;

/** « Chaque semaine »… ou `null` pour un rappel qui ne part qu'une fois. */
export function reminderRepeatLabel(value: unknown, locale: BotLocale): string | null {
  const repeat = parseReminderRepeat(value);
  return repeat && REPEAT_LABELS[repeat]({}, { locale });
}

const DAY_MS = 86_400_000;
/** Durée la plus longue d'une période : diviser par elle ne fait jamais sauter d'échéance. */
const LONGEST_PERIOD_DAYS: Record<ReminderRepeat, number> = { daily: 1, weekly: 7, monthly: 31 };

/** Même jour `months` mois plus tard, ramené au dernier jour des mois trop courts. */
function addMonths(wall: Date, months: number): number {
  const lastDay = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + months + 1, 0)).getUTCDate();
  return Date.UTC(
    wall.getUTCFullYear(), wall.getUTCMonth() + months, Math.min(wall.getUTCDate(), lastDay),
    wall.getUTCHours(), wall.getUTCMinutes(),
  );
}

/**
 * Première échéance strictement après `after`, à la même heure locale que la
 * toute première (`anchor`). Partir de celle-ci, et non de la précédente, évite
 * qu'un rappel du 31 reste bloqué au 28 après février.
 */
export function nextOccurrence(anchor: Date, repeat: ReminderRepeat, timezone: string, after: Date): Date {
  const wall = new Date(`${formatWallClockInTimezone(anchor, timezone)}Z`);
  const periodMs = LONGEST_PERIOD_DAYS[repeat] * DAY_MS;
  const occurrence = (step: number) =>
    zonedTimeToInstant(repeat === 'monthly' ? addMonths(wall, step) : wall.getTime() + step * periodMs, timezone);

  let step = Math.max(1, Math.floor((after.getTime() - anchor.getTime()) / periodMs));
  while (occurrence(step) <= after) step += 1;
  return occurrence(step);
}
