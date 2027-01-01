import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { ButtonInteraction, Client } from 'discord.js';

type EventRow = { id: string; guildId: string; type: string; status: string; title: string; config: unknown; triggerValue: string | null; announcementChannelId: string | null; reminderSentAt: Date | null };
let event: EventRow;
let inscrits: string[] = [];

const mockDb = {
  event: {
    findFirst: mock(async ({ where }: { where: { guildId: string; type?: string } }) =>
      (where.guildId === event.guildId && (!where.type || where.type === event.type) ? event : null)),
    findUnique: mock(async () => event),
    findMany: mock(async () => (event.reminderSentAt ? [] : [event])),
    updateMany: mock(async ({ data }: { data: Partial<EventRow> }) => {
      if (event.reminderSentAt) return { count: 0 };
      Object.assign(event, data);
      return { count: 1 };
    }),
    update: mock(async ({ data }: { data: Partial<EventRow> }) => Object.assign(event, data)),
  },
  customEventRegistration: {
    findUnique: mock(async ({ where }: { where: { eventId_userId: { userId: string } } }) =>
      (inscrits.includes(where.eventId_userId.userId) ? { id: 'r' } : null)),
    findFirst: mock(async ({ where }: { where: { OR?: [{ userId: string }]; teamMemberIds?: unknown } }) =>
      (where.OR && inscrits.includes(where.OR[0].userId) ? { id: 'r' } : null)),
    count: mock(async ({ where }: { where: { seed?: unknown } }) => (where.seed ? 0 : inscrits.length)),
    create: mock(async ({ data }: { data: { userId: string } }) => { inscrits.push(data.userId); }),
    findMany: mock(async () => inscrits.map((userId) => ({ userId, teamMemberIds: [] }))),
    deleteMany: mock(async ({ where }: { where: { userId: string } }) => {
      const before = inscrits.length;
      inscrits = inscrits.filter((id) => id !== where.userId);
      return { count: before - inscrits.length };
    }),
  },
  $executeRaw: mock(async () => 0),
  $transaction: mock(async (run: (tx: unknown) => Promise<unknown>): Promise<unknown> => run(mockDb)),
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { handleCustomEventUnregisterButton, registerParticipant, remindUpcomingCustomEvents } = await import('../../services/features/customEventRegistration.js');

const now = new Date('2026-12-11T12:00:00Z');
const inscrire = (userId: string, guildId = 'g1') => registerParticipant({ eventId: 'e1', guildId, userId, username: userId, userTag: userId });

beforeEach(() => {
  inscrits = [];
  event = {
    id: 'e1', guildId: 'g1', type: 'CUSTOM', status: 'PUBLISHED', title: 'Soirée jeux', config: { maxEntries: 2, reminderMinutes: 60 },
    triggerValue: '2026-12-11T12:30:00.000Z', announcementChannelId: 'annonces', reminderSentAt: null,
  };
});

describe('registerParticipant', () => {
  test('inscrit jusqu\'à la dernière place, puis refuse', async () => {
    expect(await inscrire('a')).toEqual({ status: 'registered', count: 1, maxEntries: 2, teamSize: 1 });
    expect(await inscrire('b')).toEqual({ status: 'registered', count: 2, maxEntries: 2, teamSize: 1 });
    expect(await inscrire('c')).toMatchObject({ status: 'closed' });
    expect(inscrits).toEqual(['a', 'b']);
  });

  test('déjà inscrit : rien de plus, même complet', async () => {
    inscrits = ['a', 'b'];
    expect(await inscrire('a')).toEqual({ status: 'already' });
  });

  test('refuse l\'événement d\'un autre serveur', async () => {
    expect(await inscrire('a', 'g2')).toMatchObject({ status: 'closed' });
    expect(inscrits).toEqual([]);
  });

  test('un tournoi rapide revérifie sa limite sous le verrou', async () => {
    event.type = 'TOURNAMENT';
    event.config = { tournament: { maxEntries: 2 } };
    expect(await inscrire('a')).toEqual({ status: 'registered', count: 1, maxEntries: 0, teamSize: 1 });
    expect(await inscrire('b')).toMatchObject({ status: 'registered' });
    expect(await inscrire('c')).toMatchObject({ status: 'closed' });
    expect(inscrits).toEqual(['a', 'b']);
  });
});

describe('désinscription', () => {
  const clic = (userId: string) => {
    const update = mock(async (_payload: { content: string }) => undefined);
    return { update, interaction: { guildId: 'g1', user: { id: userId }, update } as unknown as ButtonInteraction };
  };

  test('ne retire que celui qui clique et libère sa place', async () => {
    inscrits = ['a', 'b'];
    await handleCustomEventUnregisterButton(clic('a').interaction, 'e1');
    expect(inscrits).toEqual(['b']);
    expect(await inscrire('c')).toMatchObject({ status: 'registered' });
  });

  test('événement terminé ou tournoi : rien ne change', async () => {
    inscrits = ['a'];
    event.status = 'COMPLETED';
    await handleCustomEventUnregisterButton(clic('a').interaction, 'e1');
    event.status = 'PUBLISHED';
    event.type = 'TOURNAMENT';
    await handleCustomEventUnregisterButton(clic('a').interaction, 'e1');
    expect(inscrits).toEqual(['a']);
  });
});

describe('remindUpcomingCustomEvents', () => {
  type Envoi = { content: string; allowedMentions: { users: string[] } };
  const serveur = (send: (payload: Envoi) => Promise<unknown>) => ({
    guilds: { cache: new Map([['g1', { channels: { fetch: async () => ({ isSendable: () => true, send }) } }]]) },
  }) as unknown as Client;

  test('mentionne les inscrits une seule fois, par paquets de 80', async () => {
    inscrits = Array.from({ length: 81 }, (_, i) => `u${i}`);
    const envois: Envoi[] = [];
    const client = serveur(async (payload) => { envois.push(payload); });
    await remindUpcomingCustomEvents(client, now);
    await remindUpcomingCustomEvents(client, now);
    expect(envois.map((envoi) => envoi.allowedMentions.users.length)).toEqual([80, 1]);
    expect(envois[0].content).toContain('Soirée jeux');
    expect(envois[0].content.length).toBeLessThan(2000);
  });

  test('trop tôt : rien', async () => {
    inscrits = ['a'];
    const send = mock(async () => undefined);
    await remindUpcomingCustomEvents(serveur(send), new Date('2026-12-11T11:00:00Z'));
    expect(send).not.toHaveBeenCalled();
    expect(event.reminderSentAt).toBeNull();
  });

  test('envoi refusé : réessayé au passage suivant', async () => {
    inscrits = ['a'];
    await remindUpcomingCustomEvents(serveur(async () => { throw new Error('permission'); }), now);
    expect(event.reminderSentAt).toBeNull();
  });
});
