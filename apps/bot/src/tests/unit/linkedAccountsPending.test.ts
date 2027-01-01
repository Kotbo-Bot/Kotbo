import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

let confirmed: { id: string } | null = null;
const upsert = mock(() => Promise.resolve({ id: 'lien' }));
const updateMany = mock((_args: { where: Record<string, unknown> }) => Promise.resolve({ count: 1 }));
const mockDb = { linkedAccount: { findFirst: mock(() => Promise.resolve(confirmed)), upsert, updateMany } };
for (const file of ['db.ts', 'db.js']) {
  mock.module(path.resolve(import.meta.dir, '../../utils', file), () => ({
    default: mockDb, prisma: mockDb, prismaRead: mockDb, upsertRetryingRace: (run: () => Promise<unknown>) => run(),
  }));
}

const { linkAccounts, rejectPendingLinks } = await import('../../services/moderation/altAccountService');

beforeEach(() => {
  confirmed = null;
  upsert.mockClear();
  updateMany.mockClear();
});

describe('liaisons de comptes', () => {
  test('une demande à valider ne défait pas une liaison confirmée', async () => {
    confirmed = { id: 'lien' };
    const result = await linkAccounts({ guildId: 'g', user1Id: '1', user2Id: '2', type: 'MANUAL', status: 'PENDING' } as never);
    expect(result).toBeNull();
    expect(upsert).not.toHaveBeenCalled();
  });

  test('un refus ne touche que les liaisons en attente de la paire', async () => {
    await rejectPendingLinks('g', '2', '1');
    expect(updateMany.mock.calls[0]![0].where).toEqual({ guildId: 'g', status: 'PENDING', user1Id: '1', user2Id: '2' });
  });
});
