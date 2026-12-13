import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { ButtonInteraction } from 'discord.js';

type Team = { id: string; eventId: string; guildId: string; userId: string; teamMemberIds: string[]; pendingMemberIds: string[] };
let team: Team;
const event = { title: 'Raid', status: 'PUBLISHED', config: { teamSize: 2 } };

const registrations = {
  findUnique: mock(async () => ({ ...team, event })),
  findFirst: mock(async () => null),
  update: mock(async ({ data }: { data: Partial<Team> }) => Object.assign(team, data)),
};
const mockDb = {
  customEventRegistration: registrations,
  guild: { findUnique: mock(async () => null) },
  $transaction: mock(async (run: (tx: unknown) => unknown) => run({ customEventRegistration: registrations, $executeRaw: async () => 1 })),
};
const notify = mock(async (_input: unknown) => ({ dm: 'sent', notification: null }));

for (const ext of ['js', 'ts']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
  mock.module(path.resolve(import.meta.dir, `../../services/notifications/notifyService.${ext}`), () => ({ notify }));
}

const { handleTeamInvite } = await import('../../services/features/customEventTeams.js');

const click = (userId: string) => ({ user: { id: userId }, guildId: null, reply: mock(async () => {}) }) as unknown as ButtonInteraction;

beforeEach(() => {
  team = { id: 'r1', eventId: 'e1', guildId: 'g1', userId: 'cap', teamMemberIds: [], pendingMemberIds: ['a', 'b'] };
  notify.mockClear();
});

describe('handleTeamInvite', () => {
  test('la personne invitée rejoint, et une équipe pleine refuse la suivante', async () => {
    await handleTeamInvite(click('a'), true, 'r1');
    await handleTeamInvite(click('b'), true, 'r1');
    expect(team.teamMemberIds).toEqual(['a']);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  test('sans invitation, rien ne change', async () => {
    await handleTeamInvite(click('intrus'), true, 'r1');
    expect(team.teamMemberIds).toEqual([]);
  });

  test('refuser retire seulement son invitation', async () => {
    await handleTeamInvite(click('a'), false, 'r1');
    expect(team.pendingMemberIds).toEqual(['b']);
    expect(team.teamMemberIds).toEqual([]);
  });
});
