/** Date de fin d'un message collant : retiré une fois, puis muet même avant le passage du balayage. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { ChannelType, type Client } from 'discord.js';

const now = new Date('2026-12-22T12:00:00Z');
let sticky: Record<string, unknown>;

const updateMany = mock(async ({ data }: { data: Record<string, unknown> }) => {
  if (!sticky.enabled) return { count: 0 };
  Object.assign(sticky, data);
  return { count: 1 };
});
const mockDb = {
  guild: { findUnique: mock(async () => null) },
  stickyMessage: {
    findMany: mock(async () => (sticky.enabled ? [{ ...sticky }] : [])),
    updateMany,
    update: mock(async ({ data }: { data: Record<string, unknown> }) => Object.assign(sticky, data)),
  },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { expireStickies, isStickyExpired, parseStickyExpiry } = await import('../../services/features/stickyMessageService.js');

const supprime = mock(async () => undefined);
const client = {
  guilds: { cache: new Map([['g1', {}]]) },
  channels: { cache: new Map([['c1', { type: ChannelType.GuildText, messages: { fetch: async () => ({ id: 'm1', delete: supprime }) } }]]) },
} as unknown as Client;

beforeEach(() => {
  sticky = { id: 's1', guildId: 'g1', channelId: 'c1', enabled: true, lastMessageId: 'm1', expiresAt: new Date(now.getTime() - 1000) };
  supprime.mockClear();
});

describe('expireStickies', () => {
  test('retire le message affiché et désactive la configuration, une seule fois', async () => {
    await expireStickies(client, now);
    await expireStickies(client, now);
    expect(supprime).toHaveBeenCalledTimes(1);
    expect(sticky).toMatchObject({ enabled: false, lastMessageId: null });
  });
});

describe('isStickyExpired', () => {
  test('accepte la date en chaîne que rend le cache Redis', () => {
    expect(isStickyExpired({ expiresAt: '2026-12-22T11:59:00.000Z' as unknown as Date }, now)).toBe(true);
    expect(isStickyExpired({ expiresAt: new Date('2026-12-22T12:01:00Z') }, now)).toBe(false);
    expect(isStickyExpired({ expiresAt: null }, now)).toBe(false);
  });
});

describe('parseStickyExpiry', () => {
  test('vide : pas de fin ; passée : refusée tant que le message est actif', () => {
    expect(parseStickyExpiry(null, true, now)).toEqual({ ok: true, expiresAt: null });
    expect(parseStickyExpiry('2026-12-24T12:00:00Z', true, now)).toEqual({ ok: true, expiresAt: new Date('2026-12-24T12:00:00Z') });
    expect(parseStickyExpiry('2026-12-20T12:00:00Z', true, now).ok).toBe(false);
    expect(parseStickyExpiry('2026-12-20T12:00:00Z', false, now).ok).toBe(true);
    expect(parseStickyExpiry('demain', false, now).ok).toBe(false);
  });
});
