import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { svgDataUrl } from './render';

describe('rendu du Studio sous la CSP de production', () => {
  const csp = readFileSync(join(import.meta.dir, '../../../nginx.conf'), 'utf-8').match(/Content-Security-Policy-Report-Only "([^"]+)"/)![1];
  const imgSrc = csp.match(/img-src ([^;]+)/)![1].split(' ');

  test('le SVG est chargé par un schéma que img-src autorise', () => {
    const url = svgDataUrl('<svg>é#</svg>');
    expect(imgSrc).toContain(url.slice(0, url.indexOf(':') + 1));
    expect(url).not.toContain('#');
  });
});
