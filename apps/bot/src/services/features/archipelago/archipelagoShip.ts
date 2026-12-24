/** Le bateau d'un marin : quatre améliorations de trois niveaux, la couleur de ses voiles et son compagnon. */

import { DECORS, DECORS_BY_SLOT, DECOR_SLOTS, PETS, decorSlot, type Decor, type DecorSlot, type Pet, type WornDecors } from '@kotbo/shared/archipelago/sprites';

export { DECORS, DECORS_BY_SLOT, DECOR_SLOTS, PETS, decorSlot, type Decor, type DecorSlot, type Pet, type WornDecors };

export type ShipPart = 'hold' | 'pantry' | 'hull' | 'cannon';
export const SHIP_PARTS: readonly ShipPart[] = ['hold', 'pantry', 'hull', 'cannon'];

/** Prix d'adoption, en doublons. */
export const PET_PRICES: Record<Pet, number> = { CRAB: 250, PARROT: 500, CAT: 1000 };

/** Prix des décorations, en doublons. Purement décoratives : elles ne changent aucune chance. */
export const DECOR_PRICES: Record<Decor, number> = {
  DOLPHIN: 300, UNICORN: 700, DRAGON: 1500,
  PENNANT: 200, STAR: 450, SKULL: 900,
  GOLD: 250, EMERALD: 550, AMETHYST: 1000,
  BUBBLES: 400, STARDUST: 1000, RAINBOW: 2500,
};

/**
 * `sail` : rang de la couleur choisie, `null` tant que le marin n'en a pas choisi.
 * `pets` : compagnons adoptés ; `pet` : celui qui est à bord.
 * `decors` : décorations achetées ; `decor` : celles qui sont posées.
 */
export type Ship = Record<ShipPart, number> & { sail: number | null; pets: readonly Pet[]; pet: Pet | null; decors: readonly Decor[]; decor: WornDecors };

export const NEW_SHIP: Readonly<Ship> = { hold: 0, pantry: 0, hull: 0, cannon: 0, sail: null, pets: [], pet: null, decors: [], decor: {} };

export const SUPPLIES_MAX = 12;
export const CARGO_MAX = 10;
export const SAIL_COUNT = 5;
/** Prix de chaque niveau, en doublons. */
const LEVEL_PRICES = [150, 400, 900] as const;
export const SHIP_LEVEL_MAX = LEVEL_PRICES.length;
/**
 * Ce qu'apporte un niveau. La coque retire autant aux tempêtes qu'elle ajoute face aux pirates
 * qu'on rencontre ; les canons ajoutent aux chances de toucher le kraken et de vaincre ce qui rôde.
 */
export const LEVEL_GAIN = { hold: 3, pantry: 2, hull: 0.15, cannon: 0.1 } as const satisfies Record<ShipPart, number>;

export const cargoMax = (ship: Ship): number => CARGO_MAX + ship.hold * LEVEL_GAIN.hold;
export const suppliesMax = (ship: Ship): number => SUPPLIES_MAX + ship.pantry * LEVEL_GAIN.pantry;
export const aimBonus = (ship: Ship): number => ship.cannon * LEVEL_GAIN.cannon;

/** Prix du niveau suivant, ou `null` au maximum. */
export function nextLevelPrice(ship: Ship, part: ShipPart): number | null {
  return LEVEL_PRICES[ship[part]] ?? null;
}

/** Sans couleur choisie, les voiles sont de la première : le tour commence à la suivante. */
export const nextSail = (ship: Ship): number => ((ship.sail ?? 0) + 1) % SAIL_COUNT;
