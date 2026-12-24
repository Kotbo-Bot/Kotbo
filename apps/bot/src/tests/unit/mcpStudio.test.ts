import { describe, expect, test } from 'bun:test';
import { centerText, previewStrip, renderStudioTiles, studioIcons } from '../../services/studio/studioRender.js';

describe('Studio côté serveur', () => {
  test('le texte est recentré sans dominant-baseline', () => {
    expect(centerText('<text x="1" y="64" text-anchor="middle" dominant-baseline="central" font-family="a" font-size="40">')).toBe(
      '<text x="1" y="78" text-anchor="middle" font-family="a" font-size="40">',
    );
  });

  test('badge et texte donnent des tuiles carrées non vides', async () => {
    expect(studioIcons()['badge-check']).toBeDefined();
    const badge = await renderStudioTiles({ style: 'badge', text: 'Kotbo.fr' });
    const letters = await renderStudioTiles({ style: 'text', text: 'a b', color: '#ff0000' });
    expect(badge.length).toBeGreaterThanOrEqual(2);
    expect(letters.length).toBe(2);
    for (const tile of [...badge, ...letters]) {
      expect([tile.width, tile.height]).toEqual([128, 128]);
      expect(tile.getContext('2d').getImageData(0, 0, 128, 128).data.some((v) => v > 0)).toBe(true);
    }
  });

  test('l’aperçu est un PNG', async () => {
    const png = await previewStrip(await renderStudioTiles({ style: 'tag', text: 'JAAJ' }));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
  });
});
