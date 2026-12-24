/**
 * Le bestiaire des mers : ce qu'un membre a vaincu, d'une mer à l'autre. Le marin repart de
 * zéro à chaque mer ; son bestiaire, lui, se remplit pour toujours. Chaque nouvelle page paie,
 * et le bestiaire complet paie davantage, une seule fois.
 */

import { ARCHIPELAGO_FOE_KINDS } from '@kotbo/shared';

/** Le kraken compte pour qui a aidé à le repousser ; les autres pour qui les a vaincus. */
export const BEAST_KINDS = ['KRAKEN', ...ARCHIPELAGO_FOE_KINDS] as const;
export type BeastKind = (typeof BEAST_KINDS)[number];
/** Victoires par créature. */
export type Bestiary = Partial<Record<BeastKind, number>>;

export const PAGE_DOUBLOONS = 50;
export const BESTIARY_DOUBLOONS = 800;

export type BestiaryGain = {
  after: Bestiary;
  /** Créatures vaincues pour la première fois. */
  pages: BeastKind[];
  /** Ces victoires complètent le bestiaire. */
  completed: boolean;
  doubloons: number;
};

const isComplete = (bestiary: Bestiary): boolean => BEAST_KINDS.every((kind) => (bestiary[kind] ?? 0) > 0);

export function bestiaryGain(before: Bestiary, beasts: readonly BeastKind[]): BestiaryGain {
  const after = { ...before };
  for (const kind of beasts) after[kind] = (after[kind] ?? 0) + 1;
  const pages = BEAST_KINDS.filter((kind) => !before[kind] && after[kind]);
  const completed = !isComplete(before) && isComplete(after);
  return { after, pages, completed, doubloons: pages.length * PAGE_DOUBLOONS + (completed ? BESTIARY_DOUBLOONS : 0) };
}

/** Pages remplies. */
export const bestiaryPages = (bestiary: Bestiary): number => BEAST_KINDS.filter((kind) => (bestiary[kind] ?? 0) > 0).length;
