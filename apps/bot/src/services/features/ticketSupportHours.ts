/**
 * Horaires du support des tickets : un ou plusieurs créneaux par jour de la
 * semaine, dans le fuseau du serveur. `to` inférieur ou égal à `from` finit le lendemain
 * (`00:00` à `00:00` : toute la journée).
 *
 * L'affichage Discord passe par des horodatages `<t:…>` : chaque membre lit les
 * heures dans son propre fuseau.
 */
import { BucketZoner } from '../analytics/zonedBuckets.js';
import { zonedTimeToInstant } from '../../utils/timezone.js';
import * as m from '../../lib/paraglide/messages.js';
import type { BotLocale } from '../../utils/i18n.js';

export interface SupportSlot {
  /** 0 = dimanche, comme `Date.getDay()`. */
  day: number;
  from: string;
  to: string;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// Assez pour une journée hachée heure par heure ; au-delà le panneau Discord déborde.
const MAX_SLOTS_PER_DAY = 12;

/** Entrée libre → créneaux valides, triés par jour puis par heure. `null` : horaires désactivés. */
export function sanitizeSupportHours(input: unknown): SupportSlot[] | null {
  if (!Array.isArray(input)) return null;
  const byKey = new Map<string, SupportSlot>();
  const perDay = new Map<number, number>();
  for (const item of input) {
    const { day, from, to } = (item ?? {}) as Record<string, unknown>;
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) continue;
    if (typeof from !== 'string' || typeof to !== 'string' || !TIME.test(from) || !TIME.test(to)) continue;
    const key = `${day} ${from} ${to}`;
    const count = perDay.get(day) ?? 0;
    if (byKey.has(key) || count >= MAX_SLOTS_PER_DAY) continue;
    perDay.set(day, count + 1);
    byKey.set(key, { day, from, to });
  }
  return byKey.size > 0 ? [...byKey.values()].sort((a, b) => a.day - b.day || a.from.localeCompare(b.from)) : null;
}

/**
 * Horaires « auto » : ouvert dès qu'au moins un membre du staff est libre.
 * `cellLists` suit `StaffAvailability.cells` (jour*24+heure en UTC, lundi = 0).
 */
export function slotsFromAvailability(cellLists: number[][], timezone: string, now = new Date()): SupportSlot[] {
  const WEEK = 7 * 1440;
  const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7));
  // shortcut: décalage d'heure d'été de la semaine en cours, comme la grille des disponibilités.
  const wall = new BucketZoner(timezone);
  const starts = [...new Set(cellLists.flat())]
    .map((cell) => {
      const instant = monday + cell * 3_600_000;
      const local = new Date(instant + wall.offsetAt(instant));
      return (local.getUTCDay() * 1440 + local.getUTCHours() * 60 + local.getUTCMinutes()) % WEEK;
    })
    .sort((a, b) => a - b);

  const ranges: Array<{ day: number; from: number; to: number }> = [];
  for (const start of starts) {
    const day = Math.floor(start / 1440);
    const from = start % 1440;
    const last = ranges[ranges.length - 1];
    if (last && last.day === day && last.to >= from) last.to = Math.min(from + 60, 1440);
    else ranges.push({ day, from, to: Math.min(from + 60, 1440) });
    // Fuseaux à la demi-heure : la tranche de 23h30 finit le lendemain.
    if (from + 60 > 1440) ranges.push({ day: (day + 1) % 7, from: 0, to: from + 60 - 1440 });
  }
  const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  return sanitizeSupportHours(ranges.map((r) => ({ day: r.day, from: hhmm(r.from), to: hhmm(r.to) }))) ?? [];
}

/** Créneaux réels de la veille (il peut courir encore) aux sept jours suivants. */
function windows(slots: SupportSlot[], timezone: string, now: Date): Array<{ day: number; start: Date; end: Date }> {
  const today = new BucketZoner(timezone).fromDate(now).dateKey;
  const [year, month, date] = today.split('-').map(Number);
  const out: Array<{ day: number; start: Date; end: Date }> = [];
  for (let offset = -1; offset <= 7; offset++) {
    const day = new Date(Date.UTC(year, month - 1, date + offset)).getUTCDay();
    const at = (time: string, extraDays: number) => {
      const [h, min] = time.split(':').map(Number);
      return zonedTimeToInstant(Date.UTC(year, month - 1, date + offset + extraDays, h, min), timezone);
    };
    for (const slot of slots.filter((s) => s.day === day)) {
      out.push({ day, start: at(slot.from, 0), end: at(slot.to, slot.to <= slot.from ? 1 : 0) });
    }
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export type SupportStatus = { open: true } | { open: false; nextOpening: Date };

export function supportStatus(slots: SupportSlot[], timezone: string, now = new Date()): SupportStatus {
  const all = windows(slots, timezone, now);
  if (all.some((w) => now >= w.start && now < w.end)) return { open: true };
  const next = all.find((w) => w.start > now);
  return next ? { open: false, nextOpening: next.start } : { open: true };
}

type HoursConfig = { ticketSupportHours?: unknown; timezone?: unknown; ticketOutOfHoursMessage?: unknown };

/** Prochaine ouverture quand le support est fermé, sinon `null` (ou sans horaires). */
export function closedUntil(config: HoursConfig, now = new Date()): Date | null {
  const slots = sanitizeSupportHours(config.ticketSupportHours);
  if (!slots) return null;
  const status = supportStatus(slots, String(config.timezone ?? ''), now);
  return status.open ? null : status.nextOpening;
}

const stamp = (date: Date, style: 't' | 'F' | 'R') => `<t:${Math.floor(date.getTime() / 1000)}:${style}>`;

/** Bloc « Horaires du support » d'un panneau, ou `null` sans horaires. */
export function formatSupportHours(config: HoursConfig, locale: BotLocale, now = new Date()): string | null {
  const slots = sanitizeSupportHours(config.ticketSupportHours);
  if (!slots) return null;
  const timezone = String(config.timezone ?? '');
  const dayName = new Intl.DateTimeFormat(locale === 'fr' ? 'fr-FR' : 'en-US', { weekday: 'long', timeZone: 'UTC' });
  const upcoming = windows(slots, timezone, now).filter((w) => w.end > now);
  // Lundi d'abord. shortcut: l'heure d'été change après l'envoi du panneau, qui se renvoie alors.
  const lines = [1, 2, 3, 4, 5, 6, 0].flatMap((day) => {
    // Première date à venir de ce jour de semaine : pas la même journée répétée la semaine suivante.
    const first = upcoming.find((w) => w.day === day);
    if (!first) return [];
    const dayStart = first.start.getTime();
    const ranges = upcoming.filter((w) => w.day === day && w.start.getTime() - dayStart < 86_400_000);
    // Le 4 janvier 2026 est un dimanche.
    const name = dayName.format(new Date(Date.UTC(2026, 0, 4 + day)));
    return [`**${name.charAt(0).toUpperCase()}${name.slice(1)}** : ${ranges.map((w) => `${stamp(w.start, 't')} – ${stamp(w.end, 't')}`).join(' · ')}`];
  });
  return `**${m.tkh_heading({}, { locale })}**\n${lines.join('\n')}`;
}

/** Texte du serveur avec {next} et {relative} remplacés, ou `null` s'il n'en a pas écrit. */
function customMessage(config: HoursConfig, next: Date): string | null {
  const text = typeof config.ticketOutOfHoursMessage === 'string' ? config.ticketOutOfHoursMessage.trim() : '';
  return text ? text.replaceAll('{next}', stamp(next, 'F')).replaceAll('{relative}', stamp(next, 'R')) : null;
}

/** Message au membre qui écrit hors horaires. */
export function outOfHoursNotice(config: HoursConfig, locale: BotLocale, now = new Date()): string | null {
  const next = closedUntil(config, now);
  if (!next) return null;
  return customMessage(config, next) ?? m.tkh_closed_notice({ next: stamp(next, 'F'), relative: stamp(next, 'R') }, { locale });
}

/** Refus d'ouverture quand le serveur bloque hors horaires, sinon `null`. */
export function outOfHoursRefusal(config: HoursConfig & { ticketOutOfHoursMode?: unknown }, locale: BotLocale, now = new Date()): string | null {
  if (config.ticketOutOfHoursMode !== 'BLOCK') return null;
  const next = closedUntil(config, now);
  if (!next) return null;
  return customMessage(config, next) ?? m.tkh_closed_refusal({ next: stamp(next, 'F'), relative: stamp(next, 'R') }, { locale });
}
