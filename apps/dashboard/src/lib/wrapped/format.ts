/** Mises en forme du Wrapped : fonctions pures, la langue est un paramètre. */
import { WRAPPED_YEAR } from '@kotbo/contracts';

export const nf = (locale: string) => new Intl.NumberFormat(locale);

/** 1 247 380 -> « 1 247 380 » ; au-delà de 10 millions, « 12 M » pour tenir dans un héros. */
export function compact(value: number, locale: string): string {
  if (Math.abs(value) >= 10_000_000) return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value / 1_000_000)} M`;
  return nf(locale).format(Math.round(value));
}

/** `YYYY-MM-DD` ou ISO -> « 12 mars » (sans l'année, tout se passe en 2026). */
export function dayMonth(iso: string, locale: string): string {
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(date);
}

export function dayMonthShort(iso: string, locale: string): string {
  const date = new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso);
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date);
}

/** Lundi = 0 … dimanche = 6, comme le contrat. */
export function weekdayName(index: number, locale: string, width: 'long' | 'narrow' = 'long'): string {
  // Le 5 janvier 2026 est un lundi.
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 5 + ((index % 7) + 7) % 7)));
}

/**
 * Une donnée collectée seulement depuis une date ne couvre pas toute l'année : renvoie la date de début
 * si elle tombe après le 1er janvier du Wrapped, sinon `null` (la donnée couvre l'année entière).
 */
export function sinceDate(since: Record<string, string> | undefined, key: string): string | null {
  const value = since?.[key];
  if (!value) return null;
  return value > `${WRAPPED_YEAR}-01-01` ? value : null;
}

/** « Presque 9 jours entiers » : heures de vocal en jours pleins, `null` sous 1 jour. */
export function wholeDays(hours: number): number | null {
  const days = Math.floor(hours / 24);
  return days >= 1 ? days : null;
}

/** Heure murale 0..23 -> « 23 h ». */
export const hourLabel = (hour: number): string => `${hour} h`;

/** Minutes -> « 4 min 30 » (secondes ignorées, déjà arrondies côté serveur). */
export function minutesLabel(minutes: number): string {
  const whole = Math.floor(minutes);
  const seconds = Math.round((minutes - whole) * 60);
  return seconds > 0 && whole < 10 ? `${whole} min ${seconds}` : `${Math.round(minutes)} min`;
}

/** Le plus grand de la liste, pour dimensionner des barres. */
export const maxOf = (values: readonly number[]): number => values.reduce((a, b) => (b > a ? b : a), 0);

/** Valeur -> part du maximum, 0..1. */
export const shareOfMax = (value: number, max: number): number => (max > 0 ? Math.max(0, Math.min(1, value / max)) : 0);

/** Les heures de la nuit (23 h à 4 h) dans la distribution horaire, en %. */
export function nightShare(hourly: readonly number[]): number {
  const total = hourly.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  const night = (hourly[23] ?? 0) + (hourly[0] ?? 0) + (hourly[1] ?? 0) + (hourly[2] ?? 0) + (hourly[3] ?? 0);
  return Math.round((night / total) * 100);
}

/** Un emoji de serveur n'est gardé que par son identifiant Discord ; un emoji Unicode, par son caractère. */
export const isCustomEmoji = (value: string): boolean => /^\d{17,20}$/.test(value);

/** Largeur d'un héros en caractères, unité comprise (écrite en petit), pour réduire sa police avant qu'il déborde. */
export const heroLength = (text: string, unit = ''): number => text.length + (unit ? unit.length * 0.3 + 0.5 : 0);

/** Initiales d'un nom, pour un avatar de repli. */
export const initials = (name: string | null): string => (name ?? '?').trim().slice(0, 1).toUpperCase() || '?';
