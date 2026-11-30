/**
 * Réglages du module Anniversaires envoyés par le dashboard : salon, rôle et
 * message d'annonce. Le module ne prend aucune date de membre par cette voie.
 */
import { describe, expect, test } from 'bun:test';
import { BIRTHDAY_MESSAGE_MAX, parseBirthdaySettingsPatch } from '@kotbo/shared';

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
});
