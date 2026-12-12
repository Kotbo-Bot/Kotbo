import { describe, expect, test } from 'bun:test';
import {
  DISCORD_BUTTON_EMOJI_MAX,
  DISCORD_BUTTON_LABEL_MAX,
  EMBED_IMAGE_URL_MAX,
  parseDiscordButtonStyle,
  readEmbedColor,
  readEmbedImageUrl,
  readDiscordButtonLook,
} from '@kotbo/shared';

describe('parseDiscordButtonStyle', () => {
  test('reconnait les quatre couleurs de Discord', () => {
    for (const style of ['secondary', 'primary', 'success', 'danger'] as const) expect(parseDiscordButtonStyle(style)).toBe(style);
  });

  test('rend null pour le reste', () => {
    expect(parseDiscordButtonStyle('arc-en-ciel')).toBeNull();
    expect(parseDiscordButtonStyle(undefined)).toBeNull();
    expect(parseDiscordButtonStyle('link')).toBeNull();
  });
});

describe('readDiscordButtonLook', () => {
  test('absent ou vide : le bouton garde son apparence par defaut', () => {
    expect(readDiscordButtonLook(undefined)).toEqual({});
    expect(readDiscordButtonLook(null)).toEqual({});
    expect(readDiscordButtonLook({ label: '  ', emoji: '', style: '' })).toEqual({});
  });

  test('garde le texte et l emoji sans espaces autour, et la couleur', () => {
    expect(readDiscordButtonLook({ label: ' Je tente ma chance ', emoji: ' <:ticket:123456789012345678> ', style: 'success' }))
      .toEqual({ label: 'Je tente ma chance', emoji: '<:ticket:123456789012345678>', style: 'success' });
  });

  test('ne garde que les champs connus', () => {
    expect(readDiscordButtonLook({ label: 'Go', url: 'https://exemple.fr' })).toEqual({ label: 'Go' });
  });

  test('refuse un texte ou un emoji trop longs, une couleur inconnue ou autre chose qu un objet', () => {
    expect(readDiscordButtonLook({ label: 'x'.repeat(DISCORD_BUTTON_LABEL_MAX + 1) })).toBeNull();
    expect(readDiscordButtonLook({ emoji: 'x'.repeat(DISCORD_BUTTON_EMOJI_MAX + 1) })).toBeNull();
    expect(readDiscordButtonLook({ style: 'link' })).toBeNull();
    expect(readDiscordButtonLook({ label: 12 })).toBeNull();
    expect(readDiscordButtonLook('primary')).toBeNull();
    expect(readDiscordButtonLook([])).toBeNull();
  });
});

describe('readEmbedColor', () => {
  test('rend un hexadecimal a six chiffres en majuscules', () => {
    expect(readEmbedColor(' #f1c40f ')).toBe('#F1C40F');
  });

  test('rend null pour le reste', () => {
    expect(readEmbedColor('#fff')).toBeNull();
    expect(readEmbedColor('rouge')).toBeNull();
    expect(readEmbedColor(0xf1c40f)).toBeNull();
  });
});

describe('readEmbedImageUrl', () => {
  test('garde une adresse en HTTPS, sans espaces autour', () => {
    expect(readEmbedImageUrl(' https://exemple.fr/lot.png ')).toBe('https://exemple.fr/lot.png');
  });

  test('refuse le HTTP, une adresse illisible ou trop longue', () => {
    expect(readEmbedImageUrl('http://exemple.fr/lot.png')).toBeNull();
    expect(readEmbedImageUrl('lot.png')).toBeNull();
    expect(readEmbedImageUrl(`https://exemple.fr/${'a'.repeat(EMBED_IMAGE_URL_MAX)}`)).toBeNull();
    expect(readEmbedImageUrl(42)).toBeNull();
  });
});
