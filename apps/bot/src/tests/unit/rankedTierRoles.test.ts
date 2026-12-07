// Rôles de palier du prestige : quand le bot les donne, et ce qu'ils deviennent
// quand l'échelle ou la saison bouge.
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';
import { DEFAULT_RANKED_LADDER, type RankedLadder, type RankedLadderEntry } from '@kotbo/shared';
import { completeModuleMock } from '../helpers/moduleMock.js';

// Une guilde par scénario : la config et les associations passent par le cache
// mémoire, qu'un scénario précédent ne doit pas pouvoir servir au suivant.
let guildId = '';
let scenario = 0;
function nouvelleGuilde(): string {
  scenario += 1;
  guildId = `guilde-palier-${scenario}`;
  return guildId;
}

const PREMIER = DEFAULT_RANKED_LADDER[0].key;
const SECOND = DEFAULT_RANKED_LADDER[1].key;

type Config = { guildId: string; enabled: boolean; ladder: null; tierRolesEnabled: boolean; tierRolesExclusive: boolean };
type Membre = { id: string; guildId: string; userId: string; rp: number; peakRp: number; peakTierKey: string | null; previousTierKey: string | null; tierKey: string; streakDays: number; bestStreak: number };

let configs = new Map<string, Config>();
let associations: Array<{ guildId: string; tierKey: string; roleId: string }> = [];
let membres: Membre[] = [];

function membre(userId: string, rp: number): Membre {
  return { id: userId, guildId, userId, rp, peakRp: rp, peakTierKey: null, previousTierKey: null, tierKey: PREMIER, streakDays: 0, bestStreak: 0 };
}

type FiltreMembre = { guildId?: string; userId?: string | { in: string[] }; rp?: { gt?: number; gte?: number; lte?: number } };
function correspond(ligne: Membre, where: FiltreMembre): boolean {
  if (where.guildId !== undefined && ligne.guildId !== where.guildId) return false;
  if (typeof where.userId === 'string' && ligne.userId !== where.userId) return false;
  if (typeof where.userId === 'object' && !where.userId.in.includes(ligne.userId)) return false;
  if (where.rp?.gt !== undefined && !(ligne.rp > where.rp.gt)) return false;
  if (where.rp?.gte !== undefined && !(ligne.rp >= where.rp.gte)) return false;
  if (where.rp?.lte !== undefined && !(ligne.rp <= where.rp.lte)) return false;
  return true;
}

const rankedMember = {
  findUnique: async ({ where }: { where: { guildId_userId: { guildId: string; userId: string } } }) => {
    const ligne = membres.find((m) => m.guildId === where.guildId_userId.guildId && m.userId === where.guildId_userId.userId);
    return ligne ? { ...ligne } : null;
  },
  findMany: async ({ where, take }: { where: FiltreMembre; take?: number }) =>
    membres.filter((m) => correspond(m, where)).sort((a, b) => b.rp - a.rp).slice(0, take ?? membres.length).map((m) => ({ ...m })),
  update: async ({ where, data }: { where: { guildId_userId: { guildId: string; userId: string } }; data: Partial<Membre> }) => {
    const ligne = membres.find((m) => m.guildId === where.guildId_userId.guildId && m.userId === where.guildId_userId.userId)!;
    for (const [cle, valeur] of Object.entries(data)) {
      if (valeur !== undefined && typeof valeur !== 'object') (ligne as Record<string, unknown>)[cle] = valeur;
    }
    return { ...ligne };
  },
  updateMany: async ({ where, data }: { where: FiltreMembre; data: Partial<Membre> }) => {
    const touchees = membres.filter((m) => correspond(m, where));
    for (const ligne of touchees) Object.assign(ligne, data);
    return { count: touchees.length };
  },
};

const prismaMock = {
  guild: { upsert: async () => ({}) },
  rankedConfig: {
    findUnique: async ({ where }: { where: { guildId: string } }) => configs.get(where.guildId) ?? null,
    update: async ({ where, data }: { where: { guildId: string }; data: Partial<Config> }) => {
      const config = { ...configs.get(where.guildId)!, ...data };
      configs.set(where.guildId, config);
      return config;
    },
  },
  rankedTierRole: {
    findMany: async ({ where }: { where: { guildId: string } }) => associations.filter((a) => a.guildId === where.guildId).map((a) => ({ ...a })),
    upsert: async ({ create }: { create: { guildId: string; tierKey: string; roleId: string } }) => {
      associations = [...associations.filter((a) => !(a.guildId === create.guildId && a.tierKey === create.tierKey)), { ...create }];
      return create;
    },
    deleteMany: async ({ where }: { where: { guildId: string; tierKey: string } }) => {
      const avant = associations.length;
      associations = associations.filter((a) => !(a.guildId === where.guildId && a.tierKey === where.tierKey));
      return { count: avant - associations.length };
    },
  },
  rankedMember,
  rankedRpLog: { create: async () => ({}) },
  rankedSeasonEntry: { createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }) },
  $executeRaw: async () => 0,
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
    fn({ rankedMember, rankedSeasonEntry: prismaMock.rankedSeasonEntry, $queryRaw: async () => [], $executeRaw: prismaMock.$executeRaw }),
};

const dbSource = path.resolve(import.meta.dir, '../../utils/db.ts');
for (const suffixe of ['.ts', '.js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db${suffixe}`), () =>
    completeModuleMock(dbSource, { default: prismaMock, prisma: prismaMock, prismaRead: prismaMock }));
}

const { applyRpDelta } = await import('../../services/progression/ranked/rankedService.js');
const { linkTierRole, planTierRoleRemap, provisionTierRoles, getTierRoleSyncStatus, startTierRoleSync } =
  await import('../../services/progression/ranked/rankedTierRoleService.js');
const { closeRankedSeason } = await import('../../services/progression/ranked/rankedSeasonService.js');

/** Guilde Discord réduite à ce que touchent les rôles de palier. */
function discordFactice(options: { refus?: boolean } = {}) {
  const portes = new Map<string, Set<string>>();
  const roles = new Map<string, { id: string; name: string; position: number }>();
  const ajouts: Array<{ userId: string; roleIds: string[] }> = [];

  const membreDiscord = (userId: string) => {
    if (!portes.has(userId)) portes.set(userId, new Set());
    const porte = portes.get(userId)!;
    return {
      roles: {
        cache: { has: (id: string) => porte.has(id) },
        add: async (ids: string[]) => {
          // Discord refuse un rôle placé au-dessus de celui du bot.
          if (options.refus) throw new Error('Missing Permissions');
          ajouts.push({ userId, roleIds: ids });
          for (const id of ids) porte.add(id);
        },
        remove: async (ids: string[]) => { for (const id of ids) porte.delete(id); },
      },
    };
  };

  const guilde = {
    id: guildId,
    members: {
      me: { permissions: { has: () => true } },
      fetch: async (userId: string) => membreDiscord(userId),
    },
    roles: {
      cache: roles,
      everyone: { id: 'everyone' },
      fetch: async () => roles,
      create: async ({ name }: { name: string }) => {
        const role = { id: `role-${name}`, name, position: roles.size + 1 };
        roles.set(role.id, role);
        return role;
      },
      setPositions: async () => guilde,
    },
  };

  const client = { guilds: { cache: { get: () => guilde }, fetch: async () => guilde } } as unknown as Client;
  return { client, portes, ajouts };
}

function configurer(tierRolesEnabled: boolean) {
  configs.set(guildId, { guildId, enabled: true, ladder: null, tierRolesEnabled, tierRolesExclusive: true });
}

beforeEach(() => {
  nouvelleGuilde();
  configs = new Map();
  associations = [];
  membres = [];
});

describe('activation de l\'attribution', () => {
  test('associer un rôle à un palier active l\'attribution', async () => {
    configurer(false);

    await linkTierRole(guildId, PREMIER, 'role-bronze');

    expect(configs.get(guildId)?.tierRolesEnabled).toBe(true);
    expect(associations).toContainEqual({ guildId, tierKey: PREMIER, roleId: 'role-bronze' });
  });

  test('créer les rôles de l\'échelle active l\'attribution', async () => {
    configurer(false);
    const { client } = discordFactice();

    const resultat = await provisionTierRoles(guildId, client);

    expect(resultat.created).toBe(DEFAULT_RANKED_LADDER.length);
    expect(configs.get(guildId)?.tierRolesEnabled).toBe(true);
  });
});

describe('attribution au fil de l\'activité', () => {
  test('un membre du premier palier reçoit son rôle dès qu\'il gagne du RP', async () => {
    configurer(true);
    associations = [{ guildId, tierKey: PREMIER, roleId: 'role-bronze' }];
    membres = [membre('actif', 0)];
    const { client, portes } = discordFactice();

    const resultat = await applyRpDelta(guildId, 'actif', 10, client);

    expect(resultat?.tierShift).toBe(0);
    expect(portes.get('actif')?.has('role-bronze')).toBe(true);
  });

  test('un membre déjà en règle ne déclenche aucune écriture Discord', async () => {
    configurer(true);
    associations = [{ guildId, tierKey: PREMIER, roleId: 'role-bronze' }];
    membres = [membre('actif', 0)];
    const { client, ajouts } = discordFactice();

    await applyRpDelta(guildId, 'actif', 10, client);
    await applyRpDelta(guildId, 'actif', 10, client);

    expect(ajouts).toHaveLength(1);
  });
});

async function attendreFinDePasse() {
  for (let attente = 0; attente < 50 && getTierRoleSyncStatus(guildId).running; attente++) await Bun.sleep(100);
}

describe('attribution en masse', () => {
  test('le bilan reste lisible une fois la passe terminée', async () => {
    configurer(true);
    associations = [{ guildId, tierKey: PREMIER, roleId: 'role-bronze' }];
    membres = [membre('actif', 10)];
    const { client } = discordFactice();

    await startTierRoleSync(guildId, client);
    await attendreFinDePasse();

    expect(getTierRoleSyncStatus(guildId)).toMatchObject({ running: false, done: 1, updated: 1, failed: 0 });
  });

  test('un refus de Discord compte comme un échec, pas comme une mise à jour', async () => {
    configurer(true);
    associations = [{ guildId, tierKey: PREMIER, roleId: 'role-bronze' }];
    membres = [membre('actif', 10)];
    const { client } = discordFactice({ refus: true });

    await startTierRoleSync(guildId, client);
    await attendreFinDePasse();

    expect(getTierRoleSyncStatus(guildId)).toMatchObject({ running: false, done: 1, updated: 0, failed: 1 });
  });
});

describe('clôture de saison', () => {
  test('les membres qui ont quitté leur palier récupèrent le rôle de leur nouveau palier', async () => {
    configurer(true);
    associations = [
      { guildId, tierKey: PREMIER, roleId: 'role-bronze-1' },
      { guildId, tierKey: SECOND, roleId: 'role-bronze-2' },
    ];
    const haut = membre('haut', DEFAULT_RANKED_LADDER[1].minRp + 10);
    haut.tierKey = SECOND;
    membres = [haut, membre('bas', 5)];
    const { client, portes } = discordFactice();
    portes.set('haut', new Set(['role-bronze-2']));

    await closeRankedSeason(client, guildId, 'saison-1', { mode: 'FULL' });

    // Seul le membre sorti du premier palier est repassé : `bas` y était déjà.
    expect(getTierRoleSyncStatus(guildId).pending).toBe(1);
    await attendreFinDePasse();

    expect([...portes.get('haut')!]).toEqual(['role-bronze-1']);
  });
});

describe('report des associations quand l\'échelle change', () => {
  const palier = (tier: string, division: number, minRp: number): RankedLadderEntry => ({
    key: division > 0 ? `${tier}_${division}` : tier,
    tier,
    division,
    name: tier,
    minRp,
    color: '#ffffff',
  });
  const enDivisions: RankedLadder = [palier('GOLD', 1, 0), palier('GOLD', 2, 100), palier('GOLD', 3, 200)];
  const sansDivision: RankedLadder = [palier('GOLD', 0, 0)];

  test('une clé disparue passe au palier de la même famille', () => {
    expect(planTierRoleRemap(sansDivision, enDivisions, [{ tierKey: 'GOLD', roleId: 'r' }]))
      .toEqual([{ from: 'GOLD', to: 'GOLD_1', roleId: 'r' }]);
  });

  test('plusieurs divisions fusionnées : seule la plus basse est reportée', () => {
    const mappings = [
      { tierKey: 'GOLD_3', roleId: 'r3' },
      { tierKey: 'GOLD_1', roleId: 'r1' },
      { tierKey: 'GOLD_2', roleId: 'r2' },
    ];
    expect(planTierRoleRemap(enDivisions, sansDivision, mappings)).toEqual([{ from: 'GOLD_1', to: 'GOLD', roleId: 'r1' }]);
  });

  test('un palier déjà associé n\'est pas écrasé', () => {
    const mappings = [{ tierKey: 'GOLD', roleId: 'ancien' }, { tierKey: 'GOLD_1', roleId: 'garde' }];
    expect(planTierRoleRemap(sansDivision, enDivisions, mappings)).toEqual([{ from: 'GOLD', to: 'GOLD_2', roleId: 'ancien' }]);
  });

  test('une échelle aux clés inchangées ne déplace rien', () => {
    expect(planTierRoleRemap(enDivisions, enDivisions, [{ tierKey: 'GOLD_2', roleId: 'r' }])).toEqual([]);
  });
});
