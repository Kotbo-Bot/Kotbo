import { dashboardSeasonFor, type DashboardSeason } from '@kotbo/shared';

/**
 * Thèmes de saison : proposés seulement pendant leur saison du dashboard
 * (voir dashboardSeasonFor). Hors saison, celui qui l'avait choisi retombe sur
 * le thème de base de même mode (clair ou sombre).
 */
export function isThemeInSeason(season: DashboardSeason | undefined, now: Date): boolean {
  return !season || dashboardSeasonFor(now) === season;
}

interface SeasonalPreset<T extends string> {
  readonly id: T;
  readonly mode: 'light' | 'dark';
  readonly season?: DashboardSeason;
}

export function themeInSeasonOr<T extends string>(id: T, presets: readonly SeasonalPreset<T>[], now: Date): T | 'light' | 'dark' {
  const preset = presets.find((p) => p.id === id);
  if (!preset || isThemeInSeason(preset.season, now)) return id;
  return preset.mode;
}
