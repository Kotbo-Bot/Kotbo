/**
 * Un serveur staff lié vit sous l'abonnement du serveur principal : il hérite de
 * son offre (sans coût en plus) et retombe en FREE quand le lien disparaît.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { completeModuleMock } from '../helpers/moduleMock.js';

const MAIN = '100000000000000001';
const STAFF = '100000000000000002';

type Row = Record<string, unknown>;

let links: Row[] = [];
let staffRow: Row | null = null;

const guildUpdate = mock(async (_args: { where: Row; data: Row }) => ({}));
const guildUpsert = mock(async (_args: { where: Row; update: Row; create: Row }) => ({}));
const noopUpsert = mock(async () => ({}));
const fakePrisma = {
  staffServerLink: { findMany: mock(async () => links) },
  guild: {
    findUnique: mock(async () => staffRow),
    update: guildUpdate,
    upsert: guildUpsert,
  },
  economyConfig: { upsert: noopUpsert },
  levelConfig: { upsert: noopUpsert },
};

function mockModule(relative: string, overrides: Record<string, unknown>): void {
  const source = path.resolve(import.meta.dir, `${relative}.ts`);
  for (const ext of ['ts', 'js']) {
    mock.module(path.resolve(import.meta.dir, `${relative}.${ext}`), () => completeModuleMock(source, overrides));
  }
}
const invalidatePlan = mock(async (_guildId: string) => {});
mockModule('../../utils/db', { default: fakePrisma, prisma: fakePrisma, prismaRead: fakePrisma });
mockModule('../../services/system/planService', { invalidatePlan });
mockModule('../../services/progression/levelingService', { invalidateLevelConfigCache: async () => {} });

const { syncStaffGuildPlan } = await import('../../utils/activation.js');

const mainLink = (over: Row = {}): Row => ({
  staffGuildId: STAFF,
  enabled: true,
  mainGuild: { id: MAIN, activationCode: 'KB-AAAA-BBBB-CCCC', plan: 'PLUS', ...over },
});

beforeEach(() => {
  guildUpdate.mockClear();
  guildUpsert.mockClear();
  invalidatePlan.mockClear();
  links = [mainLink()];
  staffRow = null;
});

describe("héritage de l'offre par le serveur staff", () => {
  test("un serveur staff encore inconnu reçoit l'offre du principal", async () => {
    expect(await syncStaffGuildPlan(STAFF)).toBe('inherited');
    const arg = guildUpsert.mock.calls[0]![0];
    expect(arg.update.plan).toBe('PLUS');
    expect(arg.create.plan).toBe('PLUS');
    expect(invalidatePlan).toHaveBeenCalledWith(STAFF);
  });

  test("déjà arrivé, en FREE et sans code : il passe à l'offre du principal", async () => {
    staffRow = { activatedAt: new Date(), activatedViaStaffLink: false, activationCode: null, plan: 'FREE' };
    expect(await syncStaffGuildPlan(STAFF)).toBe('inherited');
    expect(guildUpsert.mock.calls[0]![0].update.plan).toBe('PLUS');
  });

  test('offre déjà alignée : aucune écriture', async () => {
    staffRow = { activatedViaStaffLink: true, plan: 'PLUS' };
    expect(await syncStaffGuildPlan(STAFF)).toBe('unchanged');
    expect(guildUpsert).not.toHaveBeenCalled();
    expect(invalidatePlan).not.toHaveBeenCalled();
  });

  test('un serveur staff avec son propre code garde son offre', async () => {
    staffRow = { activatedViaStaffLink: false, activationCode: 'empreinte', plan: 'FREE' };
    expect(await syncStaffGuildPlan(STAFF)).toBe('unchanged');
    expect(guildUpsert).not.toHaveBeenCalled();
  });

  test('plus aucun lien : le serveur staff repasse en FREE', async () => {
    links = [];
    staffRow = { activatedViaStaffLink: true, plan: 'PLUS' };
    expect(await syncStaffGuildPlan(STAFF)).toBe('released');
    expect(guildUpdate.mock.calls[0]![0].data.plan).toBe('FREE');
  });
});
