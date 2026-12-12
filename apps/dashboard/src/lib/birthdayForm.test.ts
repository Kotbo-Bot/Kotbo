import { describe, test, expect } from 'bun:test';
import { BIRTHDAY_MESSAGE_MAX, DEFAULT_BIRTHDAY_SETTINGS } from '@kotbo/shared';
import { DEFAULT_EMBED_COLOR, imageValid, messagesValid, tabDirty, toForm, toSettings } from './birthdayForm';

describe('formulaire des anniversaires', () => {
  test('les réglages par défaut font l\'aller-retour, couleur proposée comprise', () => {
    const form = toForm(DEFAULT_BIRTHDAY_SETTINGS);
    expect(form.embedColor).toBe(DEFAULT_EMBED_COLOR);
    expect(form.channelId).toBe('');
    expect(toSettings(form)).toEqual({ ...DEFAULT_BIRTHDAY_SETTINGS, embedColor: DEFAULT_EMBED_COLOR });
  });

  test('les textes vides redeviennent null, les messages de rechange vides disparaissent', () => {
    const form = { ...toForm(DEFAULT_BIRTHDAY_SETTINGS), message: '   ', extraMessages: ['Bravo', '  '] };
    const settings = toSettings(form);
    expect(settings.message).toBeNull();
    expect(settings.extraMessages).toEqual(['Bravo']);
  });

  test('un cadeau illisible ou négatif vaut zéro', () => {
    const form = { ...toForm(DEFAULT_BIRTHDAY_SETTINGS), giftCoins: -5, giftXp: Number.NaN };
    expect(toSettings(form)).toMatchObject({ giftCoins: 0, giftXp: 0 });
  });

  test('un message trop long ou une image hors https bloquent l\'envoi', () => {
    const form = toForm(DEFAULT_BIRTHDAY_SETTINGS);
    expect(messagesValid({ ...form, groupMessage: 'x'.repeat(BIRTHDAY_MESSAGE_MAX + 1) })).toBe(false);
    expect(imageValid({ ...form, imageUrl: 'http://exemple.fr/a.png' })).toBe(false);
    expect(imageValid({ ...form, imageUrl: 'https://exemple.fr/a.png' })).toBe(true);
  });

  test('seul l\'onglet dont un champ a changé est signalé', () => {
    const saved = toForm(DEFAULT_BIRTHDAY_SETTINGS);
    const form = { ...saved, calendarChannelId: '222222222222222222' };
    expect(tabDirty('members', form, saved)).toBe(true);
    expect(tabDirty('announcement', form, saved)).toBe(false);
  });
});
