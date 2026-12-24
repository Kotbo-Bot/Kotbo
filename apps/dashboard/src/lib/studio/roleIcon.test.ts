import { describe, expect, test } from 'bun:test';
import { buildRoleIconSvg, defaultShape, escapeXml, filterIcons, newLayer, solid, type RoleShape } from '@kotbo/shared/studio';
import { crc32, zipStore } from './zip';

const icons = { crown: '<path d="M0 0"/>' };

describe('roleIcon', () => {
  test('le SVG assemble forme, icône et texte, et échappe le texte saisi', () => {
    const svg = buildRoleIconSvg(
      defaultShape(),
      [newLayer('icon', { name: 'crown' }), newLayer('text', { text: '<b>&' })],
      icons,
    );
    expect(svg).toContain('<circle');
    expect(svg).toContain('<path d="M0 0"/>');
    expect(svg).toContain('&lt;b&gt;&amp;');
    expect(svg).not.toContain('<b>');
  });

  test("une icône inconnue ou une image non data: ne produit rien", () => {
    const svg = buildRoleIconSvg({ ...defaultShape(), type: 'none' }, [newLayer('icon', { name: 'nope' }), newLayer('image', { image: 'https://x/y.png' })], icons);
    expect(svg).not.toContain('<g ');
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('<circle');
  });

  test('un dégradé crée une définition référencée', () => {
    const svg = buildRoleIconSvg(defaultShape(), [], icons);
    expect(svg).toContain('<linearGradient id="shape-fill"');
    expect(svg).toContain('url(#shape-fill)');
    expect(buildRoleIconSvg({ ...defaultShape(), fill: solid('#fff') }, [], icons)).not.toContain('linearGradient');
  });

  test('le rayon des coins suit le curseur', () => {
    const r = (radius: number) => buildRoleIconSvg({ ...defaultShape(), type: 'rounded', radius }, [], icons).match(/rx="([\d.]+)"/)![1];
    expect(r(0)).toBe('0');
    expect(Number(r(100))).toBeGreaterThan(Number(r(50)));
  });

  test('filtre par recherche et catégorie', () => {
    const names = ['crown', 'sword', 'cat', 'swords'];
    expect(filterIcons(names, 'sword', '')).toEqual(['sword', 'swords']);
    expect(filterIcons(names, '', 'animal')).toEqual(['cat']);
  });

  test('escapeXml', () => expect(escapeXml(`a"b'c`)).toBe('a&quot;b&apos;c'));
});

describe('zip', () => {
  test('crc32 connu', () => expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926));

  test('structure : entête locale, répertoire central, fin', () => {
    const zip = zipStore([{ name: 'a.png', data: new Uint8Array([1, 2, 3]) }]);
    const v = new DataView(zip.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(v.getUint16(zip.length - 22 + 10, true)).toBe(1);
  });

  test('les nouvelles formes produisent un contour', () => {
    const shapes: RoleShape[] = ['flower', 'seal', 'crest', 'shieldWide', 'shieldRound', 'banner', 'triangle'];
    for (const type of shapes) {
      const svg = buildRoleIconSvg({ ...defaultShape(), type }, [], icons);
      expect(svg).toMatch(/<(polygon|path) /);
    }
  });

  test("largeur, hauteur et rotation de la forme ajoutent une transformation, sinon rien", () => {
    expect(buildRoleIconSvg(defaultShape(), [], icons)).not.toContain('scale(');
    const svg = buildRoleIconSvg({ ...defaultShape(), width: 60, height: 120, rotation: 15 }, [], icons);
    expect(svg).toContain('rotate(15)');
    expect(svg).toContain('scale(0.6 1.2)');
  });
});

test('peint les icônes disco en aplat, sans trait', () => {
  const svg = buildRoleIconSvg(defaultShape(), [newLayer('icon', { name: 'disco-001' })], { 'disco-001': '<svg/>' });
  expect(svg).toContain('fill="#ffffff" stroke="none"><svg/>');
});

test("l'ombre réglée arrive dans le SVG, autour du calque et non de son repère", async () => {
  const { newLayer: layer, defaultShape: shape, buildRoleIconSvg: build } = await import('@kotbo/shared/studio');
  const l = layer('icon', { id: 'z', shadow: true, shadowStyle: { color: '#ff0000', opacity: 80, blur: 2, x: -5, y: 7 } });
  const svg = build(shape(), [l], { crown: '<path d="M0 0"/>' });
  expect(svg).toContain('dx="-5" dy="7" stdDeviation="2" flood-color="#ff0000" flood-opacity="0.8"');
  expect(svg).toContain('<g filter="url(#s-z)"><g ');
});
