import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Un seul de ces imports ramènerait tout le dashboard sur la page de connexion.
const HEAVY = /from '[./]*(?:lib\/)?(?:i18n|api|stores\/auth\.svelte)'/;
const LOGIN_FILES = ['loginPage.ts', 'pages/Login.svelte', 'lib/components/PrivacyNotice.svelte', 'lib/stores/branding.svelte.ts', 'lib/api/publicFetch.ts'];

describe('poids de la page de connexion', () => {
  it.each(LOGIN_FILES)('%s n’importe rien de lourd', (file) => {
    expect(readFileSync(join(import.meta.dir, '..', file), 'utf8')).not.toMatch(HEAVY);
  });
});
