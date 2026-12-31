import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from 'bun:test';
import path from 'node:path';
import { DiscordAPIError, type Client, type EmbedBuilder } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

const GUILD_ID = '987654321098765432';
const TARGET = { id: '123456789012345678', tag: 'cible#0' };
const MODERATOR = { id: '223456789012345678', tag: 'modo#0' };

const HOUR_MS = 60 * 60 * 1000;
const T0 = new Date('2026-11-20T12:00:00.000Z').getTime();

type SanctionRow = {
  id: string;
  guildId: string;
  originGuildId: string | null;
  type: string;
  status: string;
  targetUserId: string;
  targetTag: string | null;
  moderatorUserId: string;
  moderatorTag: string | null;
  reason: string;
  durationSeconds: number | null;
  createdAt: Date;
  expiresAt: Date | null;
  nextActionAt: Date | null;
  resolvedAt: Date | null;
  resolutionNote: string | null;
};

/** Table des sanctions, en mémoire. */
let sanctions: SanctionRow[] = [];
let nextId = 1;

function compare(field: unknown, op: string, bound: unknown): boolean {
  if (field === null || field === undefined) return false;
  const a = field instanceof Date ? field.getTime() : (field as number);
  const b = bound instanceof Date ? bound.getTime() : (bound as number);
  if (op === 'gt') return a > b;
  if (op === 'gte') return a >= b;
  if (op === 'lt') return a < b;
  return a <= b;
}

/** Sous-ensemble du filtre Prisma dont se servent les sanctions. */
function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return (condition as Record<string, unknown>[]).some((clause) => matches(row, clause));
    if (key === 'AND') return (condition as Record<string, unknown>[]).every((clause) => matches(row, clause));
    const field = row[key];
    if (condition instanceof Date) return field instanceof Date && field.getTime() === condition.getTime();
    if (condition !== null && typeof condition === 'object') {
      return Object.entries(condition).every(([op, bound]) => {
        if (op === 'not') return field !== bound;
        if (op === 'in') return (bound as unknown[]).includes(field);
        return compare(field, op, bound);
      });
    }
    return field === condition;
  });
}

function seed(row: Partial<SanctionRow> & Pick<SanctionRow, 'type' | 'status' | 'createdAt'>): SanctionRow {
  const full: SanctionRow = {
    id: `sanction-${nextId++}`,
    guildId: GUILD_ID,
    originGuildId: null,
    targetUserId: TARGET.id,
    targetTag: TARGET.tag,
    moderatorUserId: MODERATOR.id,
    moderatorTag: MODERATOR.tag,
    reason: 'raison',
    durationSeconds: null,
    expiresAt: null,
    nextActionAt: null,
    resolvedAt: null,
    resolutionNote: null,
    ...row,
  };
  sanctions.push(full);
  return full;
}

const prismaMock = {
  sanction: {
    findFirst: mock(async ({ where }: { where: Record<string, unknown> }) => {
      const found = sanctions.find((row) => matches(row, where));
      return found ? { ...found } : null;
    }),
    findMany: mock(async ({ where }: { where: Record<string, unknown> }) =>
      sanctions.filter((row) => matches(row, where)).map((row) => ({ ...row }))),
    findUnique: mock(async ({ where }: { where: { id: string } }) => sanctions.find((row) => row.id === where.id) ?? null),
    create: mock(async ({ data }: { data: Partial<SanctionRow> }) =>
      ({ ...seed({ ...data, createdAt: new Date() } as SanctionRow) })),
    update: mock(async ({ where, data }: { where: { id: string }; data: Partial<SanctionRow> }) => {
      const row = sanctions.find((candidate) => candidate.id === where.id);
      if (!row) throw new Error('sanction introuvable');
      Object.assign(row, data);
      return { ...row };
    }),
    updateMany: mock(async ({ where, data }: { where: Record<string, unknown>; data: Partial<SanctionRow> }) => {
      const hit = sanctions.filter((row) => matches(row, where));
      for (const row of hit) Object.assign(row, data);
      return { count: hit.length };
    }),
  },
  memberJail: { findMany: mock(async () => []) },
  guild: {
    findUnique: mock(async () => ({ propagateSanctions: true })),
    findMany: mock(async () => [{ id: 'destination', sanctionAlertChannelId: 'alertes' }]),
  },
};

function mockerModule(relatif: string, overrides: Record<string, unknown>): void {
  const source = path.resolve(import.meta.dir, `${relatif}.ts`);
  for (const suffixe of ['.ts', '.js']) {
    mock.module(path.resolve(import.meta.dir, `${relatif}${suffixe}`), () => completeModuleMock(source, overrides));
  }
}

const silence = () => undefined;
mockerModule('../../utils/db', { default: prismaMock, prisma: prismaMock, prismaRead: prismaMock });
mockerModule('../../utils/logger', {
  logger: { info: silence, warn: silence, error: silence, debug: silence, success: silence },
});
mockerModule('../../utils/auditLogger', { queueAuditLog: mock(() => undefined) });

const { processScheduledSanctions, registerBanSanction } = await import('../../services/moderation/sanctionService.js');

const unban = mock(async (_userId: string, _reason?: string) => undefined);
const fetchMember = mock(async (_userId: string): Promise<unknown> => null);
const erreurDiscord = (code: number, status: number) => new DiscordAPIError(
  { code, message: 'refus' }, code, status, 'DELETE', '/guilds/1/bans/2', { body: undefined, files: undefined },
);

function fakeClient(available = true): Client {
  const guild = { id: GUILD_ID, available, members: { unban, fetch: fetchMember } };
  return {
    guilds: {
      cache: new Map([[GUILD_ID, guild]]),
      fetch: mock(async () => guild),
    },
  } as unknown as Client;
}

beforeEach(() => {
  sanctions = [];
  nextId = 1;
  unban.mockClear();
  setSystemTime(new Date(T0));
});

afterEach(() => {
  setSystemTime();
});

describe('levée automatique d\'un tempban couvert par un bannissement plus récent', () => {
  test('un ban définitif prononcé pendant un tempban : l\'échéance du tempban ne débannit plus', async () => {
    const tempBan = seed({
      type: 'TEMP_BAN',
      status: 'ACTIVE',
      createdAt: new Date(T0 - HOUR_MS),
      expiresAt: new Date(T0 + HOUR_MS),
      nextActionAt: new Date(T0 + HOUR_MS),
      durationSeconds: 2 * 60 * 60,
    });

    await registerBanSanction({ guildId: GUILD_ID, target: TARGET, moderator: MODERATOR, reason: 'récidive' });

    // L'ancien tempban ne reste pas actif à côté du ban définitif.
    expect(sanctions.find((row) => row.id === tempBan.id)?.status).not.toBe('ACTIVE');

    // Deux heures plus tard, l'échéance du tempban est passée.
    setSystemTime(new Date(T0 + 2 * HOUR_MS));
    await processScheduledSanctions(fakeClient());

    expect(unban).not.toHaveBeenCalled();
  });

  test('un ban définitif arrivé par un autre chemin, tempban resté actif : pas de débannissement', async () => {
    const tempBan = seed({
      type: 'TEMP_BAN',
      status: 'ACTIVE',
      createdAt: new Date(T0 - 3 * HOUR_MS),
      expiresAt: new Date(T0 - 60_000),
      nextActionAt: new Date(T0 - 60_000),
    });
    seed({ type: 'BAN', status: 'RESOLVED', createdAt: new Date(T0 - HOUR_MS), resolvedAt: new Date(T0 - HOUR_MS) });

    await processScheduledSanctions(fakeClient());

    expect(unban).not.toHaveBeenCalled();
    // Le tempban est clos sans échéance restante : il ne revient pas à la passe suivante.
    const closed = sanctions.find((row) => row.id === tempBan.id);
    expect(closed?.status).toBe('RESOLVED');
    expect(closed?.nextActionAt).toBeNull();
  });

  test('un autre tempban actif qui expire plus tard couvre encore le membre', async () => {
    seed({
      type: 'TEMP_BAN',
      status: 'ACTIVE',
      createdAt: new Date(T0 - 3 * HOUR_MS),
      expiresAt: new Date(T0 - 60_000),
      nextActionAt: new Date(T0 - 60_000),
    });
    seed({
      type: 'TEMP_BAN',
      status: 'ACTIVE',
      createdAt: new Date(T0 - HOUR_MS),
      expiresAt: new Date(T0 + 24 * HOUR_MS),
      nextActionAt: new Date(T0 + 24 * HOUR_MS),
    });

    await processScheduledSanctions(fakeClient());

    expect(unban).not.toHaveBeenCalled();
  });

  test('un ban définitif antérieur au tempban ne bloque pas sa levée', async () => {
    // Banni, débanni, puis banni temporairement : le vieux ban ne couvre plus rien.
    seed({ type: 'BAN', status: 'RESOLVED', createdAt: new Date(T0 - 30 * 24 * HOUR_MS) });
    const tempBan = seed({
      type: 'TEMP_BAN',
      status: 'ACTIVE',
      createdAt: new Date(T0 - 3 * HOUR_MS),
      expiresAt: new Date(T0 - 60_000),
      nextActionAt: new Date(T0 - 60_000),
    });

    await processScheduledSanctions(fakeClient());

    expect(unban).toHaveBeenCalledTimes(1);
    expect(unban.mock.calls[0][0]).toBe(TARGET.id);
    expect(sanctions.find((row) => row.id === tempBan.id)?.status).toBe('RESOLVED');
  });
});

describe('échec de la levée automatique d\'un tempban', () => {
  test('un débannissement refusé par Discord laisse le tempban en échec, pas résolu', async () => {
    const tempBan = seed({
      type: 'TEMP_BAN',
      status: 'ACTIVE',
      createdAt: new Date(T0 - 3 * HOUR_MS),
      expiresAt: new Date(T0 - 60_000),
      nextActionAt: new Date(T0 - 60_000),
    });
    unban.mockImplementationOnce(async () => { throw new Error('Missing Permissions'); });

    await processScheduledSanctions(fakeClient());

    expect(sanctions.find((row) => row.id === tempBan.id)?.status).toBe('FAILED');
  });

  const tempBanEchu = (guildId = GUILD_ID) => seed({
    guildId,
    type: 'TEMP_BAN',
    status: 'ACTIVE',
    createdAt: new Date(T0 - 3 * HOUR_MS),
    expiresAt: new Date(T0 - 60_000),
    nextActionAt: new Date(T0 - 60_000),
  });

  test('une panne passagère de Discord : le tempban reste actif et se lève à la passe suivante', async () => {
    const tempBan = tempBanEchu();
    unban.mockImplementationOnce(async () => { throw erreurDiscord(0, 503); });

    await processScheduledSanctions(fakeClient());
    expect(tempBan.status).toBe('ACTIVE');

    await processScheduledSanctions(fakeClient());
    expect(tempBan.status).toBe('RESOLVED');
    expect(unban).toHaveBeenCalledTimes(2);
  });

  test('un membre déjà débanni à la main clôt le tempban', async () => {
    const tempBan = tempBanEchu();
    unban.mockImplementationOnce(async () => { throw erreurDiscord(10026, 404); });

    await processScheduledSanctions(fakeClient());

    expect(tempBan.status).toBe('RESOLVED');
  });

  test('en réseau, le tempban se lève sur le serveur où il a été posé, même banni ailleurs', async () => {
    const tempBan = tempBanEchu('111111111111111111');
    tempBan.originGuildId = GUILD_ID;
    seed({ guildId: '111111111111111111', originGuildId: '111111111111111111', type: 'BAN', status: 'RESOLVED', createdAt: new Date(T0) });

    await processScheduledSanctions(fakeClient());

    expect(unban).toHaveBeenCalledTimes(1);
    expect(tempBan.status).toBe('RESOLVED');
  });

  test("le tempban d'un serveur que ce processus ne voit pas reste intact", async () => {
    const ailleurs = tempBanEchu('111111111111111111');

    await processScheduledSanctions(fakeClient());

    expect(ailleurs.status).toBe('ACTIVE');
    expect(unban).not.toHaveBeenCalled();
  });
});

describe('serveur momentanément indisponible', () => {
  test('ses sanctions attendent son retour', async () => {
    const tempBan = seed({
      type: 'TEMP_BAN',
      status: 'ACTIVE',
      createdAt: new Date(T0 - 3 * HOUR_MS),
      expiresAt: new Date(T0 - 60_000),
    });

    await processScheduledSanctions(fakeClient(false));
    expect(tempBan.status).toBe('ACTIVE');

    await processScheduledSanctions(fakeClient());
    expect(tempBan.status).toBe('RESOLVED');
  });
});

describe('renouvellement des timeouts longs', () => {
  const timeoutARenouveler = () => seed({
    type: 'TIMEOUT',
    status: 'ACTIVE',
    createdAt: new Date(T0 - 27 * 24 * HOUR_MS),
    expiresAt: new Date(T0 + 24 * HOUR_MS),
    // La tranche posée court encore trente secondes.
    nextActionAt: new Date(T0 - 30_000),
  });

  test('une panne en lisant le membre ne vaut pas départ : le timeout se renouvelle ensuite', async () => {
    const sanction = timeoutARenouveler();
    const timeout = mock(async () => undefined);
    fetchMember.mockImplementationOnce(async () => { throw erreurDiscord(0, 502); });
    await processScheduledSanctions(fakeClient());
    expect(sanction.status).toBe('ACTIVE');

    fetchMember.mockImplementationOnce(async () => ({ timeout, isCommunicationDisabled: () => true }));
    await processScheduledSanctions(fakeClient());
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(sanction.nextActionAt!.getTime()).toBeGreaterThan(T0);
  });

  test("une exclusion levée à la main sans que le bot l'ait su ne se repose pas", async () => {
    const sanction = timeoutARenouveler();
    const timeout = mock(async () => undefined);
    fetchMember.mockImplementationOnce(async () => ({ timeout, isCommunicationDisabled: () => false }));

    await processScheduledSanctions(fakeClient());

    expect(timeout).not.toHaveBeenCalled();
    expect(sanction.status).toBe('RESOLVED');
  });

  test('après une panne du bot, une tranche déjà échue se repose', async () => {
    const sanction = seed({
      type: 'TIMEOUT',
      status: 'ACTIVE',
      createdAt: new Date(T0 - 40 * 24 * HOUR_MS),
      expiresAt: new Date(T0 + 24 * HOUR_MS),
      nextActionAt: new Date(T0 - 10 * 24 * HOUR_MS),
    });
    const timeout = mock(async () => undefined);
    fetchMember.mockImplementationOnce(async () => ({ timeout, isCommunicationDisabled: () => false }));

    await processScheduledSanctions(fakeClient());

    expect(timeout).toHaveBeenCalledTimes(1);
    expect(sanction.status).toBe('ACTIVE');
  });

  test('un membre parti met fin au renouvellement', async () => {
    const sanction = timeoutARenouveler();
    fetchMember.mockImplementationOnce(async () => { throw erreurDiscord(10007, 404); });

    await processScheduledSanctions(fakeClient());

    expect(sanction.status).toBe('FAILED');
  });
});

describe("propagation d'une sanction aux autres serveurs", () => {
  test('le champ Source nomme le serveur où la sanction a été prise', async () => {
    const send = mock(async (_message: { embeds: EmbedBuilder[] }) => undefined);
    const client = {
      guilds: {
        cache: new Map([
          [GUILD_ID, { id: GUILD_ID, name: 'Serveur source' }],
          ['destination', { id: 'destination', name: 'Serveur destinataire', channels: { cache: new Map([['alertes', { send }]]) } }],
        ]),
      },
    } as unknown as Client;

    await registerBanSanction({ guildId: GUILD_ID, target: TARGET, moderator: MODERATOR, reason: 'raid', client });
    // La propagation part sans être attendue.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const fields = send.mock.calls[0][0].embeds[0].toJSON().fields;
    expect(fields?.find((field) => field.name === 'Source')?.value).toBe('Serveur source');
  });
});
