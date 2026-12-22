import { describe, expect, test } from 'bun:test';
import { parseArchipelagoSettingsPatch } from '@kotbo/shared';

const CHANNEL = '222222222222222222';

describe('parseArchipelagoSettingsPatch', () => {
  test('accepte un réglage complet et ne garde que les champs connus', () => {
    expect(parseArchipelagoSettingsPatch({ seaSize: 'LARGE', announceChannelId: CHANNEL, guildId: 'x' })).toEqual({
      seaSize: 'LARGE', announceChannelId: CHANNEL,
    });
  });

  test('un seul champ suffit, et null retire le salon', () => {
    expect(parseArchipelagoSettingsPatch({ announceChannelId: null })).toEqual({ announceChannelId: null });
  });

  test('refuse un corps vide ou une valeur hors limites', () => {
    const refused: unknown[] = [
      null, [], {}, { guildId: 'x' },
      { seaSize: 'HUGE' }, { seaSize: 'constructor' },
      { announceChannelId: 'général' }, { announceChannelId: '' },
      { seaSize: 'SMALL', announceChannelId: 3 },
    ];
    for (const body of refused) expect(parseArchipelagoSettingsPatch(body)).toBeNull();
  });
});
