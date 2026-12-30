/**
 * Balayage des anniversaires : une seule fête par an, même relancé ou après une
 * date ressaisie, une date oubliée seulement quand Discord confirme le départ,
 * et une annonce manquée reprise dans la journée.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { DiscordAPIError, RESTJSONErrorCodes, type Client } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

const GUILD_ID = '987654321098765432';
const USER_ID = '123456789012345678';
const CHANNEL_ID = '222222222222222222';
const STAFF_CHANNEL_ID = '333333333333333333';
const CALENDAR_CHANNEL_ID = '777777777777777777';
const CALENDAR_MESSAGE_ID = '888888888888888888';

/** 14 juillet 2027, midi à Paris. */
const NOW = new Date('2027-07-14T10:00:00Z');
const MINUTES = 60_000;

type Row = { id: string; guildId: string; userId: string; day: number; month: number; lastCelebratedYear: number | null };
type Celebration = { guildId: string; userId: string; year: number; announcedAt: Date | null; announceAttempts: number; createdAt: Date };

let rows: Row[] = [];
/** Réseau du serveur : son principal, et si le membre est encore sur ce principal. */
let primary: { id: string; hasMember: boolean } | null = null;
let staffFails = false;
let celebrations: Celebration[];
let config: Record<string, unknown>;
let moduleOn = true;
/** Membres encore sur le serveur. */
let present: Set<string>;
let membersFail = false;
let announceFails = false;
let dmClosed = false;
/** Taille de chaque demande de membres envoyée à Discord. */
let memberBatches: number[];
/** Horloge de la base, pour `createdAt`. */
let clock = NOW;
/** Relecture du message du calendrier : trouvé, supprimé ou panne. */
let calendarFetch: 'found' | 'deleted' | 'outage';

const send = mock(async () => {
  if (announceFails) throw new Error('Missing Access');
  return { id: '555555555555555555' };
});
const staffSend = mock(async (_options: { content: string; allowedMentions: unknown }) => {
  if (staffFails) throw new Error('503');
  return { id: '666666666666666666' };
});
const dmSend = mock(async (_options: { content: string }) => {
  if (dmClosed) throw new Error('Cannot send messages to this user');
  return {};
});
const creditBalance = mock(async () => 0);
const createXpBoost = mock(async (_guildId: string, _input: unknown, _by: string) => ({ id: 'boost' }));
const calendarSend = mock(async (_options: unknown) => ({ id: CALENDAR_MESSAGE_ID }));
const calendarEdit = mock(async (_options: unknown) => ({ id: CALENDAR_MESSAGE_ID }));
const calendarSave = mock(async (_args: unknown) => ({}));

function unknownMessage(): DiscordAPIError {
  return Object.assign(Object.create(DiscordAPIError.prototype) as DiscordAPIError, { code: RESTJSONErrorCodes.UnknownMessage });
}

type DateFilter = { OR?: Array<{ day: number; month: number }> };
// Seul le filtre de dates est appliqué : le reste du tri se lit dans le service.
const findMany = mock(async (args?: { where?: DateFilter }) => rows
  .filter((row) => !args?.where?.OR || args.where.OR.some((date) => date.day === row.day && date.month === row.month))
  .map((row) => ({ ...row })));

/** Filtre Prisma réduit aux formes qu'emploie le service sur les traces de fête. */
function matches(row: Celebration, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([field, condition]) => {
    const value = row[field as keyof Celebration];
    if (condition === null) return value === null;
    if (typeof condition !== 'object' || condition instanceof Date) return value === condition;
    const { in: list, gte } = condition as { in?: unknown[]; gte?: Date };
    if (list) return list.includes(value);
    if (gte) return value instanceof Date && value >= gte;
    return true;
  });
}

function unknownMember(): DiscordAPIError {
  return Object.assign(Object.create(DiscordAPIError.prototype) as DiscordAPIError, { code: RESTJSONErrorCodes.UnknownMember });
}

const configUpdateMany = mock(async (_args: { data: Record<string, unknown> }) => ({ count: 1 }));

const prismaMock = {
  guildNetworkMember: {
    // `in` : principal de chaque serveur ; sinon, les autres serveurs du réseau.
    findMany: mock(async ({ where }: { where: { guildId: { in?: string[] } } }) => {
      if (!primary) return [];
      return where.guildId.in ? [{ guildId: GUILD_ID, network: { members: [{ guildId: primary.id }] } }] : [{ guildId: primary.id }];
    }),
  },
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
    // Le rappel cherche les serveurs qui ont un salon de rappel, le calendrier ceux qui ont un salon de calendrier.
    findMany: mock(async ({ where }: { where: { reminderChannelId?: unknown; calendarChannelId?: unknown } }) => {
      if (where.reminderChannelId && config.reminderChannelId) {
        return [{ guildId: GUILD_ID, reminderChannelId: config.reminderChannelId, announceHour: config.announceHour, lastReminderOn: null }];
      }
      if (where.calendarChannelId && config.calendarChannelId) {
        return [{ guildId: GUILD_ID, calendarChannelId: config.calendarChannelId, calendarMessageId: CALENDAR_MESSAGE_ID, calendarKey: null }];
      }
      return [];
    }),
    updateMany: configUpdateMany,
    update: calendarSave,
  },
  birthdayAnnouncement: {
    create: mock(async () => ({})),
    deleteMany: mock(async () => ({ count: 0 })),
  },
  // Clé primaire (serveur, membre, année) : `skipDuplicates` ne compte que la première trace.
  birthdayCelebration: {
    createMany: mock(async ({ data }: { data: Array<{ guildId: string; userId: string; year: number }> }) => {
      const [entry] = data;
      if (celebrations.some((row) => row.guildId === entry.guildId && row.userId === entry.userId && row.year === entry.year)) return { count: 0 };
      celebrations.push({ ...entry, announcedAt: null, announceAttempts: 0, createdAt: clock });
      return { count: 1 };
    }),
    findMany: mock(async ({ where }: { where: Record<string, unknown> }) => celebrations.filter((row) => matches(row, where)).map((row) => ({ ...row }))),
    updateMany: mock(async ({ where, data }: { where: Record<string, unknown>; data: { announcedAt?: Date | null; announceAttempts?: { increment: number } } }) => {
      const hit = celebrations.filter((row) => matches(row, where));
      for (const row of hit) {
        if ('announcedAt' in data) row.announcedAt = data.announcedAt ?? null;
        if (data.announceAttempts) row.announceAttempts += data.announceAttempts.increment;
      }
      return { count: hit.length };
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
mockerModule('../../services/progression/xpBoostService', { createXpBoost });
mockerModule('../../services/moderation/memberIdentityService', { getMemberIdentities: async () => new Map() });
mockerModule('../../services/features/birthdayCalendarImage', { renderBirthdayCalendar: async () => Buffer.alloc(0) });

const { celebrateBirthdays } = await import('../../services/features/birthdayService.js');

function client(): Client {
  const calendarChannel = {
    isSendable: () => true,
    send: calendarSend,
    messages: {
      fetch: async () => {
        if (calendarFetch === 'deleted') throw unknownMessage();
        if (calendarFetch === 'outage') throw new Error('503');
        return { edit: calendarEdit };
      },
    },
  };
  const channel = async (id: string) => {
    if (id === STAFF_CHANNEL_ID) return { isSendable: () => true, send: staffSend };
    if (id === CALENDAR_CHANNEL_ID) return calendarChannel;
    return { isSendable: () => true, send };
  };
  const guild = {
    id: GUILD_ID,
    name: 'Atelier',
    members: {
      fetch: async ({ user }: { user: string[] }) => {
        if (membersFail) throw new Error('503');
        memberBatches.push(user.length);
        return new Map(user.filter((id) => present.has(id)).map((id) => [id, { id, guild, send: dmSend }]));
      },
    },
    channels: { fetch: channel },
  };
  const primaryGuild = { members: { fetch: async () => { if (!primary?.hasMember) throw unknownMember(); return {}; } } };
  return { guilds: { cache: new Map([[GUILD_ID, guild]]), fetch: async () => primaryGuild }, channels: { fetch: channel } } as unknown as Client;
}

async function sweep(at: Date): Promise<void> {
  clock = at;
  await celebrateBirthdays(client(), at);
}

beforeEach(() => {
  rows = [{ id: 'b1', guildId: GUILD_ID, userId: USER_ID, day: 14, month: 7, lastCelebratedYear: null }];
  celebrations = [];
  primary = null;
  staffFails = false;
  configUpdateMany.mockClear();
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
    dmEnabled: false,
    dmMessage: null,
    reminderChannelId: null,
    calendarChannelId: null,
    giftCoins: 50,
    giftXp: 0,
    giftRoleId: null,
    giftItemId: null,
    memberGifts: false,
  };
  present = new Set([USER_ID]);
  membersFail = false;
  announceFails = false;
  dmClosed = false;
  memberBatches = [];
  calendarFetch = 'found';
  for (const spy of [calendarSend, calendarEdit, calendarSave]) spy.mockClear();
  send.mockClear();
  staffSend.mockClear();
  dmSend.mockClear();
  creditBalance.mockClear();
  createXpBoost.mockClear();
  findMany.mockClear();
});

describe('celebrateBirthdays', () => {
  test('fête le membre une seule fois, même balayé deux fois', async () => {
    await sweep(NOW);
    await sweep(new Date(NOW.getTime() + 5 * MINUTES));

    expect(send).toHaveBeenCalledTimes(1);
    expect(creditBalance).toHaveBeenCalledTimes(1);
    expect(rows[0].lastCelebratedYear).toBe(2027);
    expect(celebrations[0].announcedAt).not.toBeNull();
  });

  test('rien avant l\'heure choisie dans le fuseau du serveur', async () => {
    config.announceHour = 13;
    await sweep(NOW);

    expect(send).not.toHaveBeenCalled();
    expect(rows[0].lastCelebratedYear).toBeNull();
  });

  test('rien quand le module est éteint', async () => {
    moduleOn = false;
    await sweep(NOW);

    expect(send).not.toHaveBeenCalled();
    expect(rows[0].lastCelebratedYear).toBeNull();
  });

  test('un membre parti voit sa date oubliée, sans annonce', async () => {
    present = new Set();
    await sweep(NOW);

    expect(rows).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  test('une panne passagère de Discord garde la date pour le balayage suivant', async () => {
    membersFail = true;
    await sweep(NOW);

    expect(rows).toHaveLength(1);
    expect(rows[0].lastCelebratedYear).toBeNull();
    expect(celebrations).toHaveLength(0);
  });

  test('une date effacée puis ressaisie n\'est ni annoncée ni récompensée deux fois', async () => {
    await sweep(NOW);
    // Date effacée puis ressaisie le jour même : la ligne repart de zéro.
    rows = [{ id: 'b2', guildId: GUILD_ID, userId: USER_ID, day: 14, month: 7, lastCelebratedYear: null }];
    await sweep(new Date(NOW.getTime() + 5 * MINUTES));

    expect(send).toHaveBeenCalledTimes(1);
    expect(creditBalance).toHaveBeenCalledTimes(1);
    // La copie est remise à jour : le balayage suivant écarte la ligne en base.
    expect(rows[0].lastCelebratedYear).toBe(2027);
  });

  test('une date déplacée à un jour pas encore passé n\'est pas fêtée une seconde fois', async () => {
    await sweep(NOW);
    rows = [{ id: 'b1', guildId: GUILD_ID, userId: USER_ID, day: 20, month: 7, lastCelebratedYear: null }];
    await sweep(new Date('2027-07-20T10:00:00Z'));

    expect(send).toHaveBeenCalledTimes(1);
  });

  test('les dates déjà fêtées cette année sont écartées en base, sans perdre les jamais fêtées', async () => {
    await sweep(NOW);
    const where = JSON.stringify(findMany.mock.calls[0]?.[0]);

    expect(where).toContain('"lastCelebratedYear":null');
    expect(where).toContain('"lastCelebratedYear":{"not":2027}');
  });

  test('autour du 1er janvier, deux années coexistent : le tri reste au serveur', async () => {
    rows = [];
    await sweep(new Date('2027-12-31T20:00:00Z'));

    expect(JSON.stringify((findMany.mock.calls[0]?.[0] as { where: unknown }).where)).not.toContain('lastCelebratedYear');
  });

  test('message privé : le texte par défaut, et des MP fermés n\'arrêtent rien', async () => {
    config.dmEnabled = true;
    dmClosed = true;
    await sweep(NOW);

    expect(dmSend).toHaveBeenCalledTimes(1);
    expect(dmSend.mock.calls[0]?.[0].content).toContain('Atelier');
    expect(send).toHaveBeenCalledTimes(1);
    expect(creditBalance).toHaveBeenCalledTimes(1);
  });

  test('sans réglage, aucun message privé', async () => {
    await sweep(NOW);
    expect(dmSend).not.toHaveBeenCalled();
  });
});

describe('réseau de serveurs', () => {
  const PRIMARY_ID = '111111111111111111';

  test('un serveur rattaché fête une fois les dates rangées sous le principal', async () => {
    primary = { id: PRIMARY_ID, hasMember: true };
    rows[0].guildId = PRIMARY_ID;
    await sweep(NOW);
    await sweep(new Date(NOW.getTime() + 5 * MINUTES));

    expect(send).toHaveBeenCalledTimes(1);
    expect(celebrations.map((row) => row.guildId)).toEqual([GUILD_ID]);
    // Marque commune au réseau : posée, elle priverait le principal de sa fête.
    expect(rows[0].lastCelebratedYear).toBeNull();
  });

  test('absent ici mais présent ailleurs : sa date reste ; absent partout : elle est oubliée', async () => {
    primary = { id: PRIMARY_ID, hasMember: true };
    rows[0].guildId = PRIMARY_ID;
    present = new Set();
    await sweep(NOW);
    expect(rows).toHaveLength(1);

    primary = { id: PRIMARY_ID, hasMember: false };
    await sweep(NOW);
    expect(rows).toHaveLength(0);
  });
});

describe('limite de longueur', () => {
  test('un message groupé trop long est réparti, sans perdre personne', async () => {
    config.groupMessage = `${'x'.repeat(900)} {users} {users}`;
    const ids = Array.from({ length: 40 }, (_, index) => String(100000000000000000n + BigInt(index)));
    rows = ids.map((userId, index) => ({ id: `r${index}`, guildId: GUILD_ID, userId, day: 14, month: 7, lastCelebratedYear: null }));
    present = new Set(ids);
    await sweep(NOW);

    const contents = (send.mock.calls as unknown as Array<[{ content: string }]>).map(([options]) => options.content);
    expect(contents.length).toBeGreaterThan(1);
    for (const content of contents) expect(content.length).toBeLessThanOrEqual(2000);
    for (const id of ids) expect(contents.join('')).toContain(`<@${id}>`);
  });
});

describe('boost d\'XP offert', () => {
  test('un boost personnel de 24 heures, sans annonce, offert une seule fois', async () => {
    config.giftXpBoost = 2;
    await sweep(NOW);
    await sweep(new Date(NOW.getTime() + 5 * MINUTES));

    expect(createXpBoost).toHaveBeenCalledTimes(1);
    const [guildId, input] = createXpBoost.mock.calls[0]! as [string, { multiplier: number; startsAt: Date; endsAt: Date; userId: string; announceChannelId: string | null }, string];
    expect(guildId).toBe(GUILD_ID);
    expect(input.multiplier).toBe(2);
    expect(input.userId).toBe(USER_ID);
    expect(input.announceChannelId).toBeNull();
    expect(input.endsAt.getTime() - input.startsAt.getTime()).toBe(24 * 60 * MINUTES);
  });

  test('sans réglage, aucun boost', async () => {
    await sweep(NOW);
    expect(createXpBoost).not.toHaveBeenCalled();
  });
});

describe('annonce manquée', () => {
  test('les cadeaux sont versés et le staff est prévenu une seule fois', async () => {
    config.reminderChannelId = STAFF_CHANNEL_ID;
    announceFails = true;
    await sweep(NOW);
    await sweep(new Date(NOW.getTime() + 5 * MINUTES));

    expect(creditBalance).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(staffSend).toHaveBeenCalledTimes(1);
    const warning = staffSend.mock.calls[0]?.[0];
    expect(warning?.content).toContain(`<@${USER_ID}>`);
    expect(warning?.content).toContain(`<#${CHANNEL_ID}>`);
    expect(warning?.allowedMentions).toEqual({ parse: [] });
    expect(celebrations[0]).toMatchObject({ announcedAt: null, announceAttempts: 2 });
  });

  test('reprise dans la journée une fois le salon réparé', async () => {
    announceFails = true;
    await sweep(NOW);
    announceFails = false;
    await sweep(new Date(NOW.getTime() + 5 * MINUTES));

    expect(send).toHaveBeenCalledTimes(2);
    expect(celebrations[0].announcedAt).not.toBeNull();
    expect(creditBalance).toHaveBeenCalledTimes(1);
  });

  test('le lendemain, une annonce manquée n\'est plus publiée', async () => {
    announceFails = true;
    await sweep(NOW);
    announceFails = false;
    await sweep(new Date('2027-07-15T10:00:00Z'));

    expect(send).toHaveBeenCalledTimes(1);
  });

  test('Discord injoignable à l\'annonce : elle reste en attente sans compter d\'échec', async () => {
    await sweep(NOW);
    celebrations[0].announcedAt = null;
    membersFail = true;
    await sweep(new Date(NOW.getTime() + 5 * MINUTES));

    expect(celebrations[0]).toMatchObject({ announcedAt: null, announceAttempts: 0 });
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
    celebrations.push({ guildId: GUILD_ID, userId: MOVED, year: 2027, announcedAt: NOW, announceAttempts: 0, createdAt: new Date('2027-07-03T10:00:00Z') });
    await sweep(NOW);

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
    await sweep(NOW);

    expect(memberBatches).toEqual([100, 50]);
    const contents = staffSend.mock.calls.map(([options]) => options.content);
    for (const content of contents) expect(content.length).toBeLessThanOrEqual(2000);
    expect(contents.join('')).not.toContain(`<@${ids[0]}>`);
    expect(contents.join('')).toContain(`<@${ids[149]}>`);
  });

  test('envoi refusé : la réservation du jour est rendue pour réessayer', async () => {
    config.reminderChannelId = STAFF_CHANNEL_ID;
    rows = [{ id: 'b1', guildId: GUILD_ID, userId: USER_ID, day: 15, month: 7, lastCelebratedYear: null }];
    staffFails = true;
    await sweep(NOW);

    expect(configUpdateMany.mock.calls.at(-1)?.[0].data).toEqual({ lastReminderOn: null });
  });

  test('personne à fêter demain : aucun rappel', async () => {
    config.reminderChannelId = STAFF_CHANNEL_ID;
    rows = [{ id: 'b3', guildId: GUILD_ID, userId: USER_ID, day: 15, month: 7, lastCelebratedYear: 2027 }];
    celebrations.push({ guildId: GUILD_ID, userId: USER_ID, year: 2027, announcedAt: NOW, announceAttempts: 0, createdAt: new Date('2027-07-03T10:00:00Z') });
    await sweep(NOW);

    expect(staffSend).not.toHaveBeenCalled();
  });
});

describe('calendrier du mois', () => {
  test('le message en place est réécrit, sans en publier un second', async () => {
    config.calendarChannelId = CALENDAR_CHANNEL_ID;
    await sweep(NOW);

    expect(calendarEdit).toHaveBeenCalledTimes(1);
    expect(calendarSend).not.toHaveBeenCalled();
  });

  test('message supprimé : un nouveau calendrier est publié', async () => {
    config.calendarChannelId = CALENDAR_CHANNEL_ID;
    calendarFetch = 'deleted';
    await sweep(NOW);

    expect(calendarSend).toHaveBeenCalledTimes(1);
    expect(calendarSave).toHaveBeenCalledTimes(1);
  });

  test('Discord injoignable : ni doublon, ni jour marqué comme fait', async () => {
    config.calendarChannelId = CALENDAR_CHANNEL_ID;
    calendarFetch = 'outage';
    await sweep(NOW);

    expect(calendarSend).not.toHaveBeenCalled();
    expect(calendarSave).not.toHaveBeenCalled();
  });
});
