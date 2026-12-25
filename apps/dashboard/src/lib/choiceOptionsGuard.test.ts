import { expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `FilterPills` et `Segmented` identifient leurs options par `value`. Avec `id`,
 * comme pour `Tabs`, toutes les clés valent `undefined` et la page plante
 * (each_key_duplicate).
 * QUAND IL TOMBE : écrire `{ value: ..., label: ... }`.
 */
const SRC = join(import.meta.dir, '..');
const ID_OPTION = /<(?:FilterPills|Segmented)\b(?:(?!\/>)[\s\S])*?\boptions=\{\[\s*\{\s*id:/;

test('les options de FilterPills et Segmented sont identifiées par value', () => {
  expect('<FilterPills\n  options={[\n    { id: ').toMatch(ID_OPTION);
  const offenders = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.svelte'))
    .filter((file) => ID_OPTION.test(readFileSync(join(SRC, file), 'utf8')));
  expect(offenders).toEqual([]);
});
