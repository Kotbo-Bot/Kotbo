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
const STAFF_CHANNEL_ID = '333333333333333333';

/** 14 juillet 2027, midi à Paris. */
const NOW = new Date('2027-07-14T10:00:00Z');

type Row = { id: string; guildId: string; userId: string; day: number; month: number; lastCelebratedYear: number | null };

let rows: Row[] = [];
let celebratedYears: Set<string>;
let config: Record<string, unknown>;
let moduleOn = true;
let fetchMember: (userId: string) => Promise<{ id: string }>;
/** Membres encore sur le serveur, pour le rappel de la veille. */
let present: Set<string>;
let announceFails = false;
/** Taille de chaque demande de membres envoyée à Discord. */
let memberBatches: number[];

const send = mock(async () => {
  if (announceFails) throw new Error('Missing Access');
  return { id: '555555555555555555' };
});
const staffSend = mock(async (_options: { content: string; allowedMentions: unknown }) => ({ id: '666666666666666666' }));
const creditBalance = mock(async () => 0);
type DateFilter = { OR?: Array<{ day: number; month: number }> };
// Seul le filtre de dates est appliqué : le reste du tri se lit dans le service.
const findMany = mock(async (args?: { where?: DateFilter }) => rows
  .filter((row) => !args?.where?.OR || args.where.OR.some((date) => date.day === row.day && date.month === row.month))
  .map((row) => ({ ...row })));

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
    // Le rappel cherche les serveurs qui ont un salon de rappel ; le calendrier, aucun ici.
    findMany: mock(async ({ where }: { where: { reminderChannelId?: unknown } }) => (where.reminderChannelId && config.reminderChannelId
      ? [{ guildId: GUILD_ID, reminderChannelId: config.reminderChannelId, announceHour: config.announceHour, lastReminderOn: null }]
      : [])),
    updateMany: mock(async () => ({ count: 1 })),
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
    findMany: mock(async ({ where }: { where: { year: number; userId: { in: string[] } } }) => where.userId.in
      .filter((userId) => celebratedYears.has(`${userId}:${where.year}`))
      .map((userId) => ({ userId }))),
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
  const channel = async (id: string) => (id === STAFF_CHANNEL_ID ? { isSendable: () => true, send: staffSend } : { isSendable: () => true, send });
  const guild = {
    id: GUILD_ID,
    members: {
      fetch: (arg: string | { user: string[] }) => {
        if (typeof arg === 'string') return fetchMember(arg);
        memberBatches.push(arg.user.length);
        return Promise.resolve(new Map(arg.user.filter((id) => present.has(id)).map((id) => [id, { id }])));
      },
    },
    channels: { fetch: channel },
  };
  return { guilds: { cache: new Map([[GUILD_ID, guild]]) }, channels: { fetch: channel } } as unknown as Client;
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
  present = new Set([USER_ID]);
  announceFails = false;
  memberBatches = [];
  send.mockClear();
  staffSend.mockClear();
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

  test('une annonce qui ne part pas : les cadeaux sont versés et le staff est prévenu', async () => {
    config.reminderChannelId = STAFF_CHANNEL_ID;
    announceFails = true;
    await celebrateBirthdays(client(), NOW);

    expect(creditBalance).toHaveBeenCalledTimes(1);
    expect(staffSend).toHaveBeenCalledTimes(1);
    const warning = staffSend.mock.calls[0]?.[0];
    expect(warning?.content).toContain(`<@${USER_ID}>`);
    expect(warning?.content).toContain(`<#${CHANNEL_ID}>`);
    expect(warning?.allowedMentions).toEqual({ parse: [] });
  });
});

describe('rappel de la veille', () => {
  const LEFT = '444444444444444444';
  const MOVED = '555555555555555555';

  test('ne cite que les membres encore là et pas encore fêtés cette année', async () => {
    config.reminderChannelId = STAFF_CHANNEL_ID;
    rows = [
      { id: 'b1', guildId: GUILD_ID, userId: USER_ID, day: 15, month: 7, lastCelebratedYear: null },
      { id: 'b2', guildId: GUILD_ID, userId: LEFT, day: 15, month: 7, lastCelebratedYear: null },
      // Déjà fêté le 3 juillet, puis date déplacée au lendemain.
      { id: 'b3', guildId: GUILD_ID, userId: MOVED, day: 15, month: 7, lastCelebratedYear: 2027 },
    ];
    present = new Set([USER_ID, MOVED]);
    celebratedYears.add(`${MOVED}:2027`);
    await celebrateBirthdays(client(), NOW);

    expect(staffSend).toHaveBeenCalledTimes(1);
    const content = staffSend.mock.calls[0]?.[0].content ?? '';
    expect(content).toContain(`<@${USER_ID}>`);
    expect(content).not.toContain(LEFT);
    expect(content).not.toContain(MOVED);
  });

  test('plus de cent membres demain : Discord est interrogé par paquets de cent', async () => {
    config.reminderChannelId = STAFF_CHANNEL_ID;
    const ids = Array.from({ length: 150 }, (_, index) => String(100000000000000000n + BigInt(index)));
    rows = ids.map((userId, index) => ({ id: `r${index}`, guildId: GUILD_ID, userId, day: 15, month: 7, lastCelebratedYear: null }));
    present = new Set(ids.slice(1));
    await celebrateBirthdays(client(), NOW);

    expect(memberBatches).toEqual([100, 50]);
    const content = staffSend.mock.calls[0]?.[0].content ?? '';
    expect(content).not.toContain(`<@${ids[0]}>`);
    expect(content).toContain(`<@${ids[149]}>`);
  });

  test('personne à fêter demain : aucun rappel', async () => {
    config.reminderChannelId = STAFF_CHANNEL_ID;
    rows = [{ id: 'b3', guildId: GUILD_ID, userId: USER_ID, day: 15, month: 7, lastCelebratedYear: 2027 }];
    celebratedYears.add(`${USER_ID}:2027`);
    await celebrateBirthdays(client(), NOW);

    expect(staffSend).not.toHaveBeenCalled();
  });
});
