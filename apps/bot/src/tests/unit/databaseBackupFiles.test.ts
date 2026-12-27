import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { pruneDatabaseBackups, publishDatabaseBackup } from '../../services/system/databaseBackupFiles.js';

describe('purge des sauvegardes PostgreSQL', () => {
  for (const failures of [0, 1, 2]) {
    test(`deux fichiers expirés, ${failures} échec(s) de suppression`, async () => {
      const attempted: string[] = [];
      const result = await pruneDatabaseBackups('backups', 100, {
        list: async () => ['kotbo_backup_1', 'kotbo_backup_2', 'kotbo_backup_3', 'kotbo_backup_4', 'autre'],
        inspect: async (file) => ({ mtimeMs: file.endsWith('3') ? 100 : file.endsWith('4') ? 101 : 0 }),
        remove: async (file) => {
          attempted.push(path.basename(file));
          if (attempted.length <= failures) throw new Error('suppression impossible');
        },
      });
      expect(attempted).toEqual(['kotbo_backup_1', 'kotbo_backup_2']);
      expect(result).toEqual({
        removed: 2 - failures, removeFailed: failures, inspectFailed: 0, missing: 0, listFailed: 0,
      });
    });
  }

  test('un dossier illisible est signalé', async () => {
    const result = await pruneDatabaseBackups('backups', 100, {
      list: async () => { throw new Error('lecture impossible'); },
      inspect: async () => ({ mtimeMs: 0 }),
      remove: async () => undefined,
    });
    expect(result.listFailed).toBe(1);
    expect(result.removed).toBe(0);
  });

  test('distingue fichier disparu et inspection impossible, puis poursuit la purge', async () => {
    const result = await pruneDatabaseBackups('backups', 100, {
      list: async () => ['kotbo_backup_a', 'kotbo_backup_b', 'kotbo_backup_c'],
      inspect: async (file) => {
        if (file.endsWith('a')) throw new Error('inspection impossible');
        return { mtimeMs: 0 };
      },
      remove: async (file) => {
        if (file.endsWith('b')) throw Object.assign(new Error(), { code: 'ENOENT' });
      },
    });
    expect(result).toEqual({ removed: 1, missing: 1, listFailed: 0, inspectFailed: 1, removeFailed: 0 });
  });
});

describe('publication des sauvegardes PostgreSQL', () => {
  let directory: string | undefined;
  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  test('publie une archive lisible et privée', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'kotbo-test-'));
    const output = await publishDatabaseBackup(directory, {
      stdout: new Response('SELECT 1;').body!, exited: Promise.resolve(0), kill() {},
    });
    expect(await readdir(directory)).toEqual([path.basename(output)]);
    expect(output.endsWith('.sql.gz')).toBe(true);
    expect(gunzipSync(await readFile(output)).toString()).toBe('SELECT 1;');
    if (process.platform !== 'win32') expect((await stat(output)).mode & 0o077).toBe(0);
  });

  test('un flux complet avec un code de sortie non nul ne publie rien', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'kotbo-test-'));
    await expect(publishDatabaseBackup(directory, {
      stdout: new Response('incomplet').body!, exited: Promise.resolve(1), kill() {},
    })).rejects.toThrow('code 1');
    expect(await readdir(directory)).toEqual([]);
  });

  test('un flux interrompu arrête le producteur et nettoie le fichier temporaire', async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'kotbo-test-'));
    let killed = false;
    await expect(publishDatabaseBackup(directory, {
      stdout: new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error('interruption')); } }),
      exited: Promise.resolve(0),
      kill() { killed = true; },
    })).rejects.toThrow();
    expect(killed).toBe(true);
    expect(await readdir(directory)).toEqual([]);
  });
});
