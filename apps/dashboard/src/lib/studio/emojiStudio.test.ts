import { describe, expect, test } from 'bun:test';
import { badgeTileCount, mentionBlock, textGlyphs, tileNames, MAX_TILES } from './emojiStudio';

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
});
