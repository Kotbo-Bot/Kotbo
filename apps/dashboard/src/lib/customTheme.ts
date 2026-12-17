/**
 * Thème personnalisé : variables CSS déduites des quatre couleurs choisies, et
 * contrôle de leur lisibilité. Sorti du store de thème (en runes) pour être
 * testable seul.
 */
import { contrastRatio } from '@kotbo/shared';
import type { ThemeMode } from './stores/theme.svelte';

export interface CustomThemeColors {
  background: string;
  surface: string;
  text: string;
  surfaceContainer: string;
  mode: ThemeMode;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!m) return null;
  return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

function lighten(hex: string, amount: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const r = Math.min(255, Math.round(rgb.r + (255 - rgb.r) * amount));
  const g = Math.min(255, Math.round(rgb.g + (255 - rgb.g) * amount));
  const b = Math.min(255, Math.round(rgb.b + (255 - rgb.b) * amount));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function darken(hex: string, amount: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const r = Math.max(0, Math.round(rgb.r * (1 - amount)));
  const g = Math.max(0, Math.round(rgb.g * (1 - amount)));
  const b = Math.max(0, Math.round(rgb.b * (1 - amount)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function buildCustomSurfaceVars(colors: CustomThemeColors): Record<string, string> {
  const isDark = colors.mode === 'dark';
  const mix = isDark ? lighten : darken;
  const textSecondary = isDark ? darken(colors.text, 0.35) : lighten(colors.text, 0.35);
  const outline = isDark ? lighten(colors.background, 0.25) : darken(colors.background, 0.25);

  return {
    '--background': colors.background,
    '--surface': colors.background,
    '--on-background': colors.text,
    '--on-surface': colors.text,
    '--surface-container-lowest': isDark ? lighten(colors.background, 0.04) : '#ffffff',
    '--surface-container-low': isDark ? lighten(colors.background, 0.02) : darken(colors.background, 0.02),
    '--surface-container': colors.surfaceContainer,
    '--surface-container-high': mix(colors.surfaceContainer, 0.15),
    '--surface-container-highest': mix(colors.surfaceContainer, 0.35),
    '--on-surface-variant': textSecondary,
    '--outline': outline,
    '--outline-variant': isDark ? lighten(colors.background, 0.1) : darken(colors.background, 0.1),
    '--surface-hover': isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
    '--surface-selection': isDark ? 'rgba(129,140,248,0.08)' : 'rgba(99,102,241,0.06)',
  };
}

export type ContrastPair = 'text' | 'panel' | 'secondaryText' | 'accent';

export interface ContrastIssue {
  pair: ContrastPair;
  ratio: number;
  min: number;
}

/** Seuils RGAA 3.2 (texte, 4,5:1) et 3.3 (composants d'interface, 3:1). */
const TEXT_MIN = 4.5;
const COMPONENT_MIN = 3;

const isHex = (color: string) => /^#[0-9a-f]{6}$/i.test(color);

/**
 * Couples de couleurs du thème personnalisé qui passent sous leur seuil,
 * jugés sur les variables réellement appliquées (le texte secondaire est
 * dérivé du texte). `accent` est la couleur primaire de l'accent choisi,
 * dans le mode du thème. Une couleur que le calcul ne sait pas lire est
 * ignorée plutôt que signalée à tort.
 */
export function customThemeContrastIssues(colors: CustomThemeColors, accent: string): ContrastIssue[] {
  const vars = buildCustomSurfaceVars(colors);
  const background = vars['--background'];
  const checks: { pair: ContrastPair; fg: string; bg: string; min: number }[] = [
    { pair: 'text', fg: vars['--on-surface'], bg: background, min: TEXT_MIN },
    { pair: 'panel', fg: vars['--on-surface'], bg: vars['--surface-container'], min: TEXT_MIN },
    { pair: 'secondaryText', fg: vars['--on-surface-variant'], bg: background, min: TEXT_MIN },
    { pair: 'accent', fg: accent, bg: background, min: COMPONENT_MIN },
  ];

  return checks
    .filter(({ fg, bg }) => isHex(fg) && isHex(bg))
    .map(({ pair, fg, bg, min }) => ({ pair, ratio: contrastRatio(fg, bg), min }))
    .filter(({ ratio, min }) => ratio < min);
}
