import { describe, expect, it } from 'bun:test';
import { buildBannerSvg, fitFontSize, type BannerStyle } from './banner';

const style: BannerStyle = {
  size: 'embed', title: 'A & <B>', subtitle: '', from: '#000000', to: '#ffffff',
  textColor: '#ffffff', align: 'center', image: '', shade: 40,
};

describe('bannières', () => {
  it('échappe le texte et n’ajoute pas de sous-titre vide', () => {
    const svg = buildBannerSvg(style, 100, 40);
    expect(svg).toContain('A &amp; &lt;B&gt;');
    expect(svg.match(/<text /g)).toHaveLength(1);
    expect(svg).toContain('url(#bg)');
  });

  it('remplace le dégradé par l’image voilée', () => {
    const svg = buildBannerSvg({ ...style, image: 'data:image/png;base64,AA', subtitle: 's' }, 100, 40);
    expect(svg).toContain('<image href="data:image/png;base64,AA"');
    expect(svg).toContain('opacity="0.4"');
    expect(svg.match(/<text /g)).toHaveLength(2);
  });

  it('réduit la police quand le texte déborde', () => {
    expect(fitFontSize('x', 500, 120, () => 1000)).toBe(50);
    expect(fitFontSize('x', 5000, 120, () => 1000)).toBe(120);
    expect(fitFontSize('', 500, 120, () => 0)).toBe(120);
  });
});
