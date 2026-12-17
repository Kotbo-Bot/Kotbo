/**
 * Rattrapage des migrations rejouables au lancement du bot.
 *
 * L'image lance `prisma migrate deploy` avant le bot, mais un hébergeur qui
 * démarre le conteneur avec sa propre commande saute cette étape : le code lit
 * alors des colonnes absentes, et une seule suffit à faire échouer l'état du
 * serveur (le dashboard croit l'administrateur sans droits). Les migrations
 * marquées « Rejouable. » sont rejouées ici, dans l'ordre, une fois avant les
 * shards. L'historique Prisma n'est pas modifié : le prochain `migrate deploy`
 * les repassera sans effet.
 */
import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import prisma from './db.js';
import { errorMessage } from './errors.js';
import { logger } from './logger.js';
import { planMigrationCatchUp, type MigrationFile } from './migrationCatchUpPlan.js';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../packages/database/prisma/migrations');

function readMigrationFiles(): MigrationFile[] {
  return readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      try {
        return [{ name: entry.name, sql: readFileSync(path.join(MIGRATIONS_DIR, entry.name, 'migration.sql'), 'utf8') }];
      } catch {
        return [];
      }
    });
}

export async function catchUpReplayableMigrations(): Promise<void> {
  let applied: Set<string>;
  let files: MigrationFile[];
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ migration_name: string }>>(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );
    applied = new Set(rows.map((row) => row.migration_name));
    files = readMigrationFiles();
  } catch (err) {
    logger.warn('Migrations', `Rattrapage ignoré : historique ou dossier des migrations illisible (${errorMessage(err)}).`);
    return;
  }
  // Base neuve : c'est à `prisma migrate deploy` de poser le schéma.
  if (applied.size === 0) return;

  const { replay, blockedBy } = planMigrationCatchUp(files, applied);
  if (replay.length > 0) {
    logger.warn('Migrations', `${replay.length} migration(s) absente(s) de la base, \`prisma migrate deploy\` n'a pas tourné : rattrapage.`);
  }
  for (const file of replay) {
    try {
      await prisma.$executeRawUnsafe(file.sql);
      logger.info('Migrations', `${file.name} rejouée.`);
    } catch (err) {
      // Les suivantes peuvent dépendre de celle-ci.
      logger.error('Migrations', `${file.name} n'a pas pu être rejouée, rattrapage arrêté : ${errorMessage(err)}`);
      return;
    }
  }
  if (blockedBy) {
    logger.error('Migrations', `${blockedBy} manque et n'est pas rejouable : lancer \`prisma migrate deploy\` sur cette base.`);
  }
}
