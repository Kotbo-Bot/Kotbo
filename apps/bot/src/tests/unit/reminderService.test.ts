import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';

const now = new Date('2026-12-11T12:00:00Z');
let rappel: { id: string; guildId: string; userId: string; channelId: string | null; message: string; targetTime: Date; fired: boolean; repeat: string | null; repeatFrom: Date | null };
let tache: { title: string; description: string } | null = null;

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
    findMany: mock(async ({ where }: { where: { targetTime: { lte: Date } } }) =>
      (rappel.fired || rappel.targetTime > where.targetTime.lte ? [] : [{ ...rappel, task: tache, call: null, meeting: null }])),
    updateMany: mock(async ({ where, data }: { where: { fired?: boolean; targetTime?: Date }; data: Partial<typeof rappel> }) => {
      if (where.fired !== undefined && where.fired !== rappel.fired) return { count: 0 };
      if (where.targetTime && where.targetTime.getTime() !== rappel.targetTime.getTime()) return { count: 0 };
      Object.assign(rappel, data);
      return { count: 1 };
    }),
    findUnique: mock(async ({ where }: { where: { id: string } }) => (where.id === rappel.id ? { ...rappel } : null)),
    upsert: mock(async (_args: { where: { id: string }; create: Record<string, unknown>; update: Record<string, unknown> }) => ({})),
  },
};
let mp: { dm: string; notification: unknown } = { dm: 'sent', notification: null };
const notify = mock(async (_input: unknown) => mp);

for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
  mock.module(path.resolve(import.meta.dir, `../../services/notifications/notifyService.${ext}`), () => ({ notify, notifyMany }));
}

const { processDueReminders, notifyStartingCalls, snoozeReminder } = await import('../../services/staff/reminderService.js');

type Envoi = { allowedMentions: unknown };
const serveur = (send: (payload: Envoi) => Promise<unknown>) => ({
  guilds: { cache: new Map([['g1', { channels: { fetch: async () => ({ isSendable: () => true, send }) } }]]) },
}) as unknown as Client;
const refuse = async () => { throw new Error('permission'); };

beforeEach(() => {
  rappel = { id: 'r1', guildId: 'g1', userId: 'u1', channelId: 'c1', message: 'Sortir le gâteau', targetTime: now, fired: false, repeat: null, repeatFrom: null };
  tache = null;
  mp = { dm: 'sent', notification: null };
  notify.mockClear();
  mockDb.staffReminder.upsert.mockClear();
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

  test('une longue description de tâche est coupée, le rappel part quand même', async () => {
    tache = { title: 'Affiche', description: 'x'.repeat(3000) };
    const send = mock(async () => {});
    await processDueReminders(serveur(send), now);
    expect(send).toHaveBeenCalledTimes(1);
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

describe('rappel répété', () => {
  const lendemain = new Date(now.getTime() + 24 * 3_600_000);
  beforeEach(() => { rappel.repeat = 'daily'; rappel.repeatFrom = now; });

  test('part une fois, puis attend l’échéance suivante', async () => {
    const send = mock(async () => {});
    await processDueReminders(serveur(send), now);
    await processDueReminders(serveur(send), now);
    expect(send).toHaveBeenCalledTimes(1);
    expect(rappel).toMatchObject({ fired: false, targetTime: lendemain });
  });

  test('envoi raté : l’échéance du jour est rendue pour être réessayée', async () => {
    mp = { dm: 'failed', notification: null };
    await processDueReminders(serveur(refuse), now);
    expect(rappel.targetTime).toEqual(now);
    await processDueReminders(serveur(refuse), new Date(now.getTime() + 10 * 60_000));
    expect(rappel.targetTime).toEqual(lendemain);
  });
});

describe('snoozeReminder', () => {
  const dansUneHeure = new Date(now.getTime() + 3_600_000);

  test('réarme un rappel simple déjà envoyé', async () => {
    rappel.fired = true;
    expect(await snoozeReminder('r1', 'u1', 60, now)).toEqual(dansUneHeure);
    expect(rappel).toMatchObject({ fired: false, targetTime: dansUneHeure });
  });

  test('un rappel répété garde son rythme : une copie unique porte le report', async () => {
    rappel.repeat = 'daily';
    await snoozeReminder('r1', 'u1', 60, now);
    expect(rappel.targetTime).toEqual(now);
    const [{ where, create }] = mockDb.staffReminder.upsert.mock.calls[0]!;
    expect(where.id).toBe('r1-snooze');
    expect(create).toMatchObject({ message: 'Sortir le gâteau', targetTime: dansUneHeure });
    expect(create.repeat).toBeUndefined();
  });

  test('refuse le rappel d’une autre personne et une durée inconnue', async () => {
    expect(await snoozeReminder('r1', 'u2', 60, now)).toBeNull();
    expect(await snoozeReminder('r1', 'u1', 7, now)).toBeNull();
    expect(await snoozeReminder('absent', 'u1', 60, now)).toBeNull();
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
