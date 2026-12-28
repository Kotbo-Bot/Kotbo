import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrastRatio } from '@kotbo/shared';

/**
 * Contrastes des themes fournis (RGAA 3.2 et 3.3), lus dans les sources : le
 * store de theme est en runes et ne s'importe pas hors du compilateur Svelte.
 */
type Vars = Record<string, string>;
type Mode = 'light' | 'dark';

const css = readFileSync(join(import.meta.dir, '..', 'app.css'), 'utf-8').replace(/\r\n/g, '\n');
const store = readFileSync(join(import.meta.dir, 'stores', 'theme.svelte.ts'), 'utf-8').replace(/\r\n/g, '\n');

const cssVars = (block: string): Vars =>
  Object.fromEntries([...block.matchAll(/(--[\w-]+): (#[0-9a-f]{6});/gi)].map(([, name, value]) => [name, value]));
const tsVars = (block: string): Vars =>
  Object.fromEntries([...block.matchAll(/'(--[\w-]+)': '(#[0-9a-f]{6})'/gi)].map(([, name, value]) => [name, value]));
const cssBlock = (start: string) => css.slice(css.indexOf(start)).split('\n}')[0];

const BASE: Record<Mode, Vars> = {
  light: cssVars(cssBlock('--background: #fcfbf8')),
  dark: cssVars(cssBlock(':root.dark {')),
};

const presets = store
  .slice(store.indexOf('THEME_PRESETS'), store.indexOf('ACCENT_COLORS'))
  .split(/\n {4}id: '/)
  .slice(1)
  .map((part) => ({
    id: part.slice(0, part.indexOf("'")),
    mode: (part.match(/mode: '(light|dark)'/)?.[1] ?? 'dark') as Mode,
    vars: tsVars(part.match(/\n {4}vars: \{([\s\S]*?)\n {4}\}/)?.[1] ?? ''),
    accent: tsVars(part.match(/\n {4}accent: \{([\s\S]*?)\n {4}\}/)?.[1] ?? ''),
  }));

const accents = [...store.slice(store.indexOf('export const ACCENT_COLORS')).matchAll(/\n {2}(\w+): \{\n {4}hex:[\s\S]*?light: \{([\s\S]*?)\n {4}\},\s+dark: \{([\s\S]*?)\n {4}\}/g)]
  .map(([, id, light, dark]) => ({ id, light: tsVars(light), dark: tsVars(dark) }));

const BACKGROUNDS = ['--background', '--surface-container-lowest', '--surface-container-low', '--surface-container'];
const KEYS = ['primary', 'secondary', 'tertiary'];

function mix(fg: string, bg: string, alpha: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(channel(fg, i) * alpha + channel(bg, i) * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
}

function below(min: number, label: string, fg: string, bg: string): string[] {
  const ratio = contrastRatio(fg, bg);
  return ratio < min ? [`${label} : ${ratio.toFixed(2)}`] : [];
}

describe('contrastes des themes', () => {
  test('les themes et les accents sont bien lus', () => {
    expect(presets.length).toBeGreaterThanOrEqual(11);
    expect(accents.length).toBe(6);
  });

  test('textes sur tous les fonds de surface a 4,5:1 (RGAA 3.2)', () => {
    const issues = presets.flatMap(({ id, mode, vars }) => {
      const theme = { ...BASE[mode], ...vars };
      return [...BACKGROUNDS, '--surface-container-high'].flatMap((bg) =>
        ['--on-surface', '--on-surface-variant'].flatMap((fg) => below(4.5, `${id} ${fg} sur ${bg}`, theme[fg], theme[bg])),
      );
    });
    expect(issues).toEqual([]);
  });

  test('accents et statuts lisibles en texte et en fond de bouton (RGAA 3.2)', () => {
    const issues = presets.flatMap(({ id, mode, vars, accent }) => {
      const theme = { ...BASE[mode], ...vars };
      const palettes = Object.keys(accent).length
        ? [{ id: 'impose', colors: accent }]
        : [{ id: 'base', colors: BASE[mode] }, ...accents.map((a) => ({ id: a.id, colors: a[mode] }))];
      const onContainers = ['warning', 'success', 'error', 'info'].flatMap((status) =>
        BACKGROUNDS.flatMap((bg) => below(4.5, `${id} on-${status}-container sur ${bg}`, theme[`--on-${status}-container-color`], theme[bg])),
      );
      const statuses = ['warning', 'success', 'error'].flatMap((status) =>
        BACKGROUNDS.flatMap((bg) => below(4.45, `${id} ${status} sur ${bg}`, theme[`--${status}-color`], theme[bg])),
      );
      return [...onContainers, ...statuses].concat(
        palettes.flatMap((palette) =>
          KEYS.flatMap((key) => {
            const color = palette.colors[`--${key}-color`];
            const on = palette.colors[`--on-${key}-color`] ?? BASE[mode][`--on-${key}-color`];
            return [
              ...BACKGROUNDS.flatMap((bg) => below(4.5, `${id}/${palette.id} ${key} sur ${bg}`, color, theme[bg])),
              ...below(4.5, `${id}/${palette.id} texte sur ${key}`, on, color),
            ];
          }),
        ),
      );
    });
    expect(issues).toEqual([]);
  });

  test('bordure des champs a 3:1 (RGAA 3.3)', () => {
    const alphas = [...css.matchAll(/--field-border-color: color-mix\(in srgb, var\(--on-surface\) (\d+)%, transparent\)/g)].map(([, value]) => Number(value) / 100);
    expect(alphas.length).toBe(2);
    const issues = presets.flatMap(({ id, mode, vars }) => {
      const theme = { ...BASE[mode], ...vars };
      return alphas.flatMap((alpha) =>
        BACKGROUNDS.flatMap((bg) => below(3, `${id} bordure sur ${bg}`, mix(theme['--on-surface'], theme[bg], alpha), theme[bg])),
      );
    });
    expect(issues).toEqual([]);
  });
});
