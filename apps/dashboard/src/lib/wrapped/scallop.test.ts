import { describe, expect, it } from 'bun:test';
import { scallopPolygon } from './scallop';

describe('contour festonné', () => {
  it('reste dans la boîte, coins compris', () => {
    const points = scallopPolygon(600, 120).slice(8, -1).split(', ').map((p) => p.split(' ').map(parseFloat));
    expect(points.length).toBeGreaterThan(100);
    expect(points.every(([x, y]) => x >= 0 && x <= 600 && y >= 0 && y <= 120)).toBe(true);
    // Coin arrondi : aucun point ne touche l'angle.
    expect(points.some(([x, y]) => x < 4 && y < 4)).toBe(false);
  });
});
