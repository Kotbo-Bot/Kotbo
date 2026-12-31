import { describe, expect, mock, test } from 'bun:test';
import type { Client, Guild, GuildMember } from 'discord.js';
import type { RaidProtectionConfig } from '@prisma/client';

let row = {} as RaidProtectionConfig;

mock.module('../../utils/db.js', () => {
  const db = {
    shieldRaidLog: { findFirst: async () => null, create: async () => {}, updateMany: async () => {} },
    raidProtectionConfig: {
      findUnique: async () => row,
      findMany: async () => [row],
      upsert: async ({ update }: { update: Partial<RaidProtectionConfig> }) => (row = { ...row, ...update }),
    },
  };
  return { default: db, prisma: db, prismaRead: db };
});
mock.module('../../utils/cache.js', () => ({
  cache: { get: async () => null, set: async () => {}, delete: async () => {} },
  getCachedGuild: async () => null,
}));
mock.module('../../services/notifications/notifyService.js', () => ({ notifyJoinBlocked: async () => {} }));

const { activateRaidMode, deactivateRaidMode, renewActiveLocks, trackJoinAndDetectRaid } = await import('../../services/moderation/raidProtectionService.js');

describe('renouvellement du DM lock', () => {
  test('Discord n’est rappelé qu’en fin de fenêtre de 24h', async () => {
    row = { guildId: 'g', dmLockEnabled: true, dmLockUntil: null, joinLockEnabled: false, raidModeActive: false } as RaidProtectionConfig;
    const setIncidentActions = mock(async () => {});
    const inHours = (h: number) => ({ dmsDisabledUntil: new Date(Date.now() + h * 3_600_000) });
    const guild = { id: 'g', incidentsData: inHours(23), setIncidentActions };
    const client = { guilds: { cache: new Map([['g', guild]]) } } as unknown as Client;

    await renewActiveLocks(client);
    expect(setIncidentActions).not.toHaveBeenCalled();

    guild.incidentsData = inHours(1);
    await renewActiveLocks(client);
    expect(setIncidentActions).toHaveBeenCalledTimes(1);
  });
});

describe('détection de raid', () => {
  test('des arrivées simultanées au-delà du seuil n’activent le raid mode qu’une fois', async () => {
    row = { guildId: 'vague', antiRaidEnabled: true, antiRaidAction: 'CAPTCHA', antiRaidJoinThreshold: 2, antiRaidJoinWindowSec: 60, raidModeActive: false, antiRaidAlertChannelId: null } as RaidProtectionConfig;
    const stale = { ...row };
    const member = { guild: { id: 'vague', name: 'V' } } as unknown as GuildMember;
    const results = await Promise.all([1, 2, 3, 4].map(() => trackJoinAndDetectRaid(member, stale)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

describe('raid mode automatique en action LOCK', () => {
  test('la sortie du raid mode rouvre les invitations', async () => {
    row = { guildId: 'g', antiRaidAction: 'LOCK', joinLockEnabled: false, dmLockEnabled: false, raidModeActive: false, antiRaidAlertChannelId: null } as RaidProtectionConfig;
    const setIncidentActions = mock(async (_: { invitesDisabledUntil: Date | null }) => {});
    const guild = { id: 'g', name: 'G', setIncidentActions } as unknown as Guild;

    await activateRaidMode(guild, row, false);
    expect(setIncidentActions.mock.lastCall?.[0].invitesDisabledUntil).toBeInstanceOf(Date);

    await deactivateRaidMode(guild);
    expect(setIncidentActions.mock.lastCall?.[0].invitesDisabledUntil).toBeNull();
  });
});
