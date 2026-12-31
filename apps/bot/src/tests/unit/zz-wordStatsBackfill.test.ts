/**
 * Nommé zz-* : bun exécute les fichiers par ordre alphabétique et mock.module
 * est global au process. Ce fichier mocke utils/logger, ce qui casserait
 * logger.test.ts s'il tournait avant lui.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

const guildId = '987654321098765432';

const prismaMock = {
  guild: {
    findUnique: mock(async () => ({
      analyticsEnabled: true,
      wordStatsEnabled: true,
      messageLoggingEnabled: true,
      wordStatsBackfillStatus: null,
    })),
    update: mock(async (_args?: unknown) => ({})),
    updateMany: mock(async (_args?: unknown) => ({ count: 1 })),
  },
  messageLog: {
    count: mock(async () => 0),
    findMany: mock(async (_args?: unknown) => [] as Array<{ id: string; content: string; createdAt: Date }>),
  },
  guildWordStat: {
    deleteMany: mock(async () => ({ count: 0 })),
  },
  $transaction: mock(async (run: (tx: unknown) => Promise<unknown>): Promise<unknown> => run(prismaMock)),
  $executeRawUnsafe: mock(async (_sql: string, ..._params: unknown[]) => 0),
  $executeRaw: mock(async () => 0),
};

const moduleMocks: Array<[string, () => Record<string, unknown>]> = [
  ['../../utils/db', () => ({ default: prismaMock, prisma: prismaMock, prismaRead: prismaMock })],
  ['../../utils/logger', () => ({
    logger: {
      info: mock(() => undefined), warn: mock(() => undefined),
      error: mock(() => undefined), debug: mock(() => undefined), success: mock(() => undefined),
    },
  })],
];

for (const [relativePath, factory] of moduleMocks) {
  mock.module(path.resolve(import.meta.dir, `${relativePath}.ts`), factory);
  mock.module(path.resolve(import.meta.dir, `${relativePath}.js`), factory);
}

const { startWordStatsBackfill } = await import('../../services/analytics/wordStatsBackfillService.js');

/** Laisse tourner la tâche de fond lancée en void. */
const settle = () => new Promise((r) => setTimeout(r, 30));

function setGuild(config: Record<string, unknown>) {
  prismaMock.guild.findUnique = mock(async () => ({ analyticsEnabled: true, ...config }) as never);
}

type FindArgs = {
  where: { id?: { gt?: string }; createdAt: { lt: Date }; isBot: boolean; guildId: string };
  orderBy: unknown;
  take?: number;
};
type BackfillStatus = { status: string; processedMessages?: number; error?: string };

/** Mots écrits, lus dans les paramètres de l'INSERT groupé : serveur, jour, mot, compte. */
function writtenWords(): Map<string, number> {
  const written = new Map<string, number>();
  for (const [, ...params] of prismaMock.$executeRawUnsafe.mock.calls) {
    for (let i = 0; i < params.length; i += 4) written.set(`${params[i + 1]} ${params[i + 2]}`, params[i + 3] as number);
  }
  return written;
}

/** Simule une table message_logs paginée par curseur d'id. */
function setMessages(messages: Array<{ id: string; content: string; createdAt: Date }>) {
  prismaMock.messageLog.count = mock(async () => messages.length);
  prismaMock.messageLog.findMany = mock(async (raw?: unknown) => {
    const args = raw as FindArgs | undefined;
    const after = args?.where?.id?.gt;
    return messages
      .filter((m) => (after ? m.id > after : true))
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, args?.take ?? 2000);
  });
}

beforeEach(() => {
  prismaMock.guild.update = mock(async () => ({}));
  prismaMock.guild.updateMany = mock(async () => ({ count: 1 }));
  prismaMock.$executeRawUnsafe = mock(async () => 0);
  prismaMock.guildWordStat.deleteMany = mock(async () => ({ count: 0 }));
  setMessages([]);
});

/** Dernier statut écrit : l'avancement passe par updateMany, le reste par update. */
function lastStatus(): BackfillStatus {
  const progress = prismaMock.guild.updateMany.mock.calls;
  const calls = progress.length > 0 ? progress : prismaMock.guild.update.mock.calls;
  const written = calls.at(-1)?.[0] as { data?: { wordStatsBackfillStatus?: BackfillStatus } } | undefined;
  return written?.data?.wordStatsBackfillStatus as BackfillStatus;
}

describe('startWordStatsBackfill - garde-fous', () => {
  test('ne fait rien si les stats de mots sont désactivées', async () => {
    setGuild({ wordStatsEnabled: false, messageLoggingEnabled: true, wordStatsBackfillStatus: null });

    await startWordStatsBackfill(guildId);
    await settle();

    expect(prismaMock.guild.update).not.toHaveBeenCalled();
  });

  test('marque SKIPPED sans journalisation : aucun historique à indexer', async () => {
    setGuild({ wordStatsEnabled: true, messageLoggingEnabled: false, wordStatsBackfillStatus: null });

    await startWordStatsBackfill(guildId);
    await settle();

    expect(lastStatus().status).toBe('SKIPPED');
    expect(prismaMock.messageLog.findMany).not.toHaveBeenCalled();
  });

  test('ne relance pas une indexation déjà terminée (protège du double comptage)', async () => {
    setGuild({
      wordStatsEnabled: true, messageLoggingEnabled: true,
      wordStatsBackfillStatus: { status: 'COMPLETED' },
    });

    await startWordStatsBackfill(guildId);
    await settle();

    expect(prismaMock.messageLog.findMany).not.toHaveBeenCalled();
  });

  test('ne fait rien si le serveur a coupé la collecte', async () => {
    setGuild({ analyticsEnabled: false, wordStatsEnabled: true, messageLoggingEnabled: true, wordStatsBackfillStatus: null });

    await startWordStatsBackfill(guildId);
    await settle();

    expect(prismaMock.guild.update).not.toHaveBeenCalled();
  });

  test('ne relance pas une indexation en cours', async () => {
    setGuild({ wordStatsEnabled: true, messageLoggingEnabled: true, wordStatsBackfillStatus: null });
    prismaMock.messageLog.count = mock(() => new Promise<number>((resolve) => setTimeout(() => resolve(0), 10)));

    await startWordStatsBackfill(guildId);
    await startWordStatsBackfill(guildId);
    await settle();

    expect(prismaMock.messageLog.count).toHaveBeenCalledTimes(1);
  });

  test('reprend au dernier lot écrit une indexation coupée par un arrêt', async () => {
    const cutoff = '2026-07-12T00:00:00.000Z';
    setGuild({
      wordStatsEnabled: true, messageLoggingEnabled: true,
      wordStatsBackfillStatus: { status: 'IN_PROGRESS', cutoff, cursor: 'a1', processedMessages: 1 },
    });
    setMessages([
      { id: 'a1', content: 'python', createdAt: new Date('2026-07-10T10:00:00Z') },
      { id: 'a2', content: 'discord', createdAt: new Date('2026-07-10T11:00:00Z') },
    ]);

    await startWordStatsBackfill(guildId);
    await settle();

    expect(prismaMock.guildWordStat.deleteMany).not.toHaveBeenCalled();
    expect((prismaMock.messageLog.findMany.mock.calls[0][0] as FindArgs).where.createdAt.lt.toISOString()).toBe(cutoff);
    expect([...writtenWords().keys()]).toEqual(['2026-07-10 discord']);
    expect(lastStatus().processedMessages).toBe(2);
  });

  test('force efface les compteurs existants avant de réindexer', async () => {
    setGuild({
      wordStatsEnabled: true, messageLoggingEnabled: true,
      wordStatsBackfillStatus: { status: 'COMPLETED' },
    });

    await startWordStatsBackfill(guildId, true);
    await settle();

    // Sans purge, la réindexation s'additionnerait aux compteurs déjà en place.
    expect(prismaMock.guildWordStat.deleteMany).toHaveBeenCalledWith({ where: { guildId } });
  });
});

describe('startWordStatsBackfill - indexation', () => {
  test('agrège les mots par jour depuis les messages stockés', async () => {
    setGuild({ wordStatsEnabled: true, messageLoggingEnabled: true, wordStatsBackfillStatus: null });
    setMessages([
      { id: 'a1', content: 'python python discord', createdAt: new Date('2026-07-10T10:00:00Z') },
      { id: 'a2', content: 'python typescript', createdAt: new Date('2026-07-10T18:00:00Z') },
      { id: 'a3', content: 'typescript', createdAt: new Date('2026-07-11T09:00:00Z') },
    ]);

    await startWordStatsBackfill(guildId);
    await settle();

    const written = writtenWords();

    // 3 occurrences de "python" le 10, réparties sur deux messages
    expect(written.get('2026-07-10 python')).toBe(3);
    expect(written.get('2026-07-10 discord')).toBe(1);
    expect(written.get('2026-07-10 typescript')).toBe(1);
    // Le 11 est bien un jour distinct
    expect(written.get('2026-07-11 typescript')).toBe(1);

    expect(lastStatus().status).toBe('COMPLETED');
    expect(lastStatus().processedMessages).toBe(3);
  });

  test('n’indexe que les messages antérieurs au cutoff - le tracker live gère le reste', async () => {
    setGuild({ wordStatsEnabled: true, messageLoggingEnabled: true, wordStatsBackfillStatus: null });
    setMessages([{ id: 'a1', content: 'python', createdAt: new Date('2026-07-10T10:00:00Z') }]);

    await startWordStatsBackfill(guildId);
    await settle();

    // La frontière createdAt < cutoff est ce qui empêche de compter deux fois
    // les messages que le tracker live traite déjà.
    const where = (prismaMock.messageLog.findMany.mock.calls[0][0] as FindArgs).where;
    expect(where.createdAt.lt).toBeInstanceOf(Date);
    expect(where.isBot).toBe(false);
    expect(where.guildId).toBe(guildId);
  });

  test('utilise un curseur sur id pour paginer sans sauter de message', async () => {
    setGuild({ wordStatsEnabled: true, messageLoggingEnabled: true, wordStatsBackfillStatus: null });
    setMessages([{ id: 'a1', content: 'python', createdAt: new Date('2026-07-10T10:00:00Z') }]);

    await startWordStatsBackfill(guildId);
    await settle();

    const args = prismaMock.messageLog.findMany.mock.calls[0][0] as FindArgs;
    expect(args.orderBy).toEqual({ id: 'asc' });
  });

  test('ignore les messages sans mot exploitable sans planter', async () => {
    setGuild({ wordStatsEnabled: true, messageLoggingEnabled: true, wordStatsBackfillStatus: null });
    setMessages([
      { id: 'a1', content: 'les et de', createdAt: new Date('2026-07-10T10:00:00Z') },
      { id: 'a2', content: 'https://example.com', createdAt: new Date('2026-07-10T11:00:00Z') },
    ]);

    await startWordStatsBackfill(guildId);
    await settle();

    expect(prismaMock.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(lastStatus().status).toBe('COMPLETED');
    expect(lastStatus().processedMessages).toBe(2);
  });

  test('marque FAILED si l’indexation casse', async () => {
    setGuild({ wordStatsEnabled: true, messageLoggingEnabled: true, wordStatsBackfillStatus: null });
    prismaMock.messageLog.count = mock(async () => { throw new Error('DB indisponible'); });

    await startWordStatsBackfill(guildId);
    await settle();

    expect(lastStatus().status).toBe('FAILED');
    expect(lastStatus().error).toContain('DB indisponible');
  });
});
