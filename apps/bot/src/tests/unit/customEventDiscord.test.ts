import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { GuildScheduledEventStatus, type Client } from 'discord.js';

const HEURE = 60 * 60_000;
const dans = (heures: number) => new Date(Date.now() + heures * HEURE).toISOString();
let event: Record<string, unknown> | null;

const mockDb = {
  event: {
    findUnique: mock(async () => event && { ...event }),
    updateMany: mock(async ({ data }: { data: object }) => {
      Object.assign(event!, data);
      return { count: 1 };
    }),
    update: mock(async ({ data }: { data: object }) => Object.assign(event!, data)),
    delete: mock(async () => {
      const supprime = event;
      event = null;
      return supprime;
    }),
  },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { followCustomEventUpdate, publishCustomEventAnnouncement, syncCustomDiscordEvent } = await import('../../services/features/customEventDiscord.js');
const { deleteEvent } = await import('../../services/features/eventService.js');

/** Serveur à deux salons ; `actions` garde, dans l'ordre, ce qui a été demandé à Discord. */
function discord({ fermes = [] as string[] } = {}) {
  const actions: string[] = [];
  const guild: Record<string, unknown> = { id: 'g1' };
  const natif = {
    id: 'd1',
    status: GuildScheduledEventStatus.Scheduled,
    entityMetadata: { location: 'Discord' },
    edit: async ({ name }: { name: string }) => void actions.push(`natif modifié : ${name}`),
    delete: async () => void actions.push('natif supprimé'),
  };
  const salon = (id: string) => ({
    id,
    guild,
    isTextBased: () => true,
    isSendable: () => !fermes.includes(id),
    send: async () => {
      actions.push(`annonce envoyée dans ${id}`);
      return { id: `m-${id}` };
    },
    messages: {
      edit: async (messageId: string, { embeds }: { embeds: Array<{ data: { title?: string } }> }) =>
        void actions.push(`${messageId} modifié dans ${id} : ${embeds[0].data.title}`),
      delete: async (messageId: string) => void actions.push(`${messageId} supprimé dans ${id}`),
    },
  });
  Object.assign(guild, {
    channels: { fetch: async (id: string) => salon(id) },
    scheduledEvents: {
      fetch: async () => natif,
      create: async () => {
        actions.push('natif créé');
        return natif;
      },
    },
  });
  const client = { guilds: { cache: new Map([['g1', guild]]), fetch: async () => guild } } as unknown as Client;
  return { client, actions };
}

const suivre = (client: Client, ancienSalon = 'c1') =>
  followCustomEventUpdate(client, { announcementChannelId: ancienSalon }, { id: 'e1', announcementChannelId: event!.announcementChannelId as string });
/** La mise à jour sans changement de salon n'est pas attendue par l'appelant. */
const laisserFinir = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  event = {
    id: 'e1', guildId: 'g1', type: 'CUSTOM', status: 'PUBLISHED', title: 'Soirée', description: null, channelId: null, messageId: null, formId: null,
    config: {}, triggerType: 'SCHEDULED', triggerValue: dans(24), discordEventId: 'd1', announcementChannelId: 'c1', announcementMessageId: 'm1',
  };
});

describe('événement personnalisé modifié', () => {
  test('l\'événement Discord et l\'annonce suivent', async () => {
    const { client, actions } = discord();
    await suivre(client);
    await laisserFinir();
    expect(actions).toEqual(['natif modifié : Soirée', 'm1 modifié dans c1 : 📅 Soirée']);
  });

  test('salon d\'annonce changé : l\'annonce déménage', async () => {
    event!.announcementChannelId = 'c2';
    const { client, actions } = discord();
    await suivre(client);
    expect(actions.slice(1)).toEqual(['annonce envoyée dans c2', 'm1 supprimé dans c1']);
    expect(event!.announcementMessageId).toBe('m-c2');
  });

  test('nouveau salon fermé au bot : l\'ancienne annonce reste, à jour', async () => {
    event!.announcementChannelId = 'c2';
    const { client, actions } = discord({ fermes: ['c2'] });
    await suivre(client);
    expect(actions.slice(1)).toEqual(['m1 modifié dans c1 : 📅 Soirée']);
  });

  test('événement Discord décoché : retiré', async () => {
    event!.config = { createDiscordEvent: false };
    const { client, actions } = discord();
    await syncCustomDiscordEvent(client, 'e1');
    expect(actions).toEqual(['natif supprimé']);
    expect(event!.discordEventId).toBeNull();
  });

  test('brouillon : rien n\'est créé avant la publication', async () => {
    Object.assign(event!, { status: 'DRAFT', discordEventId: null, announcementMessageId: null });
    const { client, actions } = discord();
    await suivre(client);
    await laisserFinir();
    expect(actions).toEqual([]);
  });

  test('un quiz n\'est pas concerné', async () => {
    event!.type = 'QUIZ';
    const { client, actions } = discord();
    await suivre(client);
    await laisserFinir();
    expect(actions).toEqual([]);
  });
});

describe('publication', () => {
  test('crée l\'événement Discord et envoie l\'annonce', async () => {
    Object.assign(event!, { status: 'DRAFT', discordEventId: null, announcementMessageId: null });
    const { client, actions } = discord();
    await publishCustomEventAnnouncement(client, 'e1');
    expect(actions).toEqual(['natif créé', 'annonce envoyée dans c1']);
    expect(event).toMatchObject({ status: 'PUBLISHED', discordEventId: 'd1', announcementMessageId: 'm-c1' });
  });

  test('republier remplace l\'annonce précédente', async () => {
    const { client, actions } = discord();
    await publishCustomEventAnnouncement(client, 'e1');
    expect(actions.slice(1)).toEqual(['annonce envoyée dans c1', 'm1 supprimé dans c1']);
  });
});

test('supprimer un événement retire son annonce et son événement Discord', async () => {
  const { client, actions } = discord();
  await deleteEvent(client, 'e1');
  await laisserFinir();
  expect(event).toBeNull();
  expect(actions.sort()).toEqual(['m1 supprimé dans c1', 'natif supprimé']);
});
