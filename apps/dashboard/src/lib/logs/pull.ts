/** Au-delà, lâcher charge la suite. */
export const PULL_THRESHOLD = 52;

/** Tirage élastique : la résistance augmente à mesure qu'on tire, sans dépasser 90 px. */
export function stretch(distance: number): number {
  return distance <= 0 ? 0 : Math.round(90 * (1 - Math.exp(-distance / 150)));
}
