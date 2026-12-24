// Ce qu'on garde d'un salon au moment de l'archiver, pour pouvoir le remettre
// tel qu'il était : les permissions passent par la base en JSON, donc en texte.
import { describe, expect, test } from 'bun:test';
import {
  parseArchivedOverwrites,
  restorableOverwrites,
  serializeOverwrites,
} from '../../services/analytics/channelArchiveSnapshot.js';

const ROLE = 0;
const MEMBER = 1;

describe('permissions figées à l\'archivage', () => {
  test('les permissions du salon passent en texte, sans rien perdre', () => {
    const cache = [
      { id: 'everyone', type: ROLE, allow: { bitfield: 0n }, deny: { bitfield: 2048n } },
      { id: 'membre-1', type: MEMBER, allow: { bitfield: 1n << 40n }, deny: { bitfield: 0n } },
    ];

    expect(serializeOverwrites(cache)).toEqual([
      { id: 'everyone', type: ROLE, allow: '0', deny: '2048' },
      { id: 'membre-1', type: MEMBER, allow: '1099511627776', deny: '0' },
    ]);
  });

  test('relire la base écarte les entrées abîmées au lieu de tout refuser', () => {
    const stored = [
      { id: 'everyone', type: ROLE, allow: '0', deny: '2048' },
      { id: 'sans-type', allow: '0', deny: '0' },
      { id: 'type-inconnu', type: 7, allow: '0', deny: '0' },
      { id: 'pas-un-nombre', type: ROLE, allow: 'beaucoup', deny: '0' },
      null,
    ];

    expect(parseArchivedOverwrites(stored)).toEqual([{ id: 'everyone', type: ROLE, allow: '0', deny: '2048' }]);
    expect(parseArchivedOverwrites('pas une liste')).toEqual([]);
  });
});

describe('permissions remises à la restauration', () => {
  test('les valeurs repartent en nombres, prêtes pour Discord', () => {
    const restored = restorableOverwrites([{ id: 'everyone', type: ROLE, allow: '0', deny: '2048' }], () => true);

    expect(restored).toEqual([{ id: 'everyone', type: ROLE, allow: 0n, deny: 2048n }]);
  });

  test('un rôle supprimé depuis l\'archivage est laissé de côté, un membre est gardé', () => {
    const restored = restorableOverwrites(
      [
        { id: 'role-garde', type: ROLE, allow: '1', deny: '0' },
        { id: 'role-supprime', type: ROLE, allow: '1', deny: '0' },
        { id: 'membre-1', type: MEMBER, allow: '1', deny: '0' },
      ],
      (roleId) => roleId === 'role-garde',
    );

    expect(restored.map((overwrite) => overwrite.id)).toEqual(['role-garde', 'membre-1']);
  });
});
