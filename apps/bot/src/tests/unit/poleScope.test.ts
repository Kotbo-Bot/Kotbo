import { describe, expect, mock, test } from 'bun:test';
import { managedPoleIds } from '@kotbo/shared';

const poles = [
  { id: 'mod', parentHierarchyId: null, responsableUserId: 'chef' },
  { id: 'mod-nuit', parentHierarchyId: 'mod', responsableUserId: null },
  { id: 'anim', parentHierarchyId: null, responsableUserId: null },
];
const members: Record<string, string> = { nuit: 'mod-nuit', animateur: 'anim' };

const db = {
  staffHierarchy: { findMany: async () => poles },
  staffMember: {
    findFirst: async ({ where }: { where: { OR: [{ userId: string }] } }) => {
      const pole = members[where.OR[0].userId];
      return pole ? { grade: `grade-${pole}`, hierarchyGrades: [{ hierarchyId: pole }] } : null;
    },
  },
  staffRole: {
    findFirst: async ({ where }: { where: { name: string } }) => ({ hierarchyId: where.name.replace('grade-', '') }),
  },
};
mock.module('../../utils/db.js', () => ({ default: db, prisma: db, prismaRead: db }));

const { poleScopeDenial } = await import('../../services/staff/poleScope');
const deny = (actor: string, method: string, path: string[], body: Record<string, unknown> = {}) =>
  poleScopeDenial('g', actor, { method, path, body });

describe('cloisonnement par pôle', () => {
  test('le périmètre descend dans les sous-pôles, et personne d’autre n’est cloisonné', () => {
    expect([...managedPoleIds(poles, 'chef')!]).toEqual(['mod', 'mod-nuit']);
    expect(managedPoleIds(poles, 'autre')).toBeNull();
  });

  test('un responsable gère son sous-pôle, pas le pôle voisin', async () => {
    expect(await deny('chef', 'PATCH', ['members', 'nuit'], { action: 'suspend' })).toBeNull();
    expect(await deny('chef', 'PATCH', ['members', 'animateur'], { action: 'suspend' })).not.toBeNull();
    expect(await deny('chef', 'POST', ['warnings'], { staffUserId: 'animateur' })).not.toBeNull();
    expect(await deny('autre', 'PATCH', ['members', 'animateur'], { action: 'remove' })).toBeNull();
  });

  test('ni sortir un membre de son pôle, ni s’approprier celui d’un autre, ni se libérer', async () => {
    expect(await deny('chef', 'PATCH', ['members', 'nuit'], { grade: 'grade-anim' })).not.toBeNull();
    expect(await deny('chef', 'POST', ['members', 'animateur', 'hierarchy-grade'], { hierarchyId: 'mod' })).not.toBeNull();
    expect(await deny('chef', 'PATCH', ['hierarchies', 'mod'], { responsableUserId: null })).not.toBeNull();
    expect(await deny('chef', 'PATCH', ['hierarchies', 'mod'], { responsableUserId: 'chef', name: 'x' })).toBeNull();
    expect(await deny('chef', 'DELETE', ['hierarchies', 'mod'])).not.toBeNull();
  });
});
