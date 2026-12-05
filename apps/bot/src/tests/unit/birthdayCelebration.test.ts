/**
 * Balayage des anniversaires : une seule fête par an, même relancé ou après une
 * date ressaisie, et une date oubliée seulement quand Discord confirme le départ.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { DiscordAPIError, RESTJSONErrorCodes, type Client } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

const GUILD_ID = '987654321098765432';
const USER_ID = '123456789012345678';
const CHANNEL_ID = '222222222222222222';

/** 14 juillet 2027, midi à Paris. */
const NOW = new Date('2027-07-14T10:00:00Z');

type Row = { id: string; guildId: string; userId: string; day: number; month: number; lastCelebratedYear: number | null };

let rows: Row[] = [];
let celebratedYears: Set<string>;
let config: Record<string, unknown>;
let moduleOn = true;
let fetchMember: (userId: string) => Promise<{ id: string }>;

const send = mock(async () => ({ id: '555555555555555555' }));
const creditBalance = mock(async () => 0);
const findMany = mock(async (_args?: unknown) => rows.map((row) => ({ ...row })));

const prismaMock = {
  memberBirthday: {
    findMany,
    updateMany: mock(async ({ where, data }: { where: { id: string }; data: { lastCelebratedYear: number } }) => {
      const row = rows.find((r) => r.id === where.id);
      if (row) row.lastCelebratedYear = data.lastCelebratedYear;
      return { count: row ? 1 : 0 };
    }),
    deleteMany: mock(async ({ where }: { where: { id: string } }) => {
      const before = rows.length;
      rows = rows.filter((r) => r.id !== where.id);
      return { count: before - rows.length };
    }),
  },
  birthdayConfig: {
    findUnique: mock(async () => config),
    findMany: mock(async () => []),
  },
  birthdayAnnouncement: {
    create: mock(async () => ({})),
    deleteMany: mock(async () => ({ count: 0 })),
  },
  // Clé primaire (serveur, membre, année) : `skipDuplicates` ne compte que la première trace.
  birthdayCelebration: {
    createMany: mock(async ({ data }: { data: Array<{ userId: string; year: number }> }) => {
      const key = `${data[0].userId}:${data[0].year}`;
      if (celebratedYears.has(key)) return { count: 0 };
      celebratedYears.add(key);
      return { count: 1 };
    }),
  },
};

function mockerModule(relatif: string, overrides: Record<string, unknown>): void {
  const source = path.resolve(import.meta.dir, `${relatif}.ts`);
  for (const suffixe of ['.ts', '.js']) {
    mock.module(path.resolve(import.meta.dir, `${relatif}${suffixe}`), () => completeModuleMock(source, overrides));
  }
}

mockerModule('../../utils/db', { default: prismaMock, prisma: prismaMock, prismaRead: prismaMock });
mockerModule('../../utils/timezone', { resolveGuildTimezone: async () => 'Europe/Paris' });
mockerModule('../../utils/i18n', { resolveGuildLocale: async () => 'fr' });
mockerModule('../../services/core/moduleGate', { isModuleEnabled: async () => moduleOn });
mockerModule('../../services/features/workflow/temporaryRoles', { grantAutomaticRole: async () => undefined });
mockerModule('../../services/features/economyService', {
  adminSpawnItem: async () => undefined,
  creditBalance,
  getOrCreateEconomyConfig: async () => ({ enabled: true }),
  getOrCreateRpgProfile: async () => ({ id: 'profil' }),
});
mockerModule('../../services/progression/levelingService', { addXp: async () => undefined });
mockerModule('../../services/moderation/memberIdentityService', { getMemberIdentities: async () => new Map() });
mockerModule('../../services/features/birthdayCalendarImage', { renderBirthdayCalendar: async () => Buffer.alloc(0) });

const { celebrateBirthdays } = await import('../../services/features/birthdayService.js');

function client(): Client {
  const guild = {
    id: GUILD_ID,
    members: { fetch: (userId: string) => fetchMember(userId) },
    channels: { fetch: async () => ({ isSendable: () => true, send }) },
  };
  return { guilds: { cache: new Map([[GUILD_ID, guild]]) } } as unknown as Client;
}

function unknownMember(): DiscordAPIError {
  return Object.assign(Object.create(DiscordAPIError.prototype) as DiscordAPIError, { code: RESTJSONErrorCodes.UnknownMember });
}

beforeEach(() => {
  rows = [{ id: 'b1', guildId: GUILD_ID, userId: USER_ID, day: 14, month: 7, lastCelebratedYear: null }];
  celebratedYears = new Set();
  moduleOn = true;
  config = {
    guildId: GUILD_ID,
    channelId: CHANNEL_ID,
    roleId: null,
    message: null,
    extraMessages: [],
    groupMessage: null,
    announceHour: 9,
    embedEnabled: false,
    embedColor: null,
    imageUrl: null,
    wishButton: true,
    reminderChannelId: null,
    calendarChannelId: null,
    giftCoins: 50,
    giftXp: 0,
    giftRoleId: null,
    giftItemId: null,
    memberGifts: false,
  };
  fetchMember = async (userId) => ({ id: userId });
  send.mockClear();
  creditBalance.mockClear();
  findMany.mockClear();
});

describe('celebrateBirthdays', () => {
  test('fête le membre une seule fois, même balayé deux fois', async () => {
    await celebrateBirthdays(client(), NOW);
    await celebrateBirthdays(client(), new Date(NOW.getTime() + 5 * 60_000));

    expect(send).toHaveBeenCalledTimes(1);
    expect(creditBalance).toHaveBeenCalledTimes(1);
    expect(rows[0].lastCelebratedYear).toBe(2027);
  });

  test('rien avant l\'heure choisie dans le fuseau du serveur', async () => {
    config.announceHour = 13;
    await celebrateBirthdays(client(), NOW);

    expect(send).not.toHaveBeenCalled();
    expect(rows[0].lastCelebratedYear).toBeNull();
  });

  test('rien quand le module est éteint', async () => {
    moduleOn = false;
    await celebrateBirthdays(client(), NOW);

    expect(send).not.toHaveBeenCalled();
    expect(rows[0].lastCelebratedYear).toBeNull();
  });

  test('un membre parti voit sa date oubliée, sans annonce', async () => {
    fetchMember = async () => { throw unknownMember(); };
    await celebrateBirthdays(client(), NOW);

    expect(rows).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  test('une panne passagère de Discord garde la date pour le balayage suivant', async () => {
    fetchMember = async () => { throw new Error('503'); };
    await celebrateBirthdays(client(), NOW);

    expect(rows).toHaveLength(1);
    expect(rows[0].lastCelebratedYear).toBeNull();
  });

  test('une date effacée puis ressaisie n\'est ni annoncée ni récompensée deux fois', async () => {
    await celebrateBirthdays(client(), NOW);
    // Date effacée puis ressaisie le jour même : la ligne repart de zéro.
    rows = [{ id: 'b2', guildId: GUILD_ID, userId: USER_ID, day: 14, month: 7, lastCelebratedYear: null }];
    await celebrateBirthdays(client(), NOW);

    expect(send).toHaveBeenCalledTimes(1);
    expect(creditBalance).toHaveBeenCalledTimes(1);
    // La copie est remise à jour : le balayage suivant écarte la ligne en base.
    expect(rows[0].lastCelebratedYear).toBe(2027);
  });

  test('une date déplacée à un jour pas encore passé n\'est pas fêtée une seconde fois', async () => {
    await celebrateBirthdays(client(), NOW);
    rows = [{ id: 'b1', guildId: GUILD_ID, userId: USER_ID, day: 20, month: 7, lastCelebratedYear: null }];
    await celebrateBirthdays(client(), new Date('2027-07-20T10:00:00Z'));

    expect(send).toHaveBeenCalledTimes(1);
  });

  test('les dates déjà fêtées cette année sont écartées en base, sans perdre les jamais fêtées', async () => {
    await celebrateBirthdays(client(), NOW);
    const where = JSON.stringify(findMany.mock.calls[0]?.[0]);

    expect(where).toContain('"lastCelebratedYear":null');
    expect(where).toContain('"lastCelebratedYear":{"not":2027}');
  });

  test('autour du 1er janvier, deux années coexistent : le tri reste au serveur', async () => {
    rows = [];
    await celebrateBirthdays(client(), new Date('2027-12-31T20:00:00Z'));

    expect(JSON.stringify(findMany.mock.calls[0]?.[0])).not.toContain('lastCelebratedYear');
  });
});
