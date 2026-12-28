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

// Le rattrapage au lancement s'arrête à la première migration sans ce marqueur :
// une seule oubliée laisse toutes les suivantes non appliquées en production.
test('toute migration depuis le rattrapage au lancement est marquée rejouable', () => {
  const fautives = readdirSync(dir).filter((name) => {
    const file = path.join(dir, name, 'migration.sql');
    if (name < '20270216' || !existsSync(file)) return false;
    return !readFileSync(file, 'utf8').trimStart().startsWith('-- Rejouable.');
  });
  expect(fautives).toEqual([]);
});

// Un seul fichier hors UTF-8 fait planter le moteur de schéma, et la CLI sort
// quand même en code 0 : `migrate deploy` n'applique alors plus rien, sans bruit.
test('le schéma et les migrations sont en UTF-8', () => {
  const root = path.join(import.meta.dir, 'prisma');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const fautifs = (readdirSync(root, { recursive: true }) as string[]).filter((name) => {
    if (!/\.(prisma|sql)$/.test(name)) return false;
    try {
      decoder.decode(readFileSync(path.join(root, name)));
      return false;
    } catch {
      return true;
    }
  });
  expect(fautifs).toEqual([]);
});

// Un modèle renommé par @@map n'existe en base que sous son nom de table.
test('aucune migration ne vise un nom de modèle renommé par @@map', () => {
  const root = path.join(import.meta.dir, 'prisma');
  const renommes = new Set<string>();
  for (const file of readdirSync(root).filter((f) => f.endsWith('.prisma'))) {
    for (const [, model, body] of readFileSync(path.join(root, file), 'utf8').matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
      const table = body.match(/@@map\("([^"]+)"\)/)?.[1];
      if (table && table !== model) renommes.add(model);
    }
  }
  const fautives = readdirSync(dir).filter((name) => {
    const file = path.join(dir, name, 'migration.sql');
    if (name < '20270216' || !existsSync(file)) return false;
    const sql = readFileSync(file, 'utf8').replace(/--.*/g, '');
    const cibles = sql.matchAll(/\b(?:TABLE(?: IF (?:NOT )?EXISTS)?|REFERENCES|INTO|UPDATE|FROM|ON)\s+(?:ONLY\s+)?"(\w+)"/g);
    return [...cibles].some(([, cible]) => renommes.has(cible));
  });
  expect(fautives).toEqual([]);
});
