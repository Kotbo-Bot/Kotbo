import { describe, test, expect } from 'bun:test';
import { customThemeContrastIssues, type CustomThemeColors } from './customTheme';

const darkDefault: CustomThemeColors = {
  background: '#09090b',
  surface: '#1c1c1f',
  text: '#fafafa',
  surfaceContainer: '#27272a',
  mode: 'dark',
};

const pairs = (colors: CustomThemeColors, accent: string) =>
  customThemeContrastIssues(colors, accent).map((issue) => issue.pair);

describe('contraste du thème personnalisé', () => {
  test('le thème par défaut avec l\'accent violet ne signale rien', () => {
    expect(customThemeContrastIssues(darkDefault, '#a78bfa')).toEqual([]);
  });

  test('un texte trop proche du fond est signalé partout où il se lit', () => {
    const muddy = { ...darkDefault, text: '#333333', background: '#222222', surfaceContainer: '#2a2a2a' };
    expect(pairs(muddy, '#a78bfa')).toEqual(['text', 'panel', 'secondaryText']);
  });

  test('un accent pâle sur fond clair est signalé seul, au seuil des composants (3:1)', () => {
    const light: CustomThemeColors = { background: '#ffffff', surface: '#ffffff', text: '#111111', surfaceContainer: '#f0f0f0', mode: 'light' };
    const issues = customThemeContrastIssues(light, '#fde047');
    expect(issues.map((issue) => issue.pair)).toEqual(['accent']);
    expect(issues[0].min).toBe(3);
    expect(issues[0].ratio).toBeLessThan(3);
  });

  test('le texte est jugé au seuil de 4,5:1', () => {
    const muddy = { ...darkDefault, text: '#555555' };
    const textIssue = customThemeContrastIssues(muddy, '#a78bfa').find((issue) => issue.pair === 'text');
    expect(textIssue?.min).toBe(4.5);
  });

  test('une couleur illisible pour le calcul ne lève pas de fausse alerte', () => {
    expect(pairs({ ...darkDefault, text: 'rgb(250,250,250)' }, '#a78bfa')).toEqual([]);
  });
});
