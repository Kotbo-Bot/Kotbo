import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Garde-fou de PublicTicketForm.svelte, lu dans la source (pas de harnais de rendu).
 * La description du formulaire est celle de l'embed Discord du ticket : passée en
 * texte brut à la carte, ses `**`, `>` et `<:emoji:id>` s'affichaient tels quels.
 * QUAND IL TOMBE : rendre `info.description` avec le composant `Markdown`, dans un `DiscordScope`.
 */
const source = readFileSync(join(import.meta.dir, '../pages/PublicTicketForm.svelte'), 'utf8');

describe('formulaire public de ticket', () => {
  test('la description est rendue en Markdown Discord', () => {
    expect(source).toMatch(/<Markdown content=\{info\.description\} \/>/);
    expect(source).toContain('<DiscordScope');
  });

  test("la description n'est jamais passée en texte brut à la carte", () => {
    expect(source).not.toMatch(/description=\{info\.description(?:\s*\|\||\})/);
  });
});
