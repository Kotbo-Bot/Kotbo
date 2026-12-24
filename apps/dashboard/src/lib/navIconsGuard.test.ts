import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Garde-fou des icônes du menu. Une même icône sur plusieurs lignes du menu
 * (cinq boucliers, trois étoiles) empêche de retrouver une page d'un coup d'œil.
 * Les pages masquées (`hidden: true`) n'occupent pas de ligne : elles peuvent
 * reprendre l'icône de la page qui les porte.
 * QUAND IL TOMBE : choisir pour la nouvelle page une icône que le menu n'emploie pas encore.
 */
// Lu dans la source : importer config/pages chargerait les traductions compilées.
const source = readFileSync(join(import.meta.dir, 'config/pages.ts'), 'utf8');

const menuEntries = source
  .split('\n')
  .filter((line) => !line.trim().startsWith('//') && !/hidden:\s*true/.test(line))
  .flatMap((line) => {
    const icon = /icon:\s*"([^"]+)"/.exec(line)?.[1];
    const href = /href:\s*"([^"]+)"/.exec(line)?.[1];
    return icon && href ? [{ icon, href }] : [];
  });

describe('icônes du menu', () => {
  test('la lecture de la source trouve bien les entrées du menu', () => {
    expect(menuEntries.length).toBeGreaterThan(40);
  });

  test('chaque ligne visible du menu a sa propre icône', () => {
    const hrefsByIcon = new Map<string, string[]>();
    for (const { icon, href } of menuEntries) {
      hrefsByIcon.set(icon, [...(hrefsByIcon.get(icon) ?? []), href]);
    }
    const shared = [...hrefsByIcon]
      .filter(([, hrefs]) => hrefs.length > 1)
      .map(([icon, hrefs]) => `${icon}: ${hrefs.join(', ')}`);
    expect(shared).toEqual([]);
  });
});
