import { describe, expect, test } from 'bun:test';
import { ChannelType } from 'discord.js';
import { asChannelType, asTag, asTenure, channelIdsOfType, intersect, memberIdsMatching } from '../../services/analytics/scopeFilters';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const member = (id: string, daysAgo: number | null, tag: string | null, identityEnabled = true) => ({
  id,
  joinedTimestamp: daysAgo === null ? null : NOW - daysAgo * 86_400_000,
  user: { primaryGuild: tag ? { tag, identityEnabled } : null },
});
const members = [member('a', 2, 'KTB'), member('b', 20, null), member('c', 90, 'DEV'), member('d', 400, 'KTB', false), member('e', null, 'KTB')];

describe('valeurs reçues', () => {
  test('une valeur inconnue est ignorée', () => {
    expect(asChannelType('voice')).toBe('voice');
    expect(asChannelType('toString')).toBeNull();
    expect(asTenure('6m')).toBe('6m');
    expect(asTenure('hier')).toBeNull();
    expect(asTag(' KTB ')).toBe('KTB');
    expect(asTag('x'.repeat(40))).toBeNull();
  });
});

describe('channelIdsOfType', () => {
  test('retient le type demandé et les fils de ses salons', () => {
    const channels = [
      { id: 't', type: ChannelType.GuildText },
      { id: 'v', type: ChannelType.GuildVoice },
      { id: 'f', type: ChannelType.GuildForum },
      { id: 't-fil', type: ChannelType.PublicThread, parentId: 't' },
      { id: 'f-post', type: ChannelType.PublicThread, parentId: 'f' },
    ];
    expect(channelIdsOfType(channels, 'text')).toEqual(['t', 't-fil']);
    expect(channelIdsOfType(channels, 'forum')).toEqual(['f', 'f-post']);
    expect(channelIdsOfType(channels, 'voice')).toEqual(['v']);
  });
});

describe('memberIdsMatching', () => {
  const match = (tag: string | null, tenure: Parameters<typeof memberIdsMatching>[1]['tenure']) => memberIdsMatching(members, { tag, tenure }, NOW);

  test('filtre par tag porté, un tag masqué ne compte pas', () => {
    expect(match('KTB', null)).toEqual(['a', 'e']);
    expect(match('none', null)).toEqual(['b', 'd']);
  });

  test('filtre par ancienneté, une arrivée inconnue est écartée', () => {
    expect(match(null, '7d')).toEqual(['a']);
    expect(match(null, '30d')).toEqual(['a', 'b']);
    expect(match(null, '6m')).toEqual(['c']);
    expect(match(null, 'older')).toEqual(['d']);
    expect(match('KTB', '30d')).toEqual(['a']);
  });
});

describe('intersect', () => {
  test('null ne restreint rien', () => {
    expect(intersect(null, null)).toBeNull();
    expect(intersect(['a', 'b'], null)).toEqual(['a', 'b']);
    expect(intersect(['a', 'b'], ['b', 'c'])).toEqual(['b']);
    expect(intersect(['a'], [])).toEqual([]);
  });
});
