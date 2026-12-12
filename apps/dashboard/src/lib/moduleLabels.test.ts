import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULE_REGISTRY } from '@kotbo/contracts';

/**
 * Chaque module du registre a son nom et sa description dans les deux langues. Sans eux,
 * `moduleName` retombe sur le texte français du registre, y compris pour un lecteur anglais.
 */
const MESSAGES = join(import.meta.dir, '..', '..', 'messages');
const read = (locale: string) => JSON.parse(readFileSync(join(MESSAGES, `${locale}.json`), 'utf-8')) as Record<string, string>;

describe('libellés des modules', () => {
  for (const locale of ['fr', 'en']) {
    test(`chaque module a son nom et sa description (${locale})`, () => {
      const messages = read(locale);
      const missing = MODULE_REGISTRY.flatMap((module) =>
        [`mod_${module.key}_name`, `mod_${module.key}_desc`].filter((key) => !messages[key]));
      expect(missing).toEqual([]);
    });
  }
});
