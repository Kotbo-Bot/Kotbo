import { describe, expect, test } from 'bun:test';
import { PermissionFlagsBits } from 'discord.js';
import { formatAuditChanges } from '../../events/auditLogRoutes';

const CHANGES = [
  { key: 'name', old: 'avant', new: 'apres' },
  { key: 'enabled', new: true },
  { key: 'topic', old: 'sujet' },
];

describe("modifications du journal d'audit", () => {
  test('en français sur un serveur français', () => {
    expect(formatAuditChanges(CHANGES, 'fr')).toBe('**Nom** : avant → apres\n**Activée** : Oui\n**Sujet** : ~~sujet~~');
  });

  test('en anglais sur un serveur anglais', () => {
    expect(formatAuditChanges(CHANGES, 'en')).toBe('**Name**: avant → apres\n**Enabled**: Yes\n**Topic**: ~~sujet~~');
  });

  test('une clé inconnue garde son nom, les permissions sont détaillées', () => {
    expect(formatAuditChanges([{ key: 'nouvelle_cle', new: 3 }], 'en')).toBe('**nouvelle_cle**: 3');
    expect(formatAuditChanges([{ key: 'permissions', old: '0', new: String(PermissionFlagsBits.KickMembers) }], 'en')).toBe('**Permissions**\n✅ KickMembers');
  });

  test('rien à montrer sans changement', () => {
    expect(formatAuditChanges([], 'fr')).toBeNull();
  });
});
