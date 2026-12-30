import { describe, expect, mock, test } from 'bun:test';

const row = (id: string, extra: object = {}) => ({
  id, guildId: 'primary', originGuildId: 'a', type: 'TIMEOUT', status: 'ACTIVE', weight: 1,
  reason: 'Spam', durationSeconds: 600, expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(), ...extra,
});
let query: { where: Record<string, unknown>; select: Record<string, boolean> } | undefined;

mock.module('../../utils/db.js', () => ({
  default: {
    sanction: { findMany: async (args: typeof query) => {
      query = args;
      return [row('s1'), row('s2', { expiresAt: new Date(0) }), row('s3'), row('s4', { originGuildId: null, guildId: 'refused' })];
    } },
    reportIncident: { findMany: async () => [{ preventiveSanctionId: 's3' }] },
  },
}));
mock.module('../../services/core/memberSpaceGuild.js', () => ({
  resolveMemberSpaceGuild: async (_client: unknown, _userId: string, guildId: string) =>
    guildId === 'refused' ? null : { guildId, guildName: 'Serveur', guildIconUrl: null },
}));

const { listMemberSanctions } = await import('../../services/moderation/sanctionMemberSpace');

describe('listMemberSanctions', () => {
  test('cloisonne par compte et par serveur, sans champ staff', async () => {
    const guilds = await listMemberSanctions({} as never, 'me');

    expect(query?.where).toEqual({ targetUserId: 'me', archivedAt: null, status: { not: 'FAILED' } });
    for (const field of ['moderatorUserId', 'moderatorTag', 'resolutionNote', 'archiveReason', 'reports', 'evidenceFiles']) {
      expect(query?.select[field]).toBeUndefined();
    }
    expect(guilds.map((g) => g.guildId)).toEqual(['a']);
    expect(Object.keys(guilds[0].sanctions[0]).sort()).toEqual(['active', 'createdAt', 'durationSeconds', 'expiresAt', 'id', 'reason', 'type', 'weight']);
    expect(guilds[0].sanctions.map((s) => s.active)).toEqual([true, false, true]);
    // La raison d'un timeout préventif nomme le signalant.
    expect(guilds[0].sanctions[2].reason).toBeNull();
  });
});
