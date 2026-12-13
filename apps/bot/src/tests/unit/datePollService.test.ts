import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';

const slotA = new Date(Date.now() + 86_400_000);
const slotB = new Date(Date.now() + 2 * 86_400_000);
let poll: { id: string; guildId: string; creatorId: string; kind: string; title: string; description: null; durationMin: number; slots: Date[]; status: string; votes: { userId: string; yes: Date[]; maybe: Date[] }[] };

const mockDb = {
  datePoll: {
    findFirst: mock(async () => poll),
    updateMany: mock(async () => {
      if (poll.status !== 'OPEN') return { count: 0 };
      poll.status = 'CLOSED';
      return { count: 1 };
    }),
    update: mock(async ({ data }: { data: { status: string } }) => { poll.status = data.status; }),
  },
};
const createMeeting = mock(async (..._args: unknown[]) => ({}));
const createCall = mock(async (..._args: unknown[]) => ({}));
for (const ext of ['js', 'ts']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
  mock.module(path.resolve(import.meta.dir, `../../services/notifications/notifyService.${ext}`), () => ({ notifyMany: async () => {} }));
  mock.module(path.resolve(import.meta.dir, `../../services/staff/staffLeadershipService.${ext}`), () => ({ createMeeting, createCall }));
}
const { closePoll, createPoll, slotScore } = await import('../../services/staff/datePollService.js');
const client = {} as Client;

beforeEach(() => {
  poll = { id: 'p1', guildId: 'g1', creatorId: 'boss', kind: 'CALL', title: 'Point', description: null, durationMin: 60, slots: [slotA, slotB], status: 'OPEN',
    votes: [{ userId: 'a', yes: [slotA], maybe: [slotB] }, { userId: 'b', yes: [], maybe: [slotA] }] };
  createMeeting.mockClear();
  createCall.mockClear();
});

describe('slotScore', () => {
  test('dispo vaut deux, si besoin un', () => {
    expect(slotScore(poll.votes, slotA)).toBe(3);
    expect(slotScore(poll.votes, slotB)).toBe(1);
  });
});

describe('createPoll', () => {
  test('refuse un seul créneau ou un créneau passé', async () => {
    await expect(createPoll('g1', 'boss', { title: 'x', kind: 'CALL', slots: [slotA.toISOString()] })).rejects.toThrow();
    await expect(createPoll('g1', 'boss', { title: 'x', kind: 'CALL', slots: ['2020-01-01T10:00:00Z', slotA.toISOString()] })).rejects.toThrow();
  });
});

describe('closePoll', () => {
  test('crée l\'appel avec les votants disponibles, une seule fois', async () => {
    await closePoll(client, 'g1', 'p1', 'boss', slotA.toISOString(), false);
    await expect(closePoll(client, 'g1', 'p1', 'boss', slotA.toISOString(), false)).rejects.toThrow();
    expect(createCall).toHaveBeenCalledTimes(1);
    expect(createCall.mock.calls[0][9 + 1]).toEqual(['a', 'b']);
  });

  test('un autre que le créateur ne clôt pas ; un créneau inconnu est refusé', async () => {
    await expect(closePoll(client, 'g1', 'p1', 'intrus', slotA.toISOString(), false)).rejects.toThrow();
    await expect(closePoll(client, 'g1', 'p1', 'boss', new Date().toISOString(), false)).rejects.toThrow();
    expect(poll.status).toBe('OPEN');
  });

  test('création en échec : le sondage se rouvre', async () => {
    poll.kind = 'MEETING';
    createMeeting.mockImplementationOnce(async () => { throw new Error('boom'); });
    await expect(closePoll(client, 'g1', 'p1', 'boss', slotA.toISOString(), false)).rejects.toThrow('boom');
    expect(poll.status).toBe('OPEN');
  });
});
