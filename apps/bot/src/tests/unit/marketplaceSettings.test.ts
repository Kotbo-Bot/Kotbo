import { describe, expect, test } from 'bun:test';
import { DEFAULT_MARKET_SETTINGS, marketSettings, parseMarketSettingsPatch } from '@kotbo/shared';

describe('réglages effectifs du marché', () => {
  test('sans configuration, les valeurs d’origine', () => {
    expect(marketSettings(null)).toEqual({ ...DEFAULT_MARKET_SETTINGS });
  });

  test('une valeur hors bornes en base est ramenée dans les bornes', () => {
    const settings = marketSettings({ marketMaxDurationHours: 9_999, marketBidStepPercent: -3, marketDmEnabled: false });
    expect(settings.marketMaxDurationHours).toBe(168);
    expect(settings.marketBidStepPercent).toBe(0);
    expect(settings.marketDmEnabled).toBe(false);
  });
});

describe('réglages envoyés par le dashboard', () => {
  test('ne garde que les champs connus', () => {
    expect(parseMarketSettingsPatch({ marketMaxListings: 3, balance: 1 })).toEqual({ marketMaxListings: 3 });
  });

  test('refuse un corps vide, une valeur hors bornes ou du mauvais type', () => {
    expect(parseMarketSettingsPatch(null)).toBeNull();
    expect(parseMarketSettingsPatch({ balance: 1 })).toBeNull();
    expect(parseMarketSettingsPatch({ marketplaceTaxPercent: 51 })).toBeNull();
    expect(parseMarketSettingsPatch({ marketAntiSnipeMin: 1.5 })).toBeNull();
    expect(parseMarketSettingsPatch({ marketMinUnitPrice: null })).toBeNull();
    expect(parseMarketSettingsPatch({ marketDmEnabled: 'oui' })).toBeNull();
    expect(parseMarketSettingsPatch({ marketAnnounceChannelId: 'general' })).toBeNull();
    expect(parseMarketSettingsPatch({ marketBlockedItemIds: [1] })).toBeNull();
  });

  test('retire le salon et dédoublonne les objets interdits', () => {
    expect(parseMarketSettingsPatch({ marketAnnounceChannelId: null, marketBlockedItemIds: ['a', 'a', 'b'] }))
      .toEqual({ marketAnnounceChannelId: null, marketBlockedItemIds: ['a', 'b'] });
  });
});
