import { describe, expect, test } from 'bun:test';
import { buildStickerSvg, newStickerLayer } from './sticker';

describe('sticker', () => {
  test('les calques sont dessinés dans l\'ordre, les masqués et les vides sont ignorés', () => {
    const svg = buildStickerSvg([
      newStickerLayer('image', { src: 'data:image/png;base64,AA', w: 100, h: 50 }),
      newStickerLayer('text', { text: '<GG>', rot: 15 }),
      newStickerLayer('text', { text: 'caché', hidden: true }),
      newStickerLayer('text', { text: '  ' }),
    ]);
    expect(svg.indexOf('<image')).toBeLessThan(svg.indexOf('<text'));
    expect(svg).toContain('&lt;GG&gt;');
    expect(svg).toContain('rotate(15');
    expect(svg).not.toContain('caché');
    expect(svg.match(/<text/g)?.length).toBe(1);
  });

  test('ombre, flou et dégradé produisent leurs définitions, et rien sinon', () => {
    const l = newStickerLayer('text', { text: 'GG', shadow: '#000000', blur: 2, color2: '#ff0000' });
    const svg = buildStickerSvg([l]);
    expect(svg).toContain(`id="f-${l.id}"`);
    expect(svg).toContain('feDropShadow');
    expect(svg).toContain(`fill="url(#g-${l.id})"`);
    const plain = buildStickerSvg([newStickerLayer('text', { text: 'GG' })]);
    expect(plain).not.toContain('<filter');
    expect(plain).not.toContain('linearGradient');
  });
});
