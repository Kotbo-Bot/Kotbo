/** Crans d'une fiche aimantée sur téléphone. Hauteurs en pixels, vitesse en px/ms (positive vers le bas). */
export type Detent = 'full' | 'half' | 'closed';

/** Cran le plus proche de là où le geste aurait emmené la feuille. */
export function nextDetent(height: number, velocity: number, full: number, half: number): Detent {
  const goal = height - velocity * 220;
  const stops: [Detent, number][] = [['full', full], ['half', half], ['closed', 0]];
  return stops.reduce((best, stop) => (Math.abs(stop[1] - goal) < Math.abs(best[1] - goal) ? stop : best))[0];
}

/** Un geste vertical déplace la feuille, ou reste au défilement du contenu. */
export function sheetClaims(detent: Detent, dx: number, dy: number, fromHandle: boolean, scrolled: boolean): boolean {
  if (Math.abs(dx) > Math.abs(dy)) return false;
  if (fromHandle || detent === 'half') return true;
  return dy > 0 && !scrolled;
}
