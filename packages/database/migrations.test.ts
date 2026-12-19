import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const dir = path.join(import.meta.dir, 'prisma/migrations');

// La table du modèle Guild s'appelle "guilds" (@@map) : viser "Guild" bloque tout le déploiement.
// Les migrations antérieures à septembre 2026 sont déjà passées ou réparées.
test('aucune migration ne vise la table "Guild"', () => {
  const fautives = readdirSync(dir).filter((name) => {
    const file = path.join(dir, name, 'migration.sql');
    if (name < '20260901' || !existsSync(file)) return false;
    return /"Guild"/.test(readFileSync(file, 'utf8').replace(/--.*/g, ''));
  });
  expect(fautives).toEqual([]);
});
