import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';

const now = new Date('2026-12-11T12:00:00Z');
let rappel: { id: string; guildId: string; userId: string; channelId: string | null; message: string; targetTime: Date; fired: boolean };

let appelPris = false;
const appel = { id: 'c1', guildId: 'g1', title: 'Point hebdo', discordChannelId: null, creator: { userId: 'u1' }, invitees: [{ staffMember: { userId: 'u2' } }] };
const notifyMany = mock(async (_ids: string[], _input: unknown) => {});
const mockDb = {
  guild: { findUnique: mock(async () => null) },
  staffCall: {
    findMany: mock(async () => (appelPris ? [] : [appel])),
    updateMany: mock(async () => {
      const count = appelPris ? 0 : 1;
      appelPris = true;
      return { count };
    }),
  },
  staffReminder: {
    findMany: mock(async () => (rappel.fired ? [] : [{ ...rappel, task: null, call: null, meeting: null }])),
    updateMany: mock(async ({ where, data }: { where: { fired?: boolean }; data: { fired: boolean } }) => {
      if (where.fired !== undefined && where.fired !== rappel.fired) return { count: 0 };
      rappel.fired = data.fired;
      return { count: 1 };
    }),
  },
};
let mp: { dm: string; notification: unknown } = { dm: 'sent', notification: null };
const notify = mock(async (_input: unknown) => mp);

for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
  mock.module(path.resolve(import.meta.dir, `../../services/notifications/notifyService.${ext}`), () => ({ notify, notifyMany }));
}

const { processDueReminders, notifyStartingCalls } = await import('../../services/staff/reminderService.js');

type Envoi = { allowedMentions: unknown };
const serveur = (send: (payload: Envoi) => Promise<unknown>) => ({
  guilds: { cache: new Map([['g1', { channels: { fetch: async () => ({ isSendable: () => true, send }) } }]]) },
}) as unknown as Client;
const refuse = async () => { throw new Error('permission'); };

beforeEach(() => {
  rappel = { id: 'r1', guildId: 'g1', userId: 'u1', channelId: 'c1', message: 'Sortir le gâteau', targetTime: now, fired: false };
  mp = { dm: 'sent', notification: null };
  notify.mockClear();
});

describe('processDueReminders', () => {
  test('publie une seule fois dans le salon et y mentionne la personne', async () => {
    const envois: Envoi[] = [];
    const client = serveur(async (payload) => { envois.push(payload); });
    await processDueReminders(client, now);
    await processDueReminders(client, now);
    expect(envois.map((envoi) => envoi.allowedMentions)).toEqual([{ parse: [], users: ['u1'] }]);
    expect(notify).not.toHaveBeenCalled();
  });

  test('salon fermé au bot : part en message privé', async () => {
    await processDueReminders(serveur(refuse), now);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(rappel.fired).toBe(true);
  });

  test('message privé refusé aussi : réessayé, puis abandonné après dix minutes', async () => {
    mp = { dm: 'failed', notification: null };
    await processDueReminders(serveur(refuse), now);
    expect(rappel.fired).toBe(false);
    await processDueReminders(serveur(refuse), new Date(now.getTime() + 10 * 60_000));
    expect(rappel.fired).toBe(true);
  });

  test('message privé refusé mais notification du dashboard écrite : pas de doublon', async () => {
    mp = { dm: 'failed', notification: { id: 'n1' } };
    await processDueReminders(serveur(refuse), now);
    expect(rappel.fired).toBe(true);
  });
});

describe('notifyStartingCalls', () => {
  test('prévient le créateur et les invités une seule fois', async () => {
    const client = serveur(async () => {});
    await notifyStartingCalls(client, now);
    await notifyStartingCalls(client, now);
    expect(notifyMany.mock.calls.map(([ids]) => ids)).toEqual([['u1', 'u2']]);
  });
});
