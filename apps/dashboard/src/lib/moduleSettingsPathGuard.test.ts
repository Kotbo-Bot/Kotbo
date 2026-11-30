import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULE_REGISTRY } from '@kotbo/contracts';

/**
 * Garde-fou du bouton « Configurer » du catalogue des modules (issue #819).
 * Il mène au premier chemin que le registre déclare pour le module
 * (`paths[0]`, renvoyé comme `settingsPath` par l'API). Code Police déclarait
 * `/code-police`, une page qui n'a jamais existé : le bouton menait à une 404.
 * QUAND IL TOMBE : donner au module le chemin de la page qui porte ses réglages,
 * ou ne lui déclarer aucun chemin s'il n'en a pas (le bouton disparaît alors).
 */
const app = readFileSync(join(import.meta.dir, '../App.svelte'), 'utf8');
const routes = new Set([...app.matchAll(/path="([^"]+)"/g)].map((match) => match[1]));
// Lu dans la source : importer config/pages chargerait les traductions compilées.
const pages = readFileSync(join(import.meta.dir, 'config/pages.ts'), 'utf8');
const redirectTables = ['SECURITY_LEGACY_REDIRECTS', 'MERGED_PAGE_REDIRECTS'].map((name) => {
  const start = pages.indexOf(`export const ${name}`);
  return pages.slice(start, pages.indexOf('};', start));
});
const redirects = new Set(redirectTables.flatMap((table) => [...table.matchAll(/'(\/[^']+)':\s*'/g)].map((match) => match[1])));

/** Route exacte, page à onglets (`/x/*`), redirection connue, ou onglet d'une page parente. */
function isServed(path: string): boolean {
  if (path === '/' || routes.has(path) || routes.has(`${path}/*`) || redirects.has(path)) return true;
  return [...routes].some((route) => route.endsWith('/*') && route !== '/*' && path.startsWith(route.slice(0, -1)));
}

describe('bouton « Configurer » du catalogue des modules', () => {
  test('mène à une page qui existe pour chaque module', () => {
    const dead = MODULE_REGISTRY
      .filter((mod) => mod.paths?.[0] && !isServed(mod.paths[0]))
      .map((mod) => `${mod.key} -> ${mod.paths![0]}`);
    expect(dead).toEqual([]);
  });
});
