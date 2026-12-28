/**
 * Modifier un appel : le salon créé pour lui suit le titre et la liste des invités.
 */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client } from 'discord.js';

const GUILD = '100000000000000001';
const CREATOR = { id: 'staff-creator', userId: '200000000000000001' };
const ALICE = { id: 'staff-alice', userId: '200000000000000002' };
const BOB = { id: 'staff-bob', userId: '200000000000000003' };

let channelMode = 'CREATE_NEW';
let channelType = 'VOICE';

const call = (invitees: (typeof ALICE)[], title: string) => ({
  id: 'call-1',
  guildId: GUILD,
  title,
  channelMode,
  channelType,
  discordChannelId: '300000000000000001',
  creator: CREATOR,
  invitees: invitees.map(m => ({ staffUserId: m.id, staffMember: m })),
});

const mockDb = {
  staffCall: {
    findFirst: mock(async () => call([ALICE], 'Point hebdo')),
    update: mock(async () => call([BOB], 'Bilan du mois')),
  },
  staffCallInvitee: { deleteMany: mock(async () => ({ count: 1 })) },
  staffMember: {
    findFirst: mock(async ({ where }: { where: { id?: string } }) => [ALICE, BOB].find(s => s.id === where.id) ?? null),
    findMany: mock(async ({ where }: { where: { id: { in: string[] } } }) => [ALICE, BOB].filter(s => where.id.in.includes(s.id))),
  },
};
for (const dbPath of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, dbPath), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { updateCall } = await import('../../services/staff/staffLeadershipService.js');

const setName = mock(async (_name: string) => {});
const edit = mock(async (_userId: string, _rights: unknown) => {});
const remove = mock(async (_userId: string) => {});
const channel = { setName, permissionOverwrites: { edit, delete: remove } };
const client = {
  guilds: { cache: new Map([[GUILD, { channels: { fetch: async () => channel } }]]) },
} as unknown as Client;

const rename = () => updateCall(client, GUILD, 'call-1', { title: 'Bilan du mois', invitees: [BOB.id] });

beforeEach(() => {
  channelMode = 'CREATE_NEW';
  channelType = 'VOICE';
  for (const fn of [setName, edit, remove]) fn.mockClear();
});

describe("modification d'un appel", () => {
  test('renomme le salon créé et met ses accès à jour', async () => {
    await rename();
    expect(setName).toHaveBeenCalledWith('call-bilan-du-mois');
    expect(edit.mock.calls.map(c => c[0])).toEqual([BOB.userId]);
    expect(remove.mock.calls.map(c => c[0])).toEqual([ALICE.userId]);
  });

  test.each([
    ['EXISTING', 'VOICE'],
    ['CREATE_NEW', 'THREAD'],
  ])('ne touche pas au salon (%s, %s)', async (mode, type) => {
    channelMode = mode;
    channelType = type;
    await rename();
    for (const fn of [setName, edit, remove]) expect(fn).not.toHaveBeenCalled();
  });
});
