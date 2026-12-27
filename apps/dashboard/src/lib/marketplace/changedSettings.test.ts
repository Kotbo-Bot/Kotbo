import { describe, expect, test } from 'bun:test';
import { DEFAULT_MARKET_SETTINGS } from '@kotbo/shared';
import { changedSettings } from './changedSettings';

describe('réglages du marché à enregistrer', () => {
  test('seuls les champs modifiés partent, listes comprises', () => {
    const saved = { ...DEFAULT_MARKET_SETTINGS, marketBlockedItemIds: ['a'] };
    expect(changedSettings({ ...saved, marketBlockedItemIds: ['a', 'b'], marketDmEnabled: false }, saved))
      .toEqual({ marketBlockedItemIds: ['a', 'b'], marketDmEnabled: false });
  });

  test('vider le salon des annonces est bien envoyé', () => {
    const saved = { ...DEFAULT_MARKET_SETTINGS, marketAnnounceChannelId: '123456789012345678' };
    expect(changedSettings({ ...saved, marketAnnounceChannelId: null }, saved)).toEqual({ marketAnnounceChannelId: null });
  });

  test('un formulaire inchangé ne renvoie rien', () => {
    expect(changedSettings({ ...DEFAULT_MARKET_SETTINGS, marketBlockedItemIds: [] }, DEFAULT_MARKET_SETTINGS)).toEqual({});
  });
});
