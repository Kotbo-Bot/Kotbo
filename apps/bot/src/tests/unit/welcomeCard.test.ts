import { describe, expect, test } from 'bun:test';
import { createCanvas } from '@napi-rs/canvas';
import { cardPalette, defaultCardDesign, drawCard, parseCardDesign } from '@kotbo/shared/welcomeCard';

describe('cartes d’accueil', () => {
  test('chaque palette donne un design valide, repris à l’identique', () => {
    for (const background of ['KOTBO', 'LIGHT', 'DARK'] as const) {
      const design = defaultCardDesign(cardPalette(background, null));
      expect(parseCardDesign(design)).toEqual(design);
    }
  });

  test('une valeur invalide refuse tout le design', () => {
    const design = defaultCardDesign();
    expect(parseCardDesign({ ...design, border: 'red' })).toBeNull();
    expect(parseCardDesign({ ...design, elements: [{ ...design.elements[1], color: 'url(x)' }] })).toBeNull();
    expect(parseCardDesign({ ...design, elements: Array(21).fill(design.elements[0]) })).toBeNull();
    expect(parseCardDesign(null)).toBeNull();
  });

  test('le dessin applique les couleurs choisies', () => {
    const canvas = createCanvas(800, 300);
    const design = { ...defaultCardDesign(), background: { from: '#ff0000', to: '#ff0000' }, glow: '#00000000', elements: [] };
    drawCard(canvas.getContext('2d'), design, { avatar: null, background: null, text: (t) => t, font: (size) => `${size}px sans-serif` });
    expect([...canvas.getContext('2d').getImageData(400, 150, 1, 1).data]).toEqual([255, 0, 0, 255]);
  });
});
