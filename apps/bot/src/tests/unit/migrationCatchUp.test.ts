import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { planMigrationCatchUp } from '../../utils/migrationCatchUpPlan';

const replayable = (name: string) => ({ name, sql: `-- Rejouable.\nALTER TABLE "t" ADD COLUMN IF NOT EXISTS "${name}" TEXT;` });
const oneShot = (name: string) => ({ name, sql: `-- AlterTable\nALTER TABLE "t" ADD COLUMN "${name}" TEXT;` });

describe('rattrapage des migrations au lancement', () => {
  test('ne rejoue rien quand tout est dans l\'historique', () => {
    const plan = planMigrationCatchUp([replayable('a'), replayable('b')], new Set(['a', 'b']));
    expect(plan).toEqual({ replay: [], blockedBy: null });
  });

  test('rejoue les migrations absentes dans l\'ordre de leur nom', () => {
    const plan = planMigrationCatchUp([replayable('c'), replayable('a'), replayable('b')], new Set(['a']));
    expect(plan.replay.map((file) => file.name)).toEqual(['b', 'c']);
    expect(plan.blockedBy).toBeNull();
  });

  test('s\'arrête à la première migration absente qui n\'est pas rejouable', () => {
    const plan = planMigrationCatchUp([replayable('a'), oneShot('b'), replayable('c')], new Set());
    expect(plan.replay.map((file) => file.name)).toEqual(['a']);
    expect(plan.blockedBy).toBe('b');
  });

  test('une migration à usage unique déjà appliquée ne bloque pas la suite', () => {
    const plan = planMigrationCatchUp([oneShot('a'), replayable('b')], new Set(['a']));
    expect(plan.replay.map((file) => file.name)).toEqual(['b']);
  });

  // Une seule migration sans marqueur arrête le rattrapage de toutes les suivantes.
  test('toute migration depuis 20270225 est marquée rejouable', () => {
    const dir = join(import.meta.dir, '../../../../../packages/database/prisma/migrations');
    const files = readdirSync(dir)
      .filter((name) => /^\d{14}_/.test(name) && name >= '20270225090000')
      .map((name) => ({ name, sql: readFileSync(join(dir, name, 'migration.sql'), 'utf8') }));
    expect(planMigrationCatchUp(files, new Set()).blockedBy).toBeNull();
  });

  test('le marqueur doit ouvrir le fichier, pas apparaître plus bas', () => {
    const plan = planMigrationCatchUp([{ name: 'a', sql: '-- AlterTable\n-- Rejouable.\nSELECT 1;' }], new Set());
    expect(plan).toEqual({ replay: [], blockedBy: 'a' });
  });
});
