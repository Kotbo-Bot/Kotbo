import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

type Level = { id: string; guildId: string; name: string; color: string | null; rank: number };
type Member = { id: string; guildId: string; poleClearances: Record<string, string> };

/** Faux Prisma réduit à ce que le service touche. */
let levels: Level[] = [];
let members: Member[] = [];
const memberUpdates: Array<{ id: string; poleClearances: unknown }> = [];

const db = {
  staffClearanceLevel: {
    findMany: async ({ where }: { where: { guildId: string } }) =>
      levels.filter((l) => l.guildId === where.guildId).sort((a, b) => a.rank - b.rank),
    findFirst: async ({ where }: { where: { id: string; guildId: string } }) =>
      levels.find((l) => l.id === where.id && l.guildId === where.guildId) ?? null,
    aggregate: async ({ where }: { where: { guildId: string } }) => {
      const ranks = levels.filter((l) => l.guildId === where.guildId).map((l) => l.rank);
      return { _max: { rank: ranks.length ? Math.max(...ranks) : null } };
    },
    create: async ({ data }: { data: Omit<Level, 'id'> }) => {
      const level = { ...data, id: `lvl${levels.length + 1}`, color: data.color ?? null };
      levels.push(level);
      return level;
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Level> }) => {
      const level = levels.find((l) => l.id === where.id)!;
      Object.assign(level, data);
      return level;
    },
    delete: async ({ where }: { where: { id: string } }) => {
      const level = levels.find((l) => l.id === where.id)!;
      levels = levels.filter((l) => l.id !== where.id);
      return level;
    },
  },
  staffMember: {
    findMany: async ({ where }: { where: { guildId: string } }) => members.filter((m) => m.guildId === where.guildId),
    update: async ({ where, data }: { where: { id: string }; data: { poleClearances: unknown } }) => {
      memberUpdates.push({ id: where.id, poleClearances: data.poleClearances });
      return {};
    },
  },
  $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
};
for (const file of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, file), () => ({ default: db, prisma: db, prismaRead: db }));
}

const {
  normalizeClearanceLevelInput,
  sanitizeMemberClearances,
  resolveClearanceLevelId,
  listClearanceLevels,
  createClearanceLevel,
  updateClearanceLevel,
  deleteClearanceLevel,
} = await import('../../services/staff/staffClearanceService.js');

const GUILD = '111111111111111111';
const OTHER = '999999999999999999';

beforeEach(() => {
  levels = [];
  members = [];
  memberUpdates.length = 0;
});

describe('normalizeClearanceLevelInput', () => {
  test('nettoie le nom, la couleur et le rang', () => {
    expect(normalizeClearanceLevelInput({ name: '  Confidentiel  ', color: ' #ff0000 ', rank: 3.7 })).toEqual({
      name: 'Confidentiel',
      color: '#ff0000',
      rank: 3,
    });
  });

  test('un nom vide est refusé', () => {
    expect(() => normalizeClearanceLevelInput({ name: '   ' })).toThrow();
  });

  test('un nom trop long est refusé', () => {
    expect(() => normalizeClearanceLevelInput({ name: 'x'.repeat(51) })).toThrow();
  });

  test('une couleur vide devient null, un rang absent reste absent', () => {
    expect(normalizeClearanceLevelInput({ name: 'N1', color: '' })).toEqual({ name: 'N1', color: null });
  });

  test('le rang est borné', () => {
    expect(normalizeClearanceLevelInput({ name: 'N1', rank: -4 }).rank).toBe(0);
    expect(normalizeClearanceLevelInput({ name: 'N1', rank: 99999 }).rank).toBe(1000);
  });

  test('en modification, seuls les champs fournis sont rendus', () => {
    expect(normalizeClearanceLevelInput({ color: '#00ff00' }, { partial: true })).toEqual({ color: '#00ff00' });
  });
});

describe('sanitizeMemberClearances', () => {
  const levelIds = new Set(['a', 'b']);
  const hierarchyIds = new Set(['h1', 'h2']);

  test('garde les niveaux et pôles connus, retire le reste', () => {
    expect(sanitizeMemberClearances({ general: 'a', poles: { h1: 'b', h2: 'inconnu', h3: 'a', h4: '' } }, levelIds, hierarchyIds)).toEqual({
      general: 'a',
      poles: { h1: 'b' },
    });
  });

  test('un niveau général inconnu ou vide devient null', () => {
    expect(sanitizeMemberClearances({ general: 'zzz', poles: {} }, levelIds, hierarchyIds).general).toBeNull();
    expect(sanitizeMemberClearances({ general: null, poles: {} }, levelIds, hierarchyIds).general).toBeNull();
  });

  test('des pôles mal formés donnent une liste vide', () => {
    expect(sanitizeMemberClearances({ general: null, poles: 'nope' as unknown as Record<string, string> }, levelIds, hierarchyIds).poles).toEqual({});
  });
});

describe('catalogue des niveaux', () => {
  test('un nouveau niveau se place au-dessus des autres quand le rang manque', async () => {
    await createClearanceLevel(GUILD, { name: 'N1' });
    const second = await createClearanceLevel(GUILD, { name: 'N2' });
    const ranked = await createClearanceLevel(GUILD, { name: 'Bas', rank: 0 });

    expect(second.rank).toBe(2);
    expect(ranked.rank).toBe(0);
    expect((await listClearanceLevels(GUILD)).map((l) => l.name)).toEqual(['Bas', 'N1', 'N2']);
  });

  test('ne modifie ni ne supprime le niveau d\'un autre serveur', async () => {
    const foreign = await createClearanceLevel(OTHER, { name: 'Ailleurs' });

    expect(await updateClearanceLevel(GUILD, foreign.id, { name: 'Volé' })).toBeNull();
    expect(await deleteClearanceLevel(GUILD, foreign.id)).toBeNull();
    expect(levels.find((l) => l.id === foreign.id)?.name).toBe('Ailleurs');
  });

  test('supprimer un niveau le retire des pôles des membres qui l\'avaient', async () => {
    const level = await createClearanceLevel(GUILD, { name: 'N3' });
    members = [
      { id: 'm1', guildId: GUILD, poleClearances: { h1: level.id, h2: 'autre' } },
      { id: 'm2', guildId: GUILD, poleClearances: { h1: 'autre' } },
    ];

    expect((await deleteClearanceLevel(GUILD, level.id))?.name).toBe('N3');
    expect(memberUpdates).toEqual([{ id: 'm1', poleClearances: { h2: 'autre' } }]);
  });
});

describe('resolveClearanceLevelId', () => {
  test('vide ou null retire le niveau', async () => {
    expect(await resolveClearanceLevelId(GUILD, null)).toBeNull();
    expect(await resolveClearanceLevelId(GUILD, '')).toBeNull();
  });

  test('un niveau du serveur est accepté', async () => {
    const level = await createClearanceLevel(GUILD, { name: 'N2' });
    expect(await resolveClearanceLevelId(GUILD, level.id)).toBe(level.id);
  });

  test('le niveau d\'un autre serveur ou inconnu est refusé', async () => {
    const foreign = await createClearanceLevel(OTHER, { name: 'Ailleurs' });
    await expect(resolveClearanceLevelId(GUILD, foreign.id)).rejects.toThrow();
    await expect(resolveClearanceLevelId(GUILD, 'inconnu')).rejects.toThrow();
  });
});
