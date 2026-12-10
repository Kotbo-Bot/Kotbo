import { describe, expect, test } from 'bun:test';
import {
  SNIPE_RETENTION_MS,
  forgetSnipes,
  getAuthorDeletedSnipes,
  getChannelSnipes,
  recordSnipe,
  sweepSnipes,
  type SnipeEntry,
} from '../../services/moderation/messageSnipeCache.js';

function entry(overrides: Partial<SnipeEntry>): SnipeEntry {
  return {
    kind: 'deleted',
    guildId: 'g1',
    channelId: 'c1',
    messageId: 'm1',
    authorId: 'u1',
    authorTag: 'user',
    content: 'hello',
    attachmentCount: 0,
    at: 0,
    ...overrides,
  };
}

describe('cache des messages supprimés', () => {
  test('une entrée expire après 30 minutes', () => {
    const t0 = 1_000_000;
    recordSnipe(entry({ channelId: 'exp', at: t0 }), t0);
    expect(getChannelSnipes('exp', 'deleted', t0 + SNIPE_RETENTION_MS - 1)).toHaveLength(1);
    expect(getChannelSnipes('exp', 'deleted', t0 + SNIPE_RETENTION_MS)).toHaveLength(0);
    sweepSnipes(t0 + SNIPE_RETENTION_MS);
    expect(getChannelSnipes('exp', 'deleted', t0)).toHaveLength(0);
  });

  test('filtre par type, garde la plus récente en tête et oublie un membre', () => {
    const now = 5_000_000;
    recordSnipe(entry({ channelId: 'mix', messageId: 'a', at: now - 10 }), now);
    recordSnipe(entry({ channelId: 'mix', messageId: 'b', kind: 'edited', at: now - 5 }), now);
    recordSnipe(entry({ channelId: 'mix', messageId: 'c', authorId: 'u2', at: now }), now);

    expect(getChannelSnipes('mix', 'deleted', now).map((e) => e.messageId)).toEqual(['c', 'a']);
    expect(getChannelSnipes('mix', 'edited', now).map((e) => e.messageId)).toEqual(['b']);
    expect(getAuthorDeletedSnipes('g1', 'u1', 5, now).map((e) => e.messageId)).toEqual(['a']);

    forgetSnipes('g1', 'u1');
    expect(getChannelSnipes('mix', 'deleted', now).map((e) => e.messageId)).toEqual(['c']);
    forgetSnipes('g1');
    expect(getChannelSnipes('mix', 'deleted', now)).toHaveLength(0);
  });
});
