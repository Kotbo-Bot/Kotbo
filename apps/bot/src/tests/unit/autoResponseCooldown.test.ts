import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Message } from 'discord.js';

const regle = (patch: Record<string, unknown>) => ({
  id: 'r1', trigger: 'bonjour', matchType: 'CONTAINS', response: 'Salut !', responseDestination: 'CHANNEL', cooldownSeconds: 0, cooldownScope: 'CHANNEL', ...patch,
});
let regles: unknown[] = [];
const updateMany = mock(async () => ({ count: 1 }));
const mockDb = { autoResponse: { findMany: async () => regles, updateMany } };
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { claimAutoResponseCooldown, handleAutoResponse, invalidateAutoResponseCache } = await import('../../services/features/autoResponseService.js');

describe('claimAutoResponseCooldown', () => {
  const ici = { channelId: 'c1', userId: 'u1' };

  test('sans délai, toujours libre', () => {
    const item = { id: 'a', cooldownSeconds: 0, cooldownScope: 'CHANNEL' };
    expect(claimAutoResponseCooldown(item, ici, 0)).toBe(true);
    expect(claimAutoResponseCooldown(item, ici, 0)).toBe(true);
  });

  test('par salon : bloque tout le salon jusqu\'à la fin du délai, pas les autres', () => {
    const item = { id: 'b', cooldownSeconds: 60, cooldownScope: 'CHANNEL' };
    expect(claimAutoResponseCooldown(item, ici, 1000)).toBe(true);
    expect(claimAutoResponseCooldown(item, { channelId: 'c1', userId: 'u2' }, 60_999)).toBe(false);
    expect(claimAutoResponseCooldown(item, { channelId: 'c2', userId: 'u1' }, 2000)).toBe(true);
    expect(claimAutoResponseCooldown(item, ici, 61_000)).toBe(true);
  });

  test('par membre : suit le membre dans tous les salons', () => {
    const item = { id: 'c', cooldownSeconds: 60, cooldownScope: 'MEMBER' };
    expect(claimAutoResponseCooldown(item, ici, 1000)).toBe(true);
    expect(claimAutoResponseCooldown(item, { channelId: 'c2', userId: 'u1' }, 2000)).toBe(false);
    expect(claimAutoResponseCooldown(item, { channelId: 'c1', userId: 'u2' }, 2000)).toBe(true);
  });
});

describe('handleAutoResponse avec délai', () => {
  test('la règle en pause ne répond ni ne compte, la suivante garde sa chance', async () => {
    regles = [regle({ id: 'pause', cooldownSeconds: 60 }), regle({ id: 'suite', trigger: 'bon', response: 'Suite' })];
    invalidateAutoResponseCache('g1');
    const envois: unknown[] = [];
    const message = {
      guildId: 'g1', channelId: 'salon', content: 'bonjour', author: { id: 'u1', bot: false, username: 'u' },
      member: { id: 'u1', displayName: 'u', user: { username: 'u' } },
      channel: { isTextBased: () => true, isSendable: () => true },
      reply: async (payload: unknown) => { envois.push(payload); },
    } as unknown as Message;

    await handleAutoResponse(message);
    await handleAutoResponse(message);

    expect(envois).toEqual(['Salut !', 'Suite']);
    expect(updateMany.mock.calls.map(([args]: unknown[]) => (args as { where: { id: string } }).where.id)).toEqual(['pause', 'suite']);
  });
});
