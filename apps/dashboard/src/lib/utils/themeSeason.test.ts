import { describe, expect, test } from 'bun:test';
import { isThemeInSeason, themeInSeasonOr } from './themeSeason';

const DECEMBER_21 = new Date(Date.UTC(2026, 11, 21, 12));
const JANUARY_10 = new Date(Date.UTC(2027, 0, 10, 12));

describe('thèmes de saison', () => {
  test('un thème sans saison est toujours proposé', () => {
    expect(isThemeInSeason(undefined, JANUARY_10)).toBe(true);
  });

  test('un thème d’hiver n’est proposé que pendant l’hiver du dashboard', () => {
    expect(isThemeInSeason('winter', DECEMBER_21)).toBe(true);
    expect(isThemeInSeason('winter', JANUARY_10)).toBe(false);
  });

  test('hors saison, un thème de saison laisse la place au thème de base de son mode', () => {
    const presets = [
      { id: 'noel', mode: 'dark', season: 'winter' },
      { id: 'neige', mode: 'light', season: 'winter' },
      { id: 'ocean', mode: 'light' },
    ] as const;
    expect(themeInSeasonOr('noel', presets, JANUARY_10)).toBe('dark');
    expect(themeInSeasonOr('neige', presets, JANUARY_10)).toBe('light');
    expect(themeInSeasonOr('noel', presets, DECEMBER_21)).toBe('noel');
    expect(themeInSeasonOr('ocean', presets, JANUARY_10)).toBe('ocean');
    expect(themeInSeasonOr('custom', presets, JANUARY_10)).toBe('custom');
  });
});
