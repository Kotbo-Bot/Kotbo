import { describe, expect, test } from 'bun:test';
import { badgeBodyPath, buildBadgeSvg, buildGlyphSvgs, defaultBadge, defaultGlyph, groupEmojis, tagBadge, badgeTileCount, mentionBlock, textGlyphs, tileNames, MAX_TILES } from '@kotbo/shared/studio';

describe('emojiStudio', () => {
  test('une tuile par caractère visible, espaces ignorés', () => {
    expect(textGlyphs(' ab c ')).toEqual(['a', 'b', 'c']);
    expect(textGlyphs('x'.repeat(40))).toHaveLength(MAX_TILES);
  });

  test('noms ordonnés et valides pour Discord', () => {
    const names = tileNames('Mon Tag!', 3);
    expect(names).toEqual(['Mon_Tag_0', 'Mon_Tag_1', 'Mon_Tag_2']);
    expect(tileNames('y'.repeat(40), 12).every((n) => /^\w{2,32}$/.test(n))).toBe(true);
    expect(tileNames('!!', 1)).toEqual(['studio_0']);
  });

  test('bloc de mentions bout à bout, animé compris', () => {
    expect(mentionBlock([{ id: '1', name: 'a_0' }, { id: '2', name: 'a_1', animated: true }])).toBe('<:a_0:1><a:a_1:2>');
  });

  test('largeur du badge bornée', () => {
    expect(badgeTileCount(0)).toBe(2);
    expect(badgeTileCount(100000)).toBe(MAX_TILES);
  });

  test('regroupe les tuiles consécutives et laisse le reste isolé', () => {
    const e = (name: string) => ({ id: name, name, animated: false, url: '', mention: `<:${name}:1>` });
    const { groups, singles } = groupEmojis([e('tag_1'), e('tag_0'), e('tag_2'), e('solo'), e('trou_0'), e('trou_2')]);
    expect(groups).toHaveLength(1);
    expect(groups[0].tiles.map((t) => t.name)).toEqual(['tag_0', 'tag_1', 'tag_2']);
    expect(singles.map((t) => t.name).sort()).toEqual(['solo', 'trou_0', 'trou_2']);
  });

  test('badge : tuiles proportionnelles au contenu, icône optionnelle, extrémités', () => {
    const icons = { 'badge-check': '<path d="M0 0"/>' };
    const style = defaultBadge();
    const withIcon = buildBadgeSvg(style, 150, icons);
    const without = buildBadgeSvg({ ...style, icon: { ...style.icon, enabled: false } }, 150, icons);
    expect(withIcon.svg).toContain('<path d="M0 0"/>');
    expect(without.svg).not.toContain('<path d="M0 0"/>');
    expect(withIcon.count).toBeGreaterThanOrEqual(without.count);
    expect(withIcon.svg).toContain(`width="${withIcon.count * 128}"`);
    for (const cap of ['round', 'chevron', 'arrow', 'notch', 'zigzag', 'ticket'] as const) {
      expect(badgeBodyPath(cap, 256, 20, 90, 50).startsWith('M')).toBe(true);
    }
  });

  test('badge : majuscules, échappement et deux icônes', () => {
    const icons = { 'badge-check': '<path d="M0 0"/>' };
    const { svg } = buildBadgeSvg({ ...defaultBadge(), text: 'a<b', uppercase: true, icon: { ...defaultBadge().icon, position: 'both' } }, 80, icons);
    expect(svg).toContain('A&lt;B');
    expect(svg.split('<path d="M0 0"/>')).toHaveLength(3);
  });

  test('texte : une lettre par tuile, fond optionnel', () => {
    const svgs = buildGlyphSvgs({ ...defaultGlyph(), text: 'ab c' });
    expect(svgs).toHaveLength(3);
    expect(svgs[0]).not.toContain('<rect');
    expect(buildGlyphSvgs({ ...defaultGlyph(), bgEnabled: true })[0]).toContain('<rect');
  });

  test('le style tag garde un texte court, une icône colorée et un fond sombre', () => {
    const tag = tagBadge();
    expect(tag.text.length).toBeLessThanOrEqual(4);
    expect(tag.icon.enabled).toBe(true);
    expect(tag.icon.fill.a).not.toBe(tag.fill.a);
    expect(tag.bgFill.a).toBe('#1f2330');
  });
});
