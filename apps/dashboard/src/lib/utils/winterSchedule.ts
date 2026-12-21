/**
 * Calendrier et tirages de l'habillage d'hiver : quand le traîneau passe, à
 * quelle hauteur et dans quel sens, où tombent ses cadeaux, où éclatent les
 * feux d'artifice du réveillon. Les dates sont lues en heure locale.
 * Le hasard est injecté (rng) pour rester testable.
 */
export type Rng = () => number;

const DECEMBER = 11;
const JANUARY = 0;

export function isChristmas(date: Date): boolean {
  return date.getMonth() === DECEMBER && (date.getDate() === 24 || date.getDate() === 25);
}

export function isNewYearsEve(date: Date): boolean {
  if (date.getMonth() === DECEMBER && date.getDate() === 31) return date.getHours() >= 18;
  return date.getMonth() === JANUARY && date.getDate() === 1 && date.getHours() < 2;
}

export function sleighIntervalMs(date: Date): number {
  return isChristmas(date) ? 60_000 : 180_000;
}

export interface SleighPass {
  topVh: number;
  reverse: boolean;
}

export function nextSleighPass(rng: Rng): SleighPass {
  return { topVh: 6 + Math.floor(rng() * 16), reverse: rng() < 0.25 };
}

export interface GiftDrop {
  leftPct: number;
  /** Moment du lâcher, en fraction de la traversée. */
  at: number;
}

const GIFT_COLUMNS = [25, 50, 75] as const;

export function giftDrops(reverse: boolean): GiftDrop[] {
  return GIFT_COLUMNS.map((leftPct) => ({ leftPct, at: reverse ? 1 - leftPct / 100 : leftPct / 100 }));
}

export interface FireworkBurst {
  leftPct: number;
  topPct: number;
  color: number;
}

export function fireworkBurst(rng: Rng, colors: number): FireworkBurst {
  return { leftPct: 10 + Math.floor(rng() * 80), topPct: 5 + Math.floor(rng() * 30), color: Math.floor(rng() * colors) };
}
