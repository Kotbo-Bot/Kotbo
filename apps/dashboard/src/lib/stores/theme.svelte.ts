import { m } from '../i18n';
import { buildCustomSurfaceVars, type CustomThemeColors } from '../customTheme';
import type { DashboardSeason } from '@kotbo/shared';
import { isThemeInSeason, themeInSeasonOr } from '../utils/themeSeason';

export { buildCustomSurfaceVars, type CustomThemeColors };

export type ThemeId =
  | 'light'
  | 'dark'
  | 'midnight'
  | 'nord'
  | 'sunset'
  | 'forest'
  | 'amoled'
  | 'lavender'
  | 'ocean'
  | 'christmas'
  | 'snow'
  | 'custom';

export type ThemeMode = 'light' | 'dark';

export interface ThemePreset {
  id: ThemeId;
  label: string;
  mode: ThemeMode;
  icon: string;
  preview: { bg: string; surface: string; text: string };
  vars?: Record<string, string>;
  /** Thème de saison : proposé seulement pendant cette saison du dashboard. */
  season?: DashboardSeason;
  /** Accent imposé par le thème, à la place de celui choisi par l'utilisateur. */
  accent?: AccentVars;
}

// Surface-only vars keys (no primary/secondary/tertiary - those come from accent)
const SURFACE_VAR_KEYS = [
  '--background', '--surface', '--on-background', '--on-surface',
  '--surface-container-lowest', '--surface-container-low', '--surface-container',
  '--surface-container-high', '--surface-container-highest', '--on-surface-variant',
  '--outline', '--outline-variant', '--surface-hover', '--surface-selection',
] as const;


export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'light',
    get label() { return m.thx_light(); },
    mode: 'light',
    icon: 'sun',
    preview: { bg: '#fcfbf8', surface: '#efede7', text: '#491d11' },
  },
  {
    id: 'dark',
    get label() { return m.thx_dark(); },
    mode: 'dark',
    icon: 'moon',
    preview: { bg: '#0f0f0f', surface: '#1c1c1c', text: '#e4e4e4' },
  },
  {
    id: 'midnight',
    label: 'Midnight',
    mode: 'dark',
    icon: 'moon',
    preview: { bg: '#0b1120', surface: '#131c31', text: '#e2e8f0' },
    vars: {
      '--background': '#0b1120',
      '--surface': '#0b1120',
      '--on-background': '#e2e8f0',
      '--on-surface': '#e2e8f0',
      '--surface-container-lowest': '#0f1729',
      '--surface-container-low': '#0d1322',
      '--surface-container': '#131c31',
      '--surface-container-high': '#1e293b',
      '--surface-container-highest': '#334155',
      '--on-surface-variant': '#94a3b8',
      '--outline': '#64748b',
      '--outline-variant': '#1e293b',
      '--surface-hover': 'rgba(148, 163, 184, 0.06)',
      '--surface-selection': 'rgba(96, 165, 250, 0.1)',
    },
  },
  {
    id: 'nord',
    label: 'Nord',
    mode: 'dark',
    icon: 'moon',
    preview: { bg: '#2e3440', surface: '#3b4252', text: '#eceff4' },
    vars: {
      '--background': '#2e3440',
      '--surface': '#2e3440',
      '--on-background': '#eceff4',
      '--on-surface': '#eceff4',
      '--surface-container-lowest': '#2e3440',
      '--surface-container-low': '#2e3440',
      '--surface-container': '#3b4252',
      '--surface-container-high': '#434c5e',
      '--surface-container-highest': '#4c566a',
      '--on-surface-variant': '#d8dee9',
      '--outline': '#4c566a',
      '--outline-variant': '#3b4252',
      '--surface-hover': 'rgba(216, 222, 233, 0.05)',
      '--surface-selection': 'rgba(136, 192, 208, 0.1)',
    },
  },
  {
    id: 'sunset',
    label: 'Sunset',
    mode: 'dark',
    icon: 'sun',
    preview: { bg: '#1a1014', surface: '#261a1f', text: '#fde8d8' },
    vars: {
      '--background': '#1a1014',
      '--surface': '#1a1014',
      '--on-background': '#fde8d8',
      '--on-surface': '#fde8d8',
      '--surface-container-lowest': '#1f141a',
      '--surface-container-low': '#1c1117',
      '--surface-container': '#261a1f',
      '--surface-container-high': '#362428',
      '--surface-container-highest': '#4a3035',
      '--on-surface-variant': '#c4a0a8',
      '--outline': '#8b6b72',
      '--outline-variant': '#362428',
      '--surface-hover': 'rgba(253, 186, 116, 0.06)',
      '--surface-selection': 'rgba(251, 146, 60, 0.1)',
    },
  },
  {
    id: 'forest',
    get label() { return m.thx_forest(); },
    mode: 'dark',
    icon: 'moon',
    preview: { bg: '#0c1a14', surface: '#14261c', text: '#d1fae5' },
    vars: {
      '--background': '#0c1a14',
      '--surface': '#0c1a14',
      '--on-background': '#d1fae5',
      '--on-surface': '#d1fae5',
      '--surface-container-lowest': '#0f1f18',
      '--surface-container-low': '#0e1c16',
      '--surface-container': '#14261c',
      '--surface-container-high': '#1c3327',
      '--surface-container-highest': '#2d4a3a',
      '--on-surface-variant': '#86c4a5',
      '--outline': '#4a7a64',
      '--outline-variant': '#1c3327',
      '--surface-hover': 'rgba(52, 211, 153, 0.06)',
      '--surface-selection': 'rgba(52, 211, 153, 0.1)',
    },
  },
  {
    id: 'amoled',
    label: 'AMOLED',
    mode: 'dark',
    icon: 'moon',
    preview: { bg: '#000000', surface: '#0a0a0a', text: '#ffffff' },
    vars: {
      '--background': '#000000',
      '--surface': '#000000',
      '--on-background': '#ffffff',
      '--on-surface': '#ffffff',
      '--surface-container-lowest': '#0a0a0a',
      '--surface-container-low': '#050505',
      '--surface-container': '#111111',
      '--surface-container-high': '#1a1a1a',
      '--surface-container-highest': '#2a2a2a',
      '--on-surface-variant': '#a3a3a3',
      '--outline': '#525252',
      '--outline-variant': '#1a1a1a',
      '--surface-hover': 'rgba(255, 255, 255, 0.04)',
      '--surface-selection': 'rgba(129, 140, 248, 0.08)',
    },
  },
  {
    id: 'lavender',
    get label() { return m.thx_lavender(); },
    mode: 'light',
    icon: 'sun',
    preview: { bg: '#faf5ff', surface: '#f3e8ff', text: '#3b0764' },
    vars: {
      '--background': '#faf5ff',
      '--surface': '#faf5ff',
      '--on-background': '#1e1b2e',
      '--on-surface': '#1e1b2e',
      '--surface-container-lowest': '#ffffff',
      '--surface-container-low': '#f5f0ff',
      '--surface-container': '#ede5ff',
      '--surface-container-high': '#ddd4f0',
      '--surface-container-highest': '#cdc4e0',
      '--on-surface-variant': '#6b5f80',
      '--outline': '#8e82a3',
      '--outline-variant': '#ddd4f0',
      '--surface-hover': 'rgba(124, 58, 237, 0.04)',
      '--surface-selection': 'rgba(124, 58, 237, 0.08)',
    },
  },
  {
    id: 'ocean',
    get label() { return m.thx_ocean(); },
    mode: 'light',
    icon: 'sun',
    preview: { bg: '#f0f9ff', surface: '#e0f2fe', text: '#0c4a6e' },
    vars: {
      '--background': '#f0f9ff',
      '--surface': '#f0f9ff',
      '--on-background': '#0c4a6e',
      '--on-surface': '#0c4a6e',
      '--surface-container-lowest': '#ffffff',
      '--surface-container-low': '#ecfeff',
      '--surface-container': '#e0f2fe',
      '--surface-container-high': '#bae6fd',
      '--surface-container-highest': '#7dd3fc',
      '--on-surface-variant': '#475569',
      '--outline': '#64748b',
      '--outline-variant': '#bae6fd',
      '--surface-hover': 'rgba(2, 132, 199, 0.04)',
      '--surface-selection': 'rgba(2, 132, 199, 0.08)',
    },
  },
  {
    id: 'christmas',
    get label() { return m.thx_christmas(); },
    mode: 'dark',
    icon: 'moon',
    season: 'winter',
    preview: { bg: '#0d1f17', surface: '#1a3629', text: '#f3efe6' },
    vars: {
      '--background': '#0d1f17',
      '--surface': '#0d1f17',
      '--on-background': '#f3efe6',
      '--on-surface': '#f3efe6',
      '--surface-container-lowest': '#091811',
      '--surface-container-low': '#11261c',
      '--surface-container': '#132a20',
      '--surface-container-high': '#1a3629',
      '--surface-container-highest': '#224434',
      '--on-surface-variant': '#b9c7bd',
      '--outline': '#5f7a6b',
      '--outline-variant': '#2c4a3b',
      '--surface-hover': 'rgba(255, 255, 255, 0.04)',
      '--surface-selection': 'rgba(224, 176, 48, 0.10)',
    },
    accent: {
      '--primary-color': '#ef5350',
      '--on-primary-color': '#3b0a0a',
      '--primary-container-color': '#7f1d1d',
      '--on-primary-container-color': '#fecaca',
      '--secondary-color': '#e0b030',
      '--secondary-container-color': '#5c4410',
      '--on-secondary-container-color': '#fdecc0',
      '--tertiary-color': '#66bb6a',
      '--tertiary-container-color': '#1b4d2b',
      '--on-tertiary-container-color': '#c8e6c9',
    },
  },
  {
    id: 'snow',
    get label() { return m.thx_snow(); },
    mode: 'light',
    icon: 'sun',
    season: 'winter',
    preview: { bg: '#f7fafc', surface: '#e8f0f5', text: '#1b2a33' },
    vars: {
      '--background': '#f7fafc',
      '--surface': '#f7fafc',
      '--on-background': '#1b2a33',
      '--on-surface': '#1b2a33',
      '--surface-container-lowest': '#ffffff',
      '--surface-container-low': '#f1f6f9',
      '--surface-container': '#e8f0f5',
      '--surface-container-high': '#d6e3ec',
      '--surface-container-highest': '#c3d4e0',
      '--on-surface-variant': '#4a5d6a',
      '--outline': '#768a98',
      '--outline-variant': '#c9d8e2',
      '--surface-hover': 'rgba(198, 40, 40, 0.04)',
      '--surface-selection': 'rgba(46, 125, 50, 0.08)',
    },
    accent: {
      '--primary-color': '#c62828',
      '--on-primary-color': '#ffffff',
      '--primary-container-color': '#ffebee',
      '--on-primary-container-color': '#7f1d1d',
      '--secondary-color': '#2e7d32',
      '--secondary-container-color': '#c8e6c9',
      '--on-secondary-container-color': '#1b5e20',
      '--tertiary-color': '#a16207',
      '--tertiary-container-color': '#fef3c7',
      '--on-tertiary-container-color': '#713f12',
    },
  },
];

/** Thèmes à proposer aujourd'hui : ceux de saison n'apparaissent que pendant leur saison. */
export function availableThemePresets(now = new Date()): ThemePreset[] {
  return THEME_PRESETS.filter((preset) => isThemeInSeason(preset.season, now));
}

/** Un thème de saison choisi plus tôt cède la place au thème de base de son mode. */
function inSeason(id: ThemeId): ThemeId {
  return themeInSeasonOr(id, THEME_PRESETS, new Date());
}

// ─── Accent color system ────────────────────────────────────────────

export type AccentColorId = 'violet' | 'blue' | 'green' | 'rose' | 'orange' | 'cyan';

interface AccentVars {
  '--primary-color': string;
  '--on-primary-color': string;
  '--primary-container-color': string;
  '--on-primary-container-color': string;
  '--secondary-color': string;
  '--secondary-container-color': string;
  '--on-secondary-container-color': string;
  '--tertiary-color': string;
  '--tertiary-container-color': string;
  '--on-tertiary-container-color': string;
}

export const ACCENT_COLORS: Record<AccentColorId, { hex: string; light: AccentVars; dark: AccentVars }> = {
  violet: {
    hex: '#8b5cf6',
    light: {
      '--primary-color': '#7c3aed',
      '--on-primary-color': '#ffffff',
      '--primary-container-color': '#ede9fe',
      '--on-primary-container-color': '#4c1d95',
      '--secondary-color': '#8b5cf6',
      '--secondary-container-color': '#ddd6fe',
      '--on-secondary-container-color': '#5b21b6',
      '--tertiary-color': '#a78bfa',
      '--tertiary-container-color': '#ede9fe',
      '--on-tertiary-container-color': '#6d28d9',
    },
    dark: {
      '--primary-color': '#a78bfa',
      '--on-primary-color': '#2e1065',
      '--primary-container-color': '#3b0f8a',
      '--on-primary-container-color': '#ddd6fe',
      '--secondary-color': '#c4b5fd',
      '--secondary-container-color': '#4c1d95',
      '--on-secondary-container-color': '#ede9fe',
      '--tertiary-color': '#c084fc',
      '--tertiary-container-color': '#581c87',
      '--on-tertiary-container-color': '#f3e8ff',
    },
  },
  blue: {
    hex: '#3b82f6',
    light: {
      '--primary-color': '#2563eb',
      '--on-primary-color': '#ffffff',
      '--primary-container-color': '#dbeafe',
      '--on-primary-container-color': '#1e3a5f',
      '--secondary-color': '#3b82f6',
      '--secondary-container-color': '#bfdbfe',
      '--on-secondary-container-color': '#1e40af',
      '--tertiary-color': '#60a5fa',
      '--tertiary-container-color': '#dbeafe',
      '--on-tertiary-container-color': '#1d4ed8',
    },
    dark: {
      '--primary-color': '#60a5fa',
      '--on-primary-color': '#1e3a5f',
      '--primary-container-color': '#1e3a8a',
      '--on-primary-container-color': '#bfdbfe',
      '--secondary-color': '#93c5fd',
      '--secondary-container-color': '#1e40af',
      '--on-secondary-container-color': '#dbeafe',
      '--tertiary-color': '#7dd3fc',
      '--tertiary-container-color': '#0c4a6e',
      '--on-tertiary-container-color': '#e0f2fe',
    },
  },
  green: {
    hex: '#10b981',
    light: {
      '--primary-color': '#059669',
      '--on-primary-color': '#ffffff',
      '--primary-container-color': '#d1fae5',
      '--on-primary-container-color': '#064e3b',
      '--secondary-color': '#10b981',
      '--secondary-container-color': '#a7f3d0',
      '--on-secondary-container-color': '#065f46',
      '--tertiary-color': '#34d399',
      '--tertiary-container-color': '#d1fae5',
      '--on-tertiary-container-color': '#047857',
    },
    dark: {
      '--primary-color': '#34d399',
      '--on-primary-color': '#064e3b',
      '--primary-container-color': '#065f46',
      '--on-primary-container-color': '#a7f3d0',
      '--secondary-color': '#6ee7b7',
      '--secondary-container-color': '#047857',
      '--on-secondary-container-color': '#d1fae5',
      '--tertiary-color': '#5eead4',
      '--tertiary-container-color': '#134e4a',
      '--on-tertiary-container-color': '#ccfbf1',
    },
  },
  rose: {
    hex: '#f43f5e',
    light: {
      '--primary-color': '#e11d48',
      '--on-primary-color': '#ffffff',
      '--primary-container-color': '#ffe4e6',
      '--on-primary-container-color': '#881337',
      '--secondary-color': '#f43f5e',
      '--secondary-container-color': '#fecdd3',
      '--on-secondary-container-color': '#9f1239',
      '--tertiary-color': '#fb7185',
      '--tertiary-container-color': '#ffe4e6',
      '--on-tertiary-container-color': '#be123c',
    },
    dark: {
      '--primary-color': '#fb7185',
      '--on-primary-color': '#881337',
      '--primary-container-color': '#9f1239',
      '--on-primary-container-color': '#fecdd3',
      '--secondary-color': '#fda4af',
      '--secondary-container-color': '#be123c',
      '--on-secondary-container-color': '#ffe4e6',
      '--tertiary-color': '#f9a8d4',
      '--tertiary-container-color': '#831843',
      '--on-tertiary-container-color': '#fce7f3',
    },
  },
  orange: {
    hex: '#f97316',
    light: {
      '--primary-color': '#ea580c',
      '--on-primary-color': '#ffffff',
      '--primary-container-color': '#ffedd5',
      '--on-primary-container-color': '#7c2d12',
      '--secondary-color': '#f97316',
      '--secondary-container-color': '#fed7aa',
      '--on-secondary-container-color': '#9a3412',
      '--tertiary-color': '#fb923c',
      '--tertiary-container-color': '#ffedd5',
      '--on-tertiary-container-color': '#c2410c',
    },
    dark: {
      '--primary-color': '#fb923c',
      '--on-primary-color': '#431407',
      '--primary-container-color': '#7c2d12',
      '--on-primary-container-color': '#fed7aa',
      '--secondary-color': '#fdba74',
      '--secondary-container-color': '#9a3412',
      '--on-secondary-container-color': '#ffedd5',
      '--tertiary-color': '#fbbf24',
      '--tertiary-container-color': '#713f12',
      '--on-tertiary-container-color': '#fef3c7',
    },
  },
  cyan: {
    hex: '#06b6d4',
    light: {
      '--primary-color': '#0891b2',
      '--on-primary-color': '#ffffff',
      '--primary-container-color': '#cffafe',
      '--on-primary-container-color': '#164e63',
      '--secondary-color': '#06b6d4',
      '--secondary-container-color': '#a5f3fc',
      '--on-secondary-container-color': '#155e75',
      '--tertiary-color': '#22d3ee',
      '--tertiary-container-color': '#cffafe',
      '--on-tertiary-container-color': '#0e7490',
    },
    dark: {
      '--primary-color': '#22d3ee',
      '--on-primary-color': '#164e63',
      '--primary-container-color': '#155e75',
      '--on-primary-container-color': '#a5f3fc',
      '--secondary-color': '#67e8f9',
      '--secondary-container-color': '#0e7490',
      '--on-secondary-container-color': '#cffafe',
      '--tertiary-color': '#5eead4',
      '--tertiary-container-color': '#134e4a',
      '--on-tertiary-container-color': '#ccfbf1',
    },
  },
};

// ─── Custom theme ───────────────────────────────────────────────────

const DEFAULT_CUSTOM_COLORS: CustomThemeColors = {
  background: '#09090b',
  surface: '#1c1c1f',
  text: '#fafafa',
  surfaceContainer: '#27272a',
  mode: 'dark',
};

// ─── Store ──────────────────────────────────────────────────────────

const THEME_KEY = 'kotbo_theme';
const CUSTOM_COLORS_KEY = 'kotbo_custom_theme';
/**
 * Dernier thème retenu pour chaque mode. Le bouton clair/sombre y revient au
 * lieu de retomber sur les presets nus : sans ça, basculer depuis Midnight
 * effaçait le choix de l'utilisateur, qui devait le refaire à chaque aller-retour.
 */
const PREFERRED_KEY = 'kotbo_theme_preferred';

function createThemeStore() {
  const savedId = (typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_KEY) : null) as ThemeId | null;

  const initialThemeId: ThemeId =
    savedId && (THEME_PRESETS.some(p => p.id === savedId) || savedId === 'custom') ? inSeason(savedId) : 'dark';

  let themeId = $state<ThemeId>(initialThemeId);
  let customColors = $state<CustomThemeColors>(loadCustomColors());
  let currentAccent = $state<AccentColorId>('green');
  let preferredByMode = $state<Record<ThemeMode, ThemeId>>(loadPreferred());

  function loadPreferred(): Record<ThemeMode, ThemeId> {
    const fallback: Record<ThemeMode, ThemeId> = { light: 'light', dark: 'dark' };
    try {
      if (typeof localStorage === 'undefined') return fallback;
      const raw = localStorage.getItem(PREFERRED_KEY);
      if (raw) {
        const saved: Record<ThemeMode, ThemeId> = { ...fallback, ...JSON.parse(raw) };
        return { light: inSeason(saved.light), dark: inSeason(saved.dark) };
      }
    } catch { /* ignore */ }
    return fallback;
  }

  function modeOf(id: ThemeId): ThemeMode {
    if (id === 'custom') return customColors.mode;
    return THEME_PRESETS.find(p => p.id === id)?.mode ?? 'dark';
  }

  /** Retient un thème comme choix de l'utilisateur pour le mode auquel il appartient. */
  function rememberPreferred(id: ThemeId) {
    const next: Record<ThemeMode, ThemeId> = { ...preferredByMode };
    next[modeOf(id)] = id;
    preferredByMode = next;
    try {
      localStorage.setItem(PREFERRED_KEY, JSON.stringify(preferredByMode));
    } catch { /* ignore */ }
  }

  function themeForMode(mode: ThemeMode): ThemeId {
    const candidate = preferredByMode[mode];
    // Le thème « custom » peut avoir changé de mode depuis qu'il a été retenu :
    // on ne le ressort que s'il correspond toujours au mode demandé.
    if (candidate && modeOf(candidate) === mode) return candidate;
    return mode === 'dark' ? 'dark' : 'light';
  }

  function applyThemeId(requested: ThemeId) {
    const id = inSeason(requested);
    themeId = id;
    rememberPreferred(id);
    try {
      localStorage.setItem(THEME_KEY, id);
    } catch { /* ignore */ }
    applyAll();
  }

  /** Bascule clair/sombre : la seule application qui s'enregistre d'elle-même. */
  function chooseThemeId(id: ThemeId) {
    applyThemeId(id);
    syncThemeToDb(id, customColors);
  }

  function loadCustomColors(): CustomThemeColors {
    try {
      if (typeof localStorage === 'undefined') return { ...DEFAULT_CUSTOM_COLORS };
      const raw = localStorage.getItem(CUSTOM_COLORS_KEY);
      if (raw) return { ...DEFAULT_CUSTOM_COLORS, ...JSON.parse(raw) };
    } catch { /* ignore */ }
    return { ...DEFAULT_CUSTOM_COLORS };
  }

  function getMode(): ThemeMode {
    return modeOf(themeId);
  }


  function applySurfaceVars() {
    if (typeof document === 'undefined') return;

    const mode = getMode();
    document.documentElement.classList.toggle('dark', mode === 'dark');
    // Sans `.light`, @kotbo/ui applique ses jetons sombres aux thèmes clairs (lavande, océan, custom) si l'OS est en sombre.
    document.documentElement.classList.toggle('light', mode === 'light');
    document.documentElement.dataset.theme = themeId;

    const preset = THEME_PRESETS.find(p => p.id === themeId);
    const vars = themeId === 'custom'
      ? buildCustomSurfaceVars(customColors)
      : preset?.vars;

    // Clear previous surface vars first
    for (const key of SURFACE_VAR_KEYS) {
      document.documentElement.style.removeProperty(key);
    }

    if (vars) {
      for (const [key, value] of Object.entries(vars)) {
        document.documentElement.style.setProperty(key, value);
      }
    }
  }

  function applyAccentVars() {
    if (typeof document === 'undefined') return;
    const mode = getMode();
    const accent = ACCENT_COLORS[currentAccent];
    if (!accent) return;

    const vars = THEME_PRESETS.find(p => p.id === themeId)?.accent ?? (mode === 'dark' ? accent.dark : accent.light);
    for (const [key, value] of Object.entries(vars)) {
      document.documentElement.style.setProperty(key, value);
    }
  }

  function applyAll() {
    applySurfaceVars();
    applyAccentVars();
  }

  async function syncThemeToDb(id: ThemeId, colors: CustomThemeColors) {
    try {
      const { authStore } = await import('./auth.svelte');
      if (!authStore.selectedGuildId || !authStore.token) return;
      const { updateUserSettings } = await import('../api');
      await updateUserSettings({
        themeId: id,
        ...(id === 'custom' && { customTheme: colors })
      });
    } catch (e) {
      // ignore
    }
  }

  rememberPreferred(initialThemeId);
  applyAll();

  return {
    get dark() {
      return getMode() === 'dark';
    },

    set dark(value: boolean) {
      chooseThemeId(themeForMode(value ? 'dark' : 'light'));
    },

    get themeId() {
      return themeId;
    },

    set themeId(id: ThemeId) {
      applyThemeId(id);
    },

    get mode(): ThemeMode {
      return getMode();
    },

    get customColors() {
      return customColors;
    },

    setCustomColors(colors: CustomThemeColors) {
      customColors = { ...colors };
      localStorage.setItem(CUSTOM_COLORS_KEY, JSON.stringify(customColors));
      // Le mode du thème custom vient de changer : il doit être retenu pour le
      // bon mode, sinon la bascule le proposerait encore pour l'ancien.
      if (themeId === 'custom') { rememberPreferred('custom'); applyAll(); }
    },

    setAccent(accent: AccentColorId) {
      currentAccent = accent;
      applyAccentVars();
    },

    toggle() {
      chooseThemeId(themeForMode(getMode() === 'dark' ? 'light' : 'dark'));
    },
  };
}

export const themeStore = createThemeStore();
