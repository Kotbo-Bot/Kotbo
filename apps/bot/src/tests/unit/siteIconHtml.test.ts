import { describe, expect, test } from 'bun:test';
import { iconHtml } from '../../services/site/siteHtml.js';

describe('iconHtml', () => {
  test('rend un emoji personnalisé en image', () => {
    expect(iconHtml('<:ktb_bug:158396819737800000>')).toContain('/emojis/158396819737800000.webp');
    expect(iconHtml('<a:x_y:158396819737800000>')).toContain('.gif');
  });
  test('échappe tout le reste', () => {
    expect(iconHtml('🛡️')).toBe('🛡️');
    expect(iconHtml('<img onerror=x>')).toBe('&lt;img onerror=x&gt;');
  });
});
