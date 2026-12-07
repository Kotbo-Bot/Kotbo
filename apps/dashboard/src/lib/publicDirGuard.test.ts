import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');

describe('dossiers statiques', () => {
  // nginx essaie `$uri/` avant index.html : un dossier de public/ au nom d'une page renvoie 403.
  it("aucun dossier de public/ ne porte le nom d'une page", () => {
    const app = readFileSync(join(root, 'src', 'App.svelte'), 'utf8');
    const routes = new Set([...app.matchAll(/path="\/([A-Za-z0-9_-]+)/g)].map((m) => m[1]));
    expect(routes.has('wrapped')).toBe(true);

    const folders = readdirSync(join(root, 'public'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(folders.filter((name) => routes.has(name))).toEqual([]);
  });
});
