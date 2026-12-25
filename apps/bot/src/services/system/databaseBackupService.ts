import cron from 'node-cron';
import { mkdir, stat } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { pruneDatabaseBackups, publishDatabaseBackup } from './databaseBackupFiles.js';
import { logger } from '../../utils/logger';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Configuration du backup de la base de données
const DATABASE_BACKUP_ENABLED = true;
const DATABASE_BACKUP_TIME = '02:00'; // 2h du matin
const DATABASE_BACKUP_TIMEZONE = 'Europe/Paris';
const RETENTION_DAYS = 7; // Garder les backups pendant 7 jours

const BACKUP_DIR = path.join(__dirname, '../../../../../backups/database');

let backupTask: cron.ScheduledTask | null = null;

function findPgDump(): string {
  // pg_dump installé via `apk add postgresql-client` dans DockerfileBot
  return process.env.PG_DUMP_PATH || 'pg_dump';
}

/**
 * Effectue un backup de la base de données PostgreSQL via pg_dump,
 * compressé directement en gzip (pas de dépendance à un binaire gzip externe).
 */
export async function performDatabaseBackup(): Promise<string> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL non défini, impossible de faire le backup.');
  }

  logger.info('DatabaseBackup', 'Début du backup de la base de données PostgreSQL...');

  await mkdir(BACKUP_DIR, { recursive: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'EEXIST') throw err;
  });

  const pgDump = findPgDump();

  const child = Bun.spawn([pgDump, connectionString, '--format=plain', '--no-owner', '--no-acl'], {
    stdout: 'pipe',
    // Les diagnostics bruts peuvent inclure des informations de connexion.
    stderr: 'ignore',
  });
  const outputFile = await publishDatabaseBackup(BACKUP_DIR, child);

  const size = (await stat(outputFile)).size;
  logger.info(
    'DatabaseBackup',
    `Backup terminé: ${path.basename(outputFile)} (${(size / 1024 / 1024).toFixed(2)} MB)`,
  );

  const cutoff = Date.now() - RETENTION_DAYS * 86_400_000;
  const { removed, listFailed, inspectFailed, removeFailed } = await pruneDatabaseBackups(BACKUP_DIR, cutoff);
  if (listFailed || inspectFailed || removeFailed) {
    logger.warn(
      'DatabaseBackup',
      `Purge incomplète (échecs de lecture du dossier=${listFailed}, inspection=${inspectFailed}, suppression=${removeFailed})`,
    );
  }
  if (removed > 0) {
    logger.debug('DatabaseBackup', `${removed} ancien(s) backup(s) supprimé(s) (> ${RETENTION_DAYS}j)`);
  }

  return outputFile;
}

/**
 * Initialise le système de backup automatique de la base de données
 */
export function initializeDatabaseBackup(): void {
  if (!DATABASE_BACKUP_ENABLED) {
    logger.warn('DatabaseBackup', 'Backup de la base de données désactivé');
    return;
  }

  if (backupTask) {
    backupTask.stop();
  }

  backupTask = cron.schedule(
    `0 ${DATABASE_BACKUP_TIME.split(':')[0]} * * *`, // Tous les jours à l'heure spécifiée
    async () => {
      try {
        await performDatabaseBackup();
      } catch (error) {
        logger.error('DatabaseBackup', 'Erreur lors du backup automatique de la base de données:', error);
      }
    },
    {
      timezone: DATABASE_BACKUP_TIMEZONE,
    },
  );

  logger.info(
    'DatabaseBackup',
    `Backup automatique de la base de données initialisé à ${DATABASE_BACKUP_TIME} (${DATABASE_BACKUP_TIMEZONE})`,
  );
}

/**
 * Arrête le backup automatique de la base de données
 */
export function stopDatabaseBackup(): void {
  if (backupTask) {
    backupTask.stop();
    backupTask = null;
    logger.info('DatabaseBackup', 'Backup automatique de la base de données arrêté');
  }
}

/**
 * Effectue un backup manuel de la base de données
 */
export async function manualDatabaseBackup(): Promise<string> {
  logger.info('DatabaseBackup', 'Backup manuel de la base de données...');
  const filePath = await performDatabaseBackup();
  return `Backup de la base de données terminé avec succès: ${path.basename(filePath)}`;
}
