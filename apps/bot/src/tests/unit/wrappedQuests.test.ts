import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';

const db = {
  rpgQuestProgress: { aggregate: mock(async () => ({ _sum: { completions: 7 } })) },
  rpgQuestTeamProgress: { count: mock(async () => 2) },
};
for (const p of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, p), () => ({ default: db, prisma: db, prismaRead: db }));
}

const { countCompletedQuests } = await import('../../services/wrapped/computeServer');

const window = { year: 2026, asOf: new Date('2027-01-02T00:00:00Z'), from: '2026-01-01', to: '2026-12-31' };

describe('quêtes du Wrapped serveur', () => {
  test('compte chaque versement des quêtes personnelles et chaque quête d équipe réussie de l année', async () => {
    expect(await countCompletedQuests('g1', window)).toBe(9);
    const range = { gte: new Date('2026-01-01T00:00:00Z'), lte: new Date('2026-12-31T23:59:59Z') };
    expect(db.rpgQuestProgress.aggregate).toHaveBeenCalledWith({ where: { guildId: 'g1', claimedAt: range }, _sum: { completions: true } });
    expect(db.rpgQuestTeamProgress.count).toHaveBeenCalledWith({ where: { guildId: 'g1', completedAt: range } });
  });

  test('sans quête payée, zéro', async () => {
    db.rpgQuestProgress.aggregate.mockImplementationOnce(async () => ({ _sum: { completions: null } }) as never);
    db.rpgQuestTeamProgress.count.mockImplementationOnce(async () => 0);
    expect(await countCompletedQuests('g1', window)).toBe(0);
  });
});
