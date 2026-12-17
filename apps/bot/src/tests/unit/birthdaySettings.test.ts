/**
 * Réglages du module Anniversaires envoyés par le dashboard : salon, rôle et
 * message d'annonce. Le module ne prend aucune date de membre par cette voie.
 */
import { describe, expect, test } from 'bun:test';
import {
  BIRTHDAY_EXTRA_MESSAGES_MAX,
  BIRTHDAY_GIFT_MAX,
  BIRTHDAY_MESSAGE_MAX,
  parseBirthdaySettingsPatch,
} from '@kotbo/shared';

const GUILD = '111111111111111111';
const CHANNEL = '222222222222222222';
const ROLE = '333333333333333333';

describe('parseBirthdaySettingsPatch', () => {
  test('accepte un salon, un rôle et un message', () => {
    expect(parseBirthdaySettingsPatch({ channelId: CHANNEL, roleId: ROLE, message: 'Bon anniversaire {user} !' }, GUILD)).toEqual({
      patch: { channelId: CHANNEL, roleId: ROLE, message: 'Bon anniversaire {user} !' },
    });
  });

  test('ne garde que les champs envoyés', () => {
    expect(parseBirthdaySettingsPatch({ roleId: ROLE }, GUILD)).toEqual({ patch: { roleId: ROLE } });
  });

  test('null retire le salon, le rôle ou le message', () => {
    expect(parseBirthdaySettingsPatch({ channelId: null, roleId: null, message: null }, GUILD)).toEqual({
      patch: { channelId: null, roleId: null, message: null },
    });
  });

  test('un message vide revient au message par défaut', () => {
    expect(parseBirthdaySettingsPatch({ message: '   ' }, GUILD)).toEqual({ patch: { message: null } });
  });

  test('refuse un salon ou un rôle qui n\'est pas un identifiant', () => {
    expect(parseBirthdaySettingsPatch({ channelId: 'general' }, GUILD)).toEqual({ error: 'BAD_CHANNEL' });
    expect(parseBirthdaySettingsPatch({ roleId: 42 }, GUILD)).toEqual({ error: 'BAD_ROLE' });
  });

  test('refuse @everyone, qui porte l\'identifiant du serveur', () => {
    expect(parseBirthdaySettingsPatch({ roleId: GUILD }, GUILD)).toEqual({ error: 'BAD_ROLE' });
  });

  test('refuse un message trop long', () => {
    expect(parseBirthdaySettingsPatch({ message: 'a'.repeat(BIRTHDAY_MESSAGE_MAX + 1) }, GUILD)).toEqual({ error: 'MESSAGE_TOO_LONG' });
  });

  test('refuse un corps vide ou invalide', () => {
    expect(parseBirthdaySettingsPatch({}, GUILD)).toEqual({ error: 'EMPTY' });
    expect(parseBirthdaySettingsPatch(null, GUILD)).toEqual({ error: 'EMPTY' });
  });

  test('ignore toute date de membre glissée dans le corps', () => {
    expect(parseBirthdaySettingsPatch({ userId: '444444444444444444', day: 1, month: 1 }, GUILD)).toEqual({ error: 'EMPTY' });
  });

  test('accepte l\'heure d\'annonce, de 0 à 23 heures', () => {
    expect(parseBirthdaySettingsPatch({ announceHour: 9 }, GUILD)).toEqual({ patch: { announceHour: 9 } });
    expect(parseBirthdaySettingsPatch({ announceHour: 24 }, GUILD)).toEqual({ error: 'BAD_HOUR' });
    expect(parseBirthdaySettingsPatch({ announceHour: 8.5 }, GUILD)).toEqual({ error: 'BAD_HOUR' });
  });

  test('garde les messages de rechange non vides, sans doublon', () => {
    expect(parseBirthdaySettingsPatch({ extraMessages: [' Bravo {user} ', '', 'Bravo {user}', 'Fête {nom}'] }, GUILD)).toEqual({
      patch: { extraMessages: ['Bravo {user}', 'Fête {nom}'] },
    });
  });

  test('refuse trop de messages de rechange, ou un message trop long', () => {
    const many = Array.from({ length: BIRTHDAY_EXTRA_MESSAGES_MAX + 1 }, (_, i) => `Message ${i}`);
    expect(parseBirthdaySettingsPatch({ extraMessages: many }, GUILD)).toEqual({ error: 'TOO_MANY_MESSAGES' });
    expect(parseBirthdaySettingsPatch({ extraMessages: ['a'.repeat(BIRTHDAY_MESSAGE_MAX + 1)] }, GUILD)).toEqual({ error: 'MESSAGE_TOO_LONG' });
    expect(parseBirthdaySettingsPatch({ extraMessages: 'Bravo' }, GUILD)).toEqual({ error: 'BAD_MESSAGE' });
  });

  test('le message groupé suit les règles du message principal', () => {
    expect(parseBirthdaySettingsPatch({ groupMessage: ' Bravo {users} ' }, GUILD)).toEqual({ patch: { groupMessage: 'Bravo {users}' } });
    expect(parseBirthdaySettingsPatch({ groupMessage: '' }, GUILD)).toEqual({ patch: { groupMessage: null } });
  });

  test('accepte une couleur hexadécimale et une image en https', () => {
    expect(parseBirthdaySettingsPatch({ embedEnabled: true, embedColor: '#f47fff', imageUrl: 'https://exemple.fr/gateau.gif' }, GUILD)).toEqual({
      patch: { embedEnabled: true, embedColor: '#F47FFF', imageUrl: 'https://exemple.fr/gateau.gif' },
    });
    expect(parseBirthdaySettingsPatch({ embedColor: null, imageUrl: '' }, GUILD)).toEqual({ patch: { embedColor: null, imageUrl: null } });
  });

  test('refuse une couleur ou une image invalide', () => {
    expect(parseBirthdaySettingsPatch({ embedColor: 'rose' }, GUILD)).toEqual({ error: 'BAD_COLOR' });
    expect(parseBirthdaySettingsPatch({ imageUrl: 'http://exemple.fr/a.png' }, GUILD)).toEqual({ error: 'BAD_IMAGE' });
    expect(parseBirthdaySettingsPatch({ imageUrl: 'javascript:alert(1)' }, GUILD)).toEqual({ error: 'BAD_IMAGE' });
  });

  test('les interrupteurs ne prennent que des booléens', () => {
    expect(parseBirthdaySettingsPatch({ wishButton: false }, GUILD)).toEqual({ patch: { wishButton: false } });
    expect(parseBirthdaySettingsPatch({ wishButton: 'non' }, GUILD)).toEqual({ error: 'BAD_TOGGLE' });
  });

  test('accepte les salons du rappel et du calendrier', () => {
    expect(parseBirthdaySettingsPatch({ reminderChannelId: CHANNEL, calendarChannelId: null }, GUILD)).toEqual({
      patch: { reminderChannelId: CHANNEL, calendarChannelId: null },
    });
    expect(parseBirthdaySettingsPatch({ calendarChannelId: 'x' }, GUILD)).toEqual({ error: 'BAD_CHANNEL' });
  });

  test('borne le cadeau en pièces et en XP', () => {
    expect(parseBirthdaySettingsPatch({ giftCoins: 500, giftXp: 0 }, GUILD)).toEqual({ patch: { giftCoins: 500, giftXp: 0 } });
    expect(parseBirthdaySettingsPatch({ giftCoins: -1 }, GUILD)).toEqual({ error: 'BAD_GIFT' });
    expect(parseBirthdaySettingsPatch({ giftXp: BIRTHDAY_GIFT_MAX + 1 }, GUILD)).toEqual({ error: 'BAD_GIFT' });
  });

  test('le boost d\'XP offert vaut 0 (aucun) ou un multiplicateur de boost, arrondi au centième', () => {
    expect(parseBirthdaySettingsPatch({ giftXpBoost: 2 }, GUILD)).toEqual({ patch: { giftXpBoost: 2 } });
    expect(parseBirthdaySettingsPatch({ giftXpBoost: 1.504 }, GUILD)).toEqual({ patch: { giftXpBoost: 1.5 } });
    expect(parseBirthdaySettingsPatch({ giftXpBoost: 0 }, GUILD)).toEqual({ patch: { giftXpBoost: 0 } });
    expect(parseBirthdaySettingsPatch({ giftXpBoost: 1 }, GUILD)).toEqual({ error: 'BAD_GIFT' });
    expect(parseBirthdaySettingsPatch({ giftXpBoost: 9 }, GUILD)).toEqual({ error: 'BAD_GIFT' });
    expect(parseBirthdaySettingsPatch({ giftXpBoost: '2' }, GUILD)).toEqual({ error: 'BAD_GIFT' });
  });
});

describe('parseBirthdaySettingsPatch, cadeaux', () => {
  test('retient rôle, objet et dons entre membres', () => {
    expect(parseBirthdaySettingsPatch({ giftRoleId: ROLE, giftItemId: 'clx_gateau-1', memberGifts: true }, GUILD)).toEqual({
      patch: { giftRoleId: ROLE, giftItemId: 'clx_gateau-1', memberGifts: true },
    });
  });

  test('refuse @everyone, un objet mal formé, un interrupteur mal typé', () => {
    expect(parseBirthdaySettingsPatch({ giftRoleId: GUILD }, GUILD)).toEqual({ error: 'BAD_ROLE' });
    expect(parseBirthdaySettingsPatch({ giftItemId: 'a b' }, GUILD)).toEqual({ error: 'BAD_ITEM' });
    expect(parseBirthdaySettingsPatch({ memberGifts: 'oui' }, GUILD)).toEqual({ error: 'BAD_TOGGLE' });
  });

  test('message privé : un interrupteur et un texte aux règles du message principal', () => {
    expect(parseBirthdaySettingsPatch({ dmEnabled: true, dmMessage: '  Bravo {user} !  ' }, GUILD)).toEqual({
      patch: { dmEnabled: true, dmMessage: 'Bravo {user} !' },
    });
    expect(parseBirthdaySettingsPatch({ dmMessage: '' }, GUILD)).toEqual({ patch: { dmMessage: null } });
    expect(parseBirthdaySettingsPatch({ dmMessage: 'x'.repeat(BIRTHDAY_MESSAGE_MAX + 1) }, GUILD)).toEqual({ error: 'MESSAGE_TOO_LONG' });
    expect(parseBirthdaySettingsPatch({ dmEnabled: 'oui' }, GUILD)).toEqual({ error: 'BAD_TOGGLE' });
  });
});
