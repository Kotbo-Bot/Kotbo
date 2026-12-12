import { describe, expect, test } from 'bun:test';
import {
  cardPalette,
  normalizeButtonEmoji,
  normalizeHexColor,
  parseWelcomeButtons,
  pickWelcomeText,
} from '../../services/features/welcomeAppearance.js';

describe('tirage du texte de bienvenue', () => {
  test('tire parmi le texte principal et les variantes', () => {
    expect(pickWelcomeText('a', ['b', 'c'], () => 0)).toBe('a');
    expect(pickWelcomeText('a', ['b', 'c'], () => 0.5)).toBe('b');
    expect(pickWelcomeText('a', ['b', 'c'], () => 0.99)).toBe('c');
  });

  test('écarte les textes vides, carte seule si aucun texte', () => {
    expect(pickWelcomeText('', ['  ', 'x'], () => 0.9)).toBe('x');
    expect(pickWelcomeText('', [], () => 0.3)).toBe('');
  });
});

describe('boutons de bienvenue', () => {
  test('garde les liens valides avec leur emoji, jette le reste', () => {
    const buttons = parseWelcomeButtons([
      { label: 'Règlement', url: 'https://exemple.fr/regles', emoji: '📜' },
      { label: 'Sans lien', url: 'javascript:alert(1)' },
      { label: '', url: 'https://exemple.fr' },
      { label: 'Perso', url: 'https://exemple.fr', emoji: '<:kotbo:123456789012345678>' },
      { label: 'Emoji faux', url: 'https://exemple.fr', emoji: 'bonjour' },
    ]);
    expect(buttons.map((b) => b.label)).toEqual(['Règlement', 'Perso', 'Emoji faux']);
    expect(buttons[0].emoji).toBe('📜');
    expect(buttons[2].emoji).toBeNull();
  });

  test('plafonne à 5 boutons', () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ label: `b${i}`, url: 'https://exemple.fr' }));
    expect(parseWelcomeButtons(many)).toHaveLength(5);
  });

  test('emoji : unicode ou personnalisé seulement', () => {
    expect(normalizeButtonEmoji('🎉')).toBe('🎉');
    expect(normalizeButtonEmoji('<a:wave:123456789012345678>')).toBe('<a:wave:123456789012345678>');
    expect(normalizeButtonEmoji('abc')).toBeNull();
  });
});

describe('fond de la carte', () => {
  test('couleur personnalisée : #rrggbb seulement', () => {
    expect(normalizeHexColor('#AABBCC')).toBe('#aabbcc');
    expect(normalizeHexColor('red')).toBeNull();
    expect(normalizeHexColor('#abc')).toBeNull();
  });

  test('le texte suit la clarté du fond', () => {
    expect(cardPalette('LIGHT', null).title).toBe('#111827');
    expect(cardPalette('DARK', null).title).toBe('#ffffff');
    expect(cardPalette('CUSTOM', '#ffffff').title).toBe('#111827');
    expect(cardPalette('CUSTOM', '#101010').title).toBe('#ffffff');
    expect(cardPalette('CUSTOM', null).from).toBe('#0b0e14');
  });
});

describe('variable {user.created}', () => {
  test('rend la date de création du compte en horodatage Discord', async () => {
    const { resolvePlaceholders } = await import('../../utils/placeholders.js');
    const member = { id: '42', displayName: 'Lou', user: { username: 'lou', createdTimestamp: 1_700_000_000_000 } };
    expect(resolvePlaceholders('Compte créé le {user.created}', { guild: {} as never, member })).toBe('Compte créé le <t:1700000000:D>');
  });
});
