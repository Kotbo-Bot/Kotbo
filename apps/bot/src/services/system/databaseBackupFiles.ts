import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { readdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

interface BackupStorage {
  list(directory: string): Promise<string[]>;
  inspect(file: string): Promise<{ mtimeMs: number }>;
  remove(file: string): Promise<void>;
}

const disk: BackupStorage = { list: readdir, inspect: stat, remove: unlink };

/** Les compteurs sont agrégés pour ne pas journaliser de chemins. */
export async function pruneDatabaseBackups(directory: string, cutoff: number, storage = disk) {
  const result = { removed: 0, missing: 0, listFailed: 0, inspectFailed: 0, removeFailed: 0 };
  let entries: string[];
  try {
    entries = await storage.list(directory);
  } catch {
    result.listFailed++;
    return result;
  }

  for (const entry of entries) {
    if (!entry.startsWith('kotbo_backup_')) continue;
    const file = path.join(directory, entry);
    let operation: 'inspectFailed' | 'removeFailed' = 'inspectFailed';
    try {
      const info = await storage.inspect(file);
      if (info.mtimeMs >= cutoff) continue;
      operation = 'removeFailed';
      await storage.remove(file);
      result.removed++;
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') result.missing++;
      else result[operation]++;
    }
  }
  return result;
}

/** Le fichier final n'apparaît qu'après la fermeture du gzip et le succès de pg_dump. */
export async function publishDatabaseBackup(
  directory: string,
  dump: { stdout: ReadableStream<Uint8Array>; exited: Promise<number>; kill(): void },
): Promise<string> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = path.join(directory, `kotbo_backup_${timestamp}_${randomUUID()}.sql.gz`);
  const temporary = `${output}.part`;
  let finished = false;
  try {
    const [, code] = await Promise.all([
      pipeline(dump.stdout, createGzip(), createWriteStream(temporary, { flags: 'wx', mode: 0o600 })),
      dump.exited,
    ]);
    finished = true;
    if (code !== 0) throw new Error(`pg_dump a échoué (code ${code})`);
    await rename(temporary, output);
    return output;
  } catch (error) {
    // Une erreur d'écriture peut survenir pendant que pg_dump produit encore des données.
    try {
      if (!finished) dump.kill();
    } finally {
      await unlink(temporary).catch(() => undefined);
    }
    throw error;
  }
}
