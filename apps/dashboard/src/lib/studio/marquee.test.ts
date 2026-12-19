import { describe, expect, it } from 'bun:test';
import { GIF_SIZE, marqueeX } from './marquee';

describe('texte défilant', () => {
  it('part de la droite et finit hors de l’écran à gauche, sans image en double', () => {
    expect(marqueeX(0, 10, 200)).toBe(GIF_SIZE);
    expect(marqueeX(10, 10, 200)).toBe(-200);
  });
});
