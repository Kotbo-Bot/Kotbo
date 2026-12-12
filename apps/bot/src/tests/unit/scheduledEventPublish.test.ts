import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client, Guild } from 'discord.js';

const debut = new Date('2026-12-11T12:00:00Z');
const plusTard = new Date(debut.getTime() + 10 * 60_000);
let event: Record<string, unknown> & { status: string; triggerStatus: string };

const mockDb = {
  event: {
    findMany: mock(async () => (event.status === 'DRAFT' && event.triggerStatus === 'PENDING' ? [event] : [])),
    findUnique: mock(async () => event),
    updateMany: mock(async ({ where, data }: { where: { status: string; triggerStatus: string }; data: object }) => {
      if (event.status !== where.status || event.triggerStatus !== where.triggerStatus) return { count: 0 };
      Object.assign(event, data);
      return { count: 1 };
    }),
    update: mock(async ({ data }: { data: object }) => Object.assign(event, data)),
  },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { checkScheduledEvents } = await import('../../services/features/eventService.js');
const { checkMemberCountTriggers, retryMemberCountTriggers } = await import('../../services/core/ctfTriggerService.js');

const serveur = (send: () => Promise<unknown>) => {
  const guild = { channels: { fetch: async () => ({ isSendable: () => true, isTextBased: () => true, guild: {}, send }) } };
  return { guilds: { cache: new Map([['g1', guild]]) } } as unknown as Client;
};

beforeEach(() => {
  event = {
    id: 'e1', guildId: 'g1', type: 'CTF', status: 'DRAFT', title: 'CTF de Noël', description: null, channelId: 'c1', config: null,
    triggerType: 'SCHEDULED', triggerValue: debut.toISOString(), triggerStatus: 'PENDING',
  };
});

describe('checkScheduledEvents', () => {
  test('un échec passager n\'empêche plus la publication', async () => {
    const send = mock(async (): Promise<unknown> => { throw new Error('Discord indisponible'); });
    await checkScheduledEvents(serveur(send), debut);
    expect(event.triggerStatus).toBe('PENDING');

    const reprise = mock(async (): Promise<unknown> => ({ id: 'm1' }));
    await checkScheduledEvents(serveur(reprise), debut);
    await checkScheduledEvents(serveur(reprise), debut);
    expect(event).toMatchObject({ status: 'ONGOING', triggerStatus: 'TRIGGERED', messageId: 'm1' });
    expect(reprise).toHaveBeenCalledTimes(1);
  });

  test('un échec qui dure finit marqué en échec', async () => {
    await checkScheduledEvents(serveur(async () => { throw new Error('salon fermé'); }), plusTard);
    expect(event.triggerStatus).toBe('FAILED');
  });

  test('avant l\'heure, rien ne part', async () => {
    const send = mock(async () => ({ id: 'm1' }));
    await checkScheduledEvents(serveur(send), new Date(debut.getTime() - 1000));
    expect(send).not.toHaveBeenCalled();
  });
});

describe('déclencheur « nombre de membres »', () => {
  const avec = (memberCount: number, client: Client) => {
    const guild = Object.assign(client.guilds.cache.get('g1')!, { id: 'g1', memberCount });
    return guild as unknown as Guild;
  };
  const enPanne = () => serveur(async () => { throw new Error('Discord indisponible'); });

  beforeEach(() => Object.assign(event, { triggerType: 'MEMBER_COUNT', triggerValue: '100' }));

  test('rien avant le nombre voulu', async () => {
    const send = mock(async () => ({ id: 'm1' }));
    const client = serveur(send);
    await checkMemberCountTriggers(avec(99, client), client, debut);
    expect(send).not.toHaveBeenCalled();
  });

  test('un échec est repris à la minute suivante, sans attendre une arrivée', async () => {
    const panne = enPanne();
    await checkMemberCountTriggers(avec(100, panne), panne, debut);
    expect(event.triggerStatus).toBe('PENDING');

    const send = mock(async () => ({ id: 'm1' }));
    const client = serveur(send);
    avec(100, client);
    await retryMemberCountTriggers(client, debut);
    await retryMemberCountTriggers(client, debut);
    expect(event).toMatchObject({ status: 'ONGOING', triggerStatus: 'TRIGGERED', messageId: 'm1' });
    expect(send).toHaveBeenCalledTimes(1);
  });

  test('un échec qui dure finit marqué en échec', async () => {
    const panne = enPanne();
    await checkMemberCountTriggers(avec(100, panne), panne, debut);
    await retryMemberCountTriggers(panne, plusTard);
    expect(event.triggerStatus).toBe('FAILED');
  });
});
