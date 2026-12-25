import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { effectiveTagAutoRole } from './tagAutoRole';

describe('effectiveTagAutoRole', () => {
  const off = { tagAutoRoleEnabled: false, tagAutoRoleId: null };

  test('garde le réglage de la page sans rôle actif côté Shield', () => {
    expect(effectiveTagAutoRole(off, null)).toEqual(off);
    expect(effectiveTagAutoRole(off, { tagRoleEnabled: false, tagRoleId: 'shield' })).toEqual(off);
    expect(effectiveTagAutoRole(off, { tagRoleEnabled: true, tagRoleId: null })).toEqual(off);
  });

  test('un réglage actif sur la page prime sur celui de Shield', () => {
    const on = { tagAutoRoleEnabled: true, tagAutoRoleId: 'page' };
    expect(effectiveTagAutoRole(on, { tagRoleEnabled: true, tagRoleId: 'shield' })).toEqual(on);
  });

  test('reprend le rôle que Shield attribue réellement, même si la page en garde un ancien', () => {
    const shield = { tagRoleEnabled: true, tagRoleId: 'shield' };
    const expected = { tagAutoRoleEnabled: true, tagAutoRoleId: 'shield' };
    expect(effectiveTagAutoRole(off, shield)).toEqual(expected);
    expect(effectiveTagAutoRole({ ...off, tagAutoRoleId: 'ancien' }, shield)).toEqual(expected);
  });
});

/**
 * Ouvrir « Bienvenue et départs » ne doit pas afficher la barre d'enregistrement (#952).
 * QUAND IL TOMBE : poser `config` et `savedConfig` ensemble, sans `await` entre
 * les deux ni retouche de `config` ensuite.
 */
test('le chargement de la page ne laisse aucune modification en attente', () => {
  const source = readFileSync(join(import.meta.dir, '../pages/Announcement.svelte'), 'utf8');
  const start = source.indexOf('const res = await fetchWelcomeConfig();');
  const load = source.slice(start, source.indexOf('} catch (err)', start));
  expect(start).toBeGreaterThan(-1);
  expect(load).toMatch(/config = loaded;\s+savedConfig = \{ \.\.\.loaded \};/);
  expect(load).not.toMatch(/\bconfig\.\w+ = /);
});
