/** Le bateau d'un marin : trois améliorations de trois niveaux, la couleur de ses voiles et son compagnon. */

import { PETS, type Pet } from '@kotbo/shared/archipelago/sprites';

export { PETS, type Pet };

export type ShipPart = 'hold' | 'pantry' | 'hull';
export const SHIP_PARTS: readonly ShipPart[] = ['hold', 'pantry', 'hull'];

/** Prix d'adoption, en doublons. */
export const PET_PRICES: Record<Pet, number> = { CRAB: 250, PARROT: 500, CAT: 1000 };

/**
 * `sail` : rang de la couleur choisie, `null` tant que le marin n'en a pas choisi.
 * `pets` : compagnons adoptés ; `pet` : celui qui est à bord.
 */
export type Ship = Record<ShipPart, number> & { sail: number | null; pets: readonly Pet[]; pet: Pet | null };

export const NEW_SHIP: Readonly<Ship> = { hold: 0, pantry: 0, hull: 0, sail: null, pets: [], pet: null };

export const SUPPLIES_MAX = 12;
export const CARGO_MAX = 10;
export const SAIL_COUNT = 5;
/** Prix de chaque niveau, en doublons. */
const LEVEL_PRICES = [150, 400, 900] as const;
export const SHIP_LEVEL_MAX = LEVEL_PRICES.length;
/** Ce qu'apporte un niveau. La coque retire autant aux tempêtes qu'elle ajoute face aux pirates. */
export const LEVEL_GAIN = { hold: 3, pantry: 2, hull: 0.15 } as const satisfies Record<ShipPart, number>;

export const cargoMax = (ship: Ship): number => CARGO_MAX + ship.hold * LEVEL_GAIN.hold;
export const suppliesMax = (ship: Ship): number => SUPPLIES_MAX + ship.pantry * LEVEL_GAIN.pantry;

/** Prix du niveau suivant, ou `null` au maximum. */
export function nextLevelPrice(ship: Ship, part: ShipPart): number | null {
  return LEVEL_PRICES[ship[part]] ?? null;
}

/** Sans couleur choisie, les voiles sont de la première : le tour commence à la suivante. */
export const nextSail = (ship: Ship): number => ((ship.sail ?? 0) + 1) % SAIL_COUNT;
