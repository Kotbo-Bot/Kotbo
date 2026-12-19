import { describe, expect, it } from 'bun:test';
import { buildStickerSvg } from './sticker';

const style = { text: '<gg>', image: '', color: '#ffffff', outline: '#000000' };

describe('stickers', () => {
  it('centre un texte seul et l’échappe', () => {
    const svg = buildStickerSvg(style, 80);
    expect(svg).toContain('&lt;gg&gt;');
    expect(svg).toContain('y="188"');
    expect(svg).not.toContain('<image');
  });

  it('réserve le bas au texte sous une image, et toute la place sans texte', () => {
    const image = 'data:image/png;base64,AA';
    expect(buildStickerSvg({ ...style, image }, 50)).toContain('height="260"');
    const alone = buildStickerSvg({ ...style, image, text: ' ' }, 50);
    expect(alone).toContain('height="320"');
    expect(alone).not.toContain('<text');
  });
});
