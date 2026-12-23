/** Les petites créatures cachées dans la marge, comme celles des copistes. Pur décor. */
import type { PageName } from './art.js';

export const MARGIN_VISITORS = ['snail-knight', 'rabbit-lance', 'rabbit-horn', 'rabbit-scribe', 'frog-king', 'hedgehog', 'owl-scholar', 'cat-sorcerer'] as const;

/** Coin bas de la page de droite. */
export const MARGIN_CORNER = [1088, 733] as const;
/** Pages dont ce coin est déjà pris. */
const FULL_PAGES: ReadonlySet<PageName> = new Set<PageName>(['map', 'valley', 'dungeon', 'fish-book', 'bestiary', 'heralds', 'hunt', 'guild', 'quests', 'gate', 'war', 'raid', 'shelf']);
/** Une page sur deux reste vide : une surprise permanente n'en est plus une. */
const PRESENCE = 0.5;

/** Visiteur de la page, ou `null`. `roll` : tirage dans [0, 1[. */
export function marginVisitor(name: PageName, roll: number): string | null {
  if (roll >= PRESENCE || FULL_PAGES.has(name)) return null;
  return `margin-${MARGIN_VISITORS[Math.floor((roll / PRESENCE) * MARGIN_VISITORS.length)]}`;
}
