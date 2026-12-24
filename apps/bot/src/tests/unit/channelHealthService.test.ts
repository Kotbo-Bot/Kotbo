// En mode AUTO, l'alerte d'un split ou d'un archivage naît APPLIED : l'analyse
// suivante ne doit ni rejouer l'action ni réarchiver le salon. Un salon archivé
// par Kotbo se restaure tel qu'il était avant l'archivage. Le récap part le
// jour choisi, et « Appliquer » une alerte fait vraiment l'action.
import { afterEach, beforeEach, describe, expect, mock, setSystemTime, test } from 'bun:test';
import path from 'node:path';
import { ChannelType, Collection, type Client } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

const GUILD_ID = '987654321098765432';
const GENERAL_CATEGORY_ID = '100000000000000001';
const ARCHIVE_CATEGORY_ID = '100000000000000002';
const DEAD_CHANNEL_ID = '200000000000000001';
const BUSY_CHANNEL_ID = '200000000000000002';

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-11-20T03:00:00.000Z').getTime();

type ConfigRow = Record<string, unknown> & { guildId: string; analysisPeriodDays: number; archiveCategoryId: string | null };
type StatRow = { guildId: string; channelId: string; dateKey: string; messagesCount: number; uniqueAuthors: number };
type AlertRow = Record<string, unknown> & { id: string; createdAt: Date };
type ArchiveRow = Record<string, unknown> & { guildId: string; channelId: string; restoredAt: Date | null };

let config: ConfigRow;
let stats: StatRow[] = [];
let alerts: AlertRow[] = [];
let archives: ArchiveRow[] = [];

function compare(field: unknown, op: string, bound: unknown): boolean {
  if (field === null || field === undefined) return false;
  const a = field instanceof Date ? field.getTime() : (field as number | string);
  const b = bound instanceof Date ? bound.getTime() : (bound as number | string);
  if (op === 'gt') return a > b;
  if (op === 'gte') return a >= b;
  if (op === 'lt') return a < b;
  return a <= b;
}

/** Sous-ensemble du filtre Prisma dont se sert l'analyse. */
function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') return (condition as Record<string, unknown>[]).some((clause) => matches(row, clause));
    const field = row[key];
    if (condition !== null && typeof condition === 'object' && !(condition instanceof Date)) {
      return Object.entries(condition).every(([op, bound]) => {
        if (op === 'in') return (bound as unknown[]).includes(field);
        if (op === 'not') return field !== bound;
        return compare(field, op, bound);
      });
    }
    return field === condition;
  });
}

const prismaMock = {
  channelHealthConfig: {
    findMany: mock(async () => (config.enabled ? [{ guildId: config.guildId }] : [])),
    findUnique: mock(async () => ({ ...config })),
  },
  channelDailyStat: {
    findMany: mock(async ({ where }: { where: Record<string, unknown> }) =>
      stats.filter((row) => matches(row, where)).sort((a, b) => a.dateKey.localeCompare(b.dateKey))),
  },
  guildHourlyStat: { findMany: mock(async () => []) },
  channelHealthAlert: {
    findFirst: mock(async ({ where }: { where: Record<string, unknown> }) =>
      alerts.find((row) => matches(row, where)) ?? null),
    create: mock(async ({ data }: { data: Record<string, unknown> }) => {
      const row: AlertRow = { id: `alerte-${alerts.length + 1}`, createdAt: new Date(), ...data };
      alerts.push(row);
      return row;
    }),
    updateMany: mock(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const rows = alerts.filter((row) => matches(row, where));
      for (const row of rows) Object.assign(row, data);
      return { count: rows.length };
    }),
  },
  channelHealthArchive: {
    findFirst: mock(async ({ where }: { where: Record<string, unknown> }) =>
      archives.find((row) => matches(row, where)) ?? null),
    findMany: mock(async ({ where }: { where: Record<string, unknown> }) =>
      archives.filter((row) => matches(row, where))),
    upsert: mock(async ({ where, create, update }: {
      where: { guildId_channelId: { guildId: string; channelId: string } };
      create: ArchiveRow;
      update: Record<string, unknown>;
    }) => {
      const key = where.guildId_channelId;
      const row = archives.find((archive) => archive.guildId === key.guildId && archive.channelId === key.channelId);
      if (row) return Object.assign(row, update);
      // Valeurs par défaut du schéma, comme le ferait Prisma.
      const created = { ...create, restoredAt: create.restoredAt ?? null, restoredBy: create.restoredBy ?? null };
      archives.push(created);
      return created;
    }),
    updateMany: mock(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const rows = archives.filter((row) => matches(row, where));
      for (const row of rows) Object.assign(row, data);
      return { count: rows.length };
    }),
    deleteMany: mock(async ({ where }: { where: Record<string, unknown> }) => {
      const before = archives.length;
      archives = archives.filter((row) => !matches(row, where));
      return { count: before - archives.length };
    }),
  },
  guild: { findUnique: mock(async () => ({ id: GUILD_ID, timezone: 'UTC' })) },
};

function mockerModule(relatif: string, overrides: Record<string, unknown>): void {
  const source = path.resolve(import.meta.dir, `${relatif}.ts`);
  for (const suffixe of ['.ts', '.js']) {
    mock.module(path.resolve(import.meta.dir, `${relatif}${suffixe}`), () => completeModuleMock(source, overrides));
  }
}

mockerModule('../../utils/db', { default: prismaMock, prisma: prismaMock, prismaRead: prismaMock });
mockerModule('../../services/core/moduleGate', { isModuleEnabled: mock(async () => true) });

const {
  analyzeGuildChannelHealth,
  runChannelHealthAnalysis,
  restoreArchivedChannel,
  applyHealthAlert,
} = await import('../../services/analytics/channelHealthService.js');

type FakeTextChannel = {
  id: string;
  name: string;
  type: ChannelType;
  parentId: string | null;
  parent: unknown;
  position: number;
  permissionOverwrites: { cache: Collection<string, unknown>; edit: ReturnType<typeof mock> };
  setParent: ReturnType<typeof mock>;
  edit: ReturnType<typeof mock>;
  setPosition: ReturnType<typeof mock>;
  send: ReturnType<typeof mock>;
};

let channels: Collection<string, unknown>;
let deadChannel: FakeTextChannel;
let busyChannel: FakeTextChannel;
let createdChannels: Array<Record<string, unknown>> = [];

function textChannel(id: string, name: string, parentId: string): FakeTextChannel {
  const channel: FakeTextChannel = {
    id,
    name,
    type: ChannelType.GuildText,
    parentId,
    parent: null,
    position: 0,
    permissionOverwrites: { cache: new Collection(), edit: mock(async () => undefined) },
    setParent: mock(async (categoryId: string) => {
      channel.parentId = categoryId;
      return channel;
    }),
    edit: mock(async (options: { parent?: string | null }) => {
      if (options.parent !== undefined) channel.parentId = options.parent;
      return channel;
    }),
    setPosition: mock(async (position: number) => {
      channel.position = position;
      return channel;
    }),
    send: mock(async () => ({})),
  };
  return channel;
}

const STAFF_ROLE_ID = '400000000000000001';
let roles: Collection<string, unknown>;

const guild = {
  id: GUILD_ID,
  roles: {
    everyone: { id: GUILD_ID },
    get cache() {
      return roles;
    },
  },
  channels: {
    get cache() {
      return channels;
    },
    create: mock(async (options: Record<string, unknown>) => {
      createdChannels.push(options);
      const created = textChannel(`300000000000000${createdChannels.length}`, String(options.name), GENERAL_CATEGORY_ID);
      channels.set(created.id, created);
      return created;
    }),
  },
};

const client = { guilds: { cache: new Collection([[GUILD_ID, guild]]) } } as unknown as Client;

function dateKey(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** Sept jours de statistiques pour un salon, la veille de T0 comprise. */
function week(channelId: string, messagesCount: number, uniqueAuthors: number): StatRow[] {
  return Array.from({ length: 7 }, (_, index) => ({
    guildId: GUILD_ID,
    channelId,
    dateKey: dateKey(T0 - (7 - index) * DAY_MS),
    messagesCount,
    uniqueAuthors,
  }));
}

/** Une ligne de statistiques par jour jusqu'à la veille de T0 : [messages, auteurs uniques]. */
function days(channelId: string, perDay: Array<[number, number]>): StatRow[] {
  return perDay.map(([messagesCount, uniqueAuthors], index) => ({
    guildId: GUILD_ID,
    channelId,
    dateKey: dateKey(T0 - (perDay.length - index) * DAY_MS),
    messagesCount,
    uniqueAuthors,
  }));
}

beforeEach(() => {
  setSystemTime(new Date(T0));
  config = {
    guildId: GUILD_ID,
    enabled: true,
    alertChannelId: null,
    splitMode: 'AUTO',
    archiveMode: 'AUTO',
    analysisPeriodDays: 14,
    overloadMsgPerHour: 120,
    overloadUniqueUsers: 20,
    underusedMsgPerDay: 5,
    underusedUniqueUsers: 3,
    deadMsgPerWeek: 2,
    excludedChannelIds: [],
    archiveCategoryId: ARCHIVE_CATEGORY_ID,
    splitNameTemplate: '{name}-{number}',
  };
  alerts = [];
  archives = [];
  createdChannels = [];
  roles = new Collection<string, unknown>([[GUILD_ID, { id: GUILD_ID }], [STAFF_ROLE_ID, { id: STAFF_ROLE_ID }]]);
  guild.channels.create.mockClear();
  deadChannel = textChannel(DEAD_CHANNEL_ID, 'vieux-salon', GENERAL_CATEGORY_ID);
  busyChannel = textChannel(BUSY_CHANNEL_ID, 'discussion', GENERAL_CATEGORY_ID);
  channels = new Collection<string, unknown>([
    [GENERAL_CATEGORY_ID, { id: GENERAL_CATEGORY_ID, name: 'Général', type: ChannelType.GuildCategory }],
    [ARCHIVE_CATEGORY_ID, { id: ARCHIVE_CATEGORY_ID, name: '📦 Archives', type: ChannelType.GuildCategory }],
    [DEAD_CHANNEL_ID, deadChannel],
    [BUSY_CHANNEL_ID, busyChannel],
  ]);
  stats = [];
});

afterEach(() => {
  setSystemTime();
});

describe('analyse nocturne en mode AUTO : une action par salon, pas une par nuit', () => {
  test('un salon mort archivé une nuit n\'est ni ré-archivé ni ré-annoncé la nuit suivante', async () => {
    stats = week(DEAD_CHANNEL_ID, 0, 0);

    await runChannelHealthAnalysis(client);
    expect(deadChannel.parentId).toBe(ARCHIVE_CATEGORY_ID);
    expect(deadChannel.send).toHaveBeenCalledTimes(1);

    setSystemTime(new Date(T0 + DAY_MS));
    await runChannelHealthAnalysis(client);

    expect(deadChannel.send).toHaveBeenCalledTimes(1);
    expect(alerts.filter((alert) => alert.channelId === DEAD_CHANNEL_ID)).toHaveLength(1);
  });

  test('un salon rangé dans la catégorie d\'archivage n\'est plus analysé', async () => {
    deadChannel.parentId = ARCHIVE_CATEGORY_ID;
    stats = [...week(DEAD_CHANNEL_ID, 0, 0), ...week(BUSY_CHANNEL_ID, 2_400, 30)];

    const summary = await analyzeGuildChannelHealth(client, GUILD_ID);

    expect(summary?.channels.map((report) => report.channelId)).toEqual([BUSY_CHANNEL_ID]);
    expect(summary?.dead).toHaveLength(0);
  });

  test('un salon surchargé splitté une nuit n\'est pas re-splitté la nuit suivante', async () => {
    stats = week(BUSY_CHANNEL_ID, 2_400, 30);

    await runChannelHealthAnalysis(client);
    expect(createdChannels).toHaveLength(1);
    expect(createdChannels[0].name).toBe('discussion-2');

    setSystemTime(new Date(T0 + DAY_MS));
    await runChannelHealthAnalysis(client);

    expect(createdChannels).toHaveLength(1);
    expect(alerts.filter((alert) => alert.channelId === BUSY_CHANNEL_ID)).toHaveLength(1);
  });

  test('passé une période d\'analyse, un split appliqué ne bloque plus un nouveau split', async () => {
    stats = week(BUSY_CHANNEL_ID, 2_400, 30);
    alerts = [{
      id: 'alerte-ancienne',
      guildId: GUILD_ID,
      channelId: BUSY_CHANNEL_ID,
      type: 'SPLIT_AUTO',
      status: 'APPLIED',
      createdAt: new Date(T0 - 15 * DAY_MS),
    }];

    await runChannelHealthAnalysis(client);

    expect(createdChannels).toHaveLength(1);
  });
});

describe('moyenne journalière d\'auteurs uniques', () => {
  test('deux jours au même nombre d\'auteurs comptent chacun dans la moyenne', async () => {
    // 12, 12 puis 6 auteurs, le jour sans message n'étant pas compté : 10 par jour, et non 9
    // sur les seules valeurs distinctes. C'est cette moyenne qui décide d'un split automatique.
    stats = days(BUSY_CHANNEL_ID, [[2_400, 12], [0, 0], [2_400, 12], [2_400, 6]]);
    config.overloadUniqueUsers = 10;

    const summary = await analyzeGuildChannelHealth(client, GUILD_ID);

    expect(summary?.channels[0]).toMatchObject({ uniqueUsersAvg: 10, status: 'OVERLOADED' });
  });
});

/** Un salon rangé dans « Général », lisible par tous, écrit seulement par le staff. */
function giveOriginalPlace(channel: FakeTextChannel): void {
  channel.position = 5;
  channel.permissionOverwrites.cache.set(GUILD_ID, { id: GUILD_ID, type: 0, allow: { bitfield: 0n }, deny: { bitfield: 2048n } });
  channel.permissionOverwrites.cache.set(STAFF_ROLE_ID, { id: STAFF_ROLE_ID, type: 0, allow: { bitfield: 2048n }, deny: { bitfield: 0n } });
}

describe('restauration d\'un salon archivé', () => {
  test('l\'archivage garde la catégorie, la place et les permissions d\'origine', async () => {
    giveOriginalPlace(deadChannel);
    stats = week(DEAD_CHANNEL_ID, 0, 0);

    await runChannelHealthAnalysis(client);

    expect(archives).toHaveLength(1);
    expect(archives[0]).toMatchObject({
      guildId: GUILD_ID,
      channelId: DEAD_CHANNEL_ID,
      channelName: 'vieux-salon',
      previousParentId: GENERAL_CATEGORY_ID,
      previousPosition: 5,
      restoredAt: null,
    });
    expect(archives[0].permissionOverwrites).toEqual([
      { id: GUILD_ID, type: 0, allow: '0', deny: '2048' },
      { id: STAFF_ROLE_ID, type: 0, allow: '2048', deny: '0' },
    ]);
  });

  test('restaurer remet le salon à sa place, avec ses permissions d\'avant', async () => {
    giveOriginalPlace(deadChannel);
    stats = week(DEAD_CHANNEL_ID, 0, 0);
    await runChannelHealthAnalysis(client);

    const result = await restoreArchivedChannel(client, GUILD_ID, DEAD_CHANNEL_ID, 'staff-1');

    expect(result).toBe('restored');
    expect(deadChannel.edit).toHaveBeenCalledTimes(1);
    expect(deadChannel.edit.mock.calls[0][0]).toMatchObject({
      parent: GENERAL_CATEGORY_ID,
      lockPermissions: false,
      permissionOverwrites: [
        { id: GUILD_ID, type: 0, allow: 0n, deny: 2048n },
        { id: STAFF_ROLE_ID, type: 0, allow: 2048n, deny: 0n },
      ],
    });
    expect(deadChannel.edit.mock.calls[0][0]).not.toHaveProperty('position');
    expect(deadChannel.setPosition.mock.calls[0][0]).toBe(5);
    expect(deadChannel.parentId).toBe(GENERAL_CATEGORY_ID);
    expect(deadChannel.send).toHaveBeenCalledTimes(2);
    expect(archives[0]).toMatchObject({ restoredBy: 'staff-1' });
    expect(archives[0].restoredAt).toBeInstanceOf(Date);
  });

  test('si sa catégorie d\'origine a disparu, le salon revient hors catégorie', async () => {
    stats = week(DEAD_CHANNEL_ID, 0, 0);
    await runChannelHealthAnalysis(client);
    channels.delete(GENERAL_CATEGORY_ID);

    expect(await restoreArchivedChannel(client, GUILD_ID, DEAD_CHANNEL_ID, 'staff-1')).toBe('restored');
    expect(deadChannel.edit.mock.calls[0][0]).toMatchObject({ parent: null });
  });

  test('un salon que Kotbo n\'a pas archivé, ou déjà restauré, ne se restaure pas', async () => {
    expect(await restoreArchivedChannel(client, GUILD_ID, BUSY_CHANNEL_ID, 'staff-1')).toBe('not_found');

    stats = week(DEAD_CHANNEL_ID, 0, 0);
    await runChannelHealthAnalysis(client);
    expect(await restoreArchivedChannel(client, '111111111111111111', DEAD_CHANNEL_ID, 'staff-1')).toBe('not_found');
    expect(await restoreArchivedChannel(client, GUILD_ID, DEAD_CHANNEL_ID, 'staff-1')).toBe('restored');
    expect(await restoreArchivedChannel(client, GUILD_ID, DEAD_CHANNEL_ID, 'staff-1')).toBe('not_found');
    expect(deadChannel.edit).toHaveBeenCalledTimes(1);
  });

  test('si Discord refuse le déplacement, le salon ne figure pas parmi les archivés', async () => {
    deadChannel.setParent.mockImplementationOnce(async () => {
      throw new Error('Missing Permissions');
    });
    stats = week(DEAD_CHANNEL_ID, 0, 0);

    await runChannelHealthAnalysis(client);

    expect(deadChannel.parentId).toBe(GENERAL_CATEGORY_ID);
    expect(archives).toHaveLength(0);
  });

  test('un salon supprimé depuis l\'archivage sort de la liste des archives', async () => {
    stats = week(DEAD_CHANNEL_ID, 0, 0);
    await runChannelHealthAnalysis(client);
    channels.delete(DEAD_CHANNEL_ID);

    expect(await restoreArchivedChannel(client, GUILD_ID, DEAD_CHANNEL_ID, 'staff-1')).toBe('channel_gone');
    expect(archives).toHaveLength(0);
  });

  test('un salon restauré n\'est pas réarchivé pendant une période d\'analyse', async () => {
    stats = week(DEAD_CHANNEL_ID, 0, 0);
    archives = [{
      guildId: GUILD_ID,
      channelId: DEAD_CHANNEL_ID,
      restoredAt: new Date(T0 - 3 * DAY_MS),
    }];

    await runChannelHealthAnalysis(client);

    expect(deadChannel.parentId).toBe(GENERAL_CATEGORY_ID);
    expect(alerts).toHaveLength(0);
  });

  test('passé une période d\'analyse après la restauration, le salon peut de nouveau être archivé', async () => {
    stats = week(DEAD_CHANNEL_ID, 0, 0);
    archives = [{
      guildId: GUILD_ID,
      channelId: DEAD_CHANNEL_ID,
      restoredAt: new Date(T0 - 15 * DAY_MS),
    }];

    await runChannelHealthAnalysis(client);

    expect(deadChannel.parentId).toBe(ARCHIVE_CATEGORY_ID);
    expect(archives[0].restoredAt).toBeNull();
  });
});

describe('récap hebdomadaire', () => {
  const ALERT_CHANNEL_ID = '200000000000000009';
  // T0 tombe un vendredi (5), le serveur est en UTC.
  const FRIDAY = 5;
  let alertChannel: FakeTextChannel;

  beforeEach(() => {
    alertChannel = textChannel(ALERT_CHANNEL_ID, 'alertes', GENERAL_CATEGORY_ID);
    channels.set(ALERT_CHANNEL_ID, alertChannel);
    config.alertChannelId = ALERT_CHANNEL_ID;
    config.archiveMode = 'NOTIFY';
    stats = week(DEAD_CHANNEL_ID, 0, 0);
  });

  test('il part le jour choisi', async () => {
    Object.assign(config, { weeklyDigestEnabled: true, weeklyDigestDay: FRIDAY });

    await runChannelHealthAnalysis(client);

    expect(alertChannel.send).toHaveBeenCalledTimes(1);
  });

  test('les autres jours, l\'analyse tourne sans récap', async () => {
    Object.assign(config, { weeklyDigestEnabled: true, weeklyDigestDay: 1 });

    await runChannelHealthAnalysis(client);

    expect(alertChannel.send).not.toHaveBeenCalled();
    expect(alerts).toHaveLength(1);
  });

  test('désactivé, il ne part jamais', async () => {
    Object.assign(config, { weeklyDigestEnabled: false, weeklyDigestDay: FRIDAY });

    await runChannelHealthAnalysis(client);

    expect(alertChannel.send).not.toHaveBeenCalled();
  });
});

describe('appliquer une alerte', () => {
  function pendingAlert(type: string, channelId: string): AlertRow {
    const row: AlertRow = {
      id: `alerte-${type}`,
      guildId: GUILD_ID,
      channelId,
      type,
      status: 'PENDING',
      createdAt: new Date(T0),
    };
    alerts.push(row);
    return row;
  }

  test('appliquer une suggestion d\'archivage archive le salon', async () => {
    const alert = pendingAlert('ARCHIVE_SUGGESTED', DEAD_CHANNEL_ID);

    expect(await applyHealthAlert(client, GUILD_ID, alert.id, 'staff-1')).toBe('applied');

    expect(deadChannel.parentId).toBe(ARCHIVE_CATEGORY_ID);
    expect(alert).toMatchObject({ status: 'APPLIED', resolvedBy: 'staff-1' });
    expect(alert.resolvedAt).toBeInstanceOf(Date);
  });

  test('appliquer une suggestion de découpage crée le salon et le retient', async () => {
    const alert = pendingAlert('SPLIT_SUGGESTED', BUSY_CHANNEL_ID);

    expect(await applyHealthAlert(client, GUILD_ID, alert.id, 'staff-1')).toBe('applied');

    expect(createdChannels).toHaveLength(1);
    expect(alert).toMatchObject({ status: 'APPLIED', resultChannelId: '3000000000000001' });
  });

  test('si l\'action échoue, l\'alerte reste à traiter', async () => {
    const alert = pendingAlert('ARCHIVE_SUGGESTED', DEAD_CHANNEL_ID);
    channels.delete(DEAD_CHANNEL_ID);

    expect(await applyHealthAlert(client, GUILD_ID, alert.id, 'staff-1')).toBe('failed');

    expect(alert).toMatchObject({ status: 'PENDING', resolvedBy: null, resolvedAt: null });
  });

  test('une alerte déjà traitée ne relance pas l\'action', async () => {
    const alert = pendingAlert('SPLIT_SUGGESTED', BUSY_CHANNEL_ID);

    await applyHealthAlert(client, GUILD_ID, alert.id, 'staff-1');
    expect(await applyHealthAlert(client, GUILD_ID, alert.id, 'staff-1')).toBe('not_pending');

    expect(createdChannels).toHaveLength(1);
  });

  test('l\'alerte d\'un autre serveur est introuvable', async () => {
    const alert = pendingAlert('ARCHIVE_SUGGESTED', DEAD_CHANNEL_ID);

    expect(await applyHealthAlert(client, '111111111111111111', alert.id, 'staff-1')).toBe('not_found');
    expect(deadChannel.parentId).toBe(GENERAL_CATEGORY_ID);
  });
});
