import { beforeEach, describe, expect, test, mock } from 'bun:test';
import path from 'node:path';
import type { Guild } from 'discord.js';
import { completeModuleMock } from '../helpers/moduleMock.js';

type Row = { id: string; name: string; createdByUsername: string; createdAt: number };
let rows: Row[] = [];
let limit = Infinity;

const match = (where: { createdByUsername?: string }) =>
  rows.filter((r) => !where.createdByUsername || r.createdByUsername === where.createdByUsername);
const mockDb = {
  serverBackup: {
    count: async ({ where }: { where: object }) => match(where).length,
    findFirst: async ({ where }: { where: object }) => match(where).sort((a, b) => a.createdAt - b.createdAt)[0] ?? null,
    findMany: async ({ where, skip }: { where: object; skip: number }) => match(where).sort((a, b) => b.createdAt - a.createdAt).slice(skip),
    delete: async ({ where }: { where: { id: string } }) => { rows = rows.filter((r) => r.id !== where.id); },
  },
};
const row = (id: string, createdByUsername: string, createdAt: number): Row => ({ id, name: id, createdByUsername, createdAt });
const createBackup = mock(async () => {
  const created = row('new', 'Kotbo Auto Backup', 100);
  rows.push(created);
  return created;
});

const system = path.resolve(import.meta.dir, '../../services/system');
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
  mock.module(path.join(system, `backupService.${ext}`), () => completeModuleMock(path.join(system, 'backupService.ts'), { createBackup }));
  mock.module(path.join(system, `freeQuota.${ext}`), () => completeModuleMock(path.join(system, 'freeQuota.ts'), {
    isAtFreeQuota: async (_guildId: string, _key: string, count: () => Promise<number>) => (await count()) >= limit,
  }));
}

const { performAutoBackup } = await import('../../services/system/autoBackupService.js');
const guild = { id: '900000000000000001', name: 'Test', client: { user: { id: '1' } } } as unknown as Guild;
const ids = () => rows.map((r) => r.id).sort();

describe('performAutoBackup', () => {
  beforeEach(() => { rows = []; limit = Infinity; createBackup.mockClear(); });

  test('garde les 3 dernières automatiques et toutes les manuelles', async () => {
    rows = [1, 2, 3].map((n) => row(`auto${n}`, 'Kotbo Auto Backup', n)).concat(row('manuel', 'Admin', 0));
    await performAutoBackup(guild);
    expect(ids()).toEqual(['auto2', 'auto3', 'manuel', 'new']);
  });

  test('au plafond Gratuit, remplace la plus ancienne automatique', async () => {
    limit = 2;
    rows = [row('manuel', 'Admin', 0), row('auto1', 'Kotbo Auto Backup', 1)];
    await performAutoBackup(guild);
    expect(ids()).toEqual(['manuel', 'new']);
  });

  test('plafond rempli de manuelles ou dépassé : rien n’est supprimé ni créé', async () => {
    limit = 2;
    for (const initial of [
      [row('a', 'Admin', 0), row('b', 'Admin', 1)],
      [row('a', 'Admin', 0), row('b', 'Admin', 1), row('auto1', 'Kotbo Auto Backup', 2)],
    ]) {
      rows = [...initial];
      await performAutoBackup(guild);
      expect(rows).toEqual(initial);
    }
    expect(createBackup).not.toHaveBeenCalled();
  });
});
