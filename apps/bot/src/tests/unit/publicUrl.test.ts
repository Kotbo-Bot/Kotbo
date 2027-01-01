import { afterEach, describe, expect, test } from 'bun:test';
import { isPublicPath, toPublicUrl } from '../../utils/publicUrl.js';

const { DASHBOARD_URL, PUBLIC_URL } = process.env;

afterEach(() => {
  process.env.DASHBOARD_URL = DASHBOARD_URL;
  process.env.PUBLIC_URL = PUBLIC_URL;
  if (DASHBOARD_URL === undefined) delete process.env.DASHBOARD_URL;
  if (PUBLIC_URL === undefined) delete process.env.PUBLIC_URL;
});

describe('publicUrl', () => {
  test('ne remplace que le dashboard principal', () => {
    process.env.DASHBOARD_URL = 'https://dash.kotbo.fr/';
    process.env.PUBLIC_URL = 'https://kotbo.fr';
    expect(toPublicUrl('https://dash.kotbo.fr')).toBe('https://kotbo.fr');
    expect(toPublicUrl('https://panel.commu.fr')).toBe('https://panel.commu.fr');
    delete process.env.PUBLIC_URL;
    expect(toPublicUrl('https://dash.kotbo.fr')).toBe('https://dash.kotbo.fr');
  });

  test('reconnaît les pages publiques', () => {
    expect(isPublicPath('/transcripts/abc')).toBe(true);
    expect(isPublicPath('/913791560615854120/news')).toBe(true);
    expect(isPublicPath('/sanctions')).toBe(false);
    expect(isPublicPath('/')).toBe(false);
  });
});
