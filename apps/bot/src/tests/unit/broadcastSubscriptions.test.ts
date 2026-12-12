import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { ChannelType, Collection, type Client } from 'discord.js';

let storedSource: { guildId: string; channelId: string } | null = null;
let storedSourceEn: { guildId: string; channelId: string } | null = null;
type GuildRow = { broadcastChannelId: string | null; broadcastFollowedSourceId?: string | null };
const guildRows = new Map<string, GuildRow>();

const mockDb = {
  botGlobalConfig: {
    findUnique: mock(async (args: { where: { key: string } }) => {
      const stored = args.where.key === 'BROADCAST_SOURCE_CHANNEL_EN' ? storedSourceEn : args.where.key === 'BROADCAST_SOURCE_CHANNEL' ? storedSource : null;
      return stored ? { key: args.where.key, value: JSON.stringify(stored) } : null;
    }),
    upsert: mock(async ({ update }: { update: { value: string } }) => {
      storedSource = JSON.parse(update.value) as { guildId: string; channelId: string };
      return {};
    }),
    deleteMany: mock(async () => {
      storedSource = null;
      return { count: 1 };
    }),
  },
  guild: {
    findUnique: mock(async ({ where }: { where: { id: string } }) => {
      const row = guildRows.get(where.id);
      return row
        ? {
            broadcastChannelId: row.broadcastChannelId,
            broadcastFollowedSourceId: row.broadcastFollowedSourceId ?? null,
            newsChannelId: null,
            publicChannelId: null,
            staffAnnouncementChannelId: null,
          }
        : null;
    }),
    upsert: mock(async ({ where, update }: { where: { id: string }; update: Partial<GuildRow> }) => {
      const current = guildRows.get(where.id) ?? { broadcastChannelId: null };
      guildRows.set(where.id, { ...current, ...update });
      return {};
    }),
  },
};

for (const file of ['../../utils/db.ts', '../../utils/db.js']) {
  mock.module(path.resolve(import.meta.dir, file), () => ({
    default: mockDb,
    prisma: mockDb,
    prismaRead: mockDb,
  }));
}

const {
  deliverBroadcastViaSource,
  getBroadcastSourceForGuild,
  resetBroadcastSubscriptionCache,
  subscribeAllGuildsToBroadcastSource,
  subscribeGuildToBroadcastSource,
  syncPendingBroadcastSubscriptions,
} = await import('../../services/system/broadcastService.js');

interface FakeGuildOptions {
  id: string;
  name: string;
  channelId: string;
  channelType?: ChannelType.GuildText | ChannelType.GuildAnnouncement;
  canManageWebhooks?: boolean;
  alreadyFollowing?: boolean;
  failSend?: boolean;
  preferredLocale?: string;
}

function makeFakeClient(
  guilds: FakeGuildOptions[],
  onPostFollow?: (channelId: string) => void,
  onSendSource?: () => void,
  onDefaultNotice?: (route: string) => void,
): Client {
  const guildMap = new Collection<string, unknown>();

  for (const g of guilds) {
    const channels = new Collection<string, unknown>();
    channels.set(g.channelId, {
      id: g.channelId,
      name: `news-${g.id}`,
      type: g.channelType ?? ChannelType.GuildText,
      rawPosition: 0,
      permissionsFor: () => ({
        has: (perms: unknown) => {
          if (g.canManageWebhooks === false) {
            if (Array.isArray(perms) && perms.some((p) => String(p).includes('ManageWebhooks') || p === 536870912n)) {
              return false;
            }
          }
          return true;
        },
      }),
      fetchWebhooks: async () =>
        g.alreadyFollowing && storedSource
          ? [{ type: 2, sourceChannel: { id: storedSource.channelId } }]
          : [],
      send: async () => {
        if (g.failSend) throw new Error('Discord send error');
        onSendSource?.();
        return {
          id: `msg-${g.id}`,
          crosspost: async () => undefined,
        };
      },
    });

    guildMap.set(g.id, {
      id: g.id,
      name: g.name,
      systemChannelId: g.channelId,
      preferredLocale: g.preferredLocale,
      roles: { everyone: 'everyone-role' },
      channels: { cache: channels },
    });
  }

  return {
    user: { id: 'bot-user' },
    isReady: () => true,
    guilds: { cache: guildMap },
    rest: {
      post: async (_route: string, opts?: { body?: { webhook_channel_id?: string } }) => {
        if (opts?.body?.webhook_channel_id) onPostFollow?.(opts.body.webhook_channel_id);
        else onDefaultNotice?.(_route);
        return {};
      },
    },
  } as unknown as Client;
}

beforeEach(() => {
  storedSource = { guildId: 'source-1', channelId: 'ch-source' };
  storedSourceEn = null;
  guildRows.clear();
  resetBroadcastSubscriptionCache();
});

describe('broadcast source subscriptions & delivery', () => {
  test('avec un salon EN, les serveurs non FR suivent le salon EN et les FR le salon FR', async () => {
    storedSourceEn = { guildId: 'source-1', channelId: 'ch-source-en' };
    const followed: string[] = [];
    const client = makeFakeClient(
      [
        { id: 'source-1', name: 'Source', channelId: 'ch-source', channelType: ChannelType.GuildAnnouncement },
        { id: 'g-fr', name: 'FR', channelId: 'ch-fr', preferredLocale: 'fr' },
        { id: 'g-en', name: 'EN', channelId: 'ch-en', preferredLocale: 'en-US' },
      ],
      (chId) => followed.push(chId),
    );
    const summary = await subscribeAllGuildsToBroadcastSource(client);
    expect(summary.subscribed).toBe(2);
    expect(followed).toEqual(['ch-fr', 'ch-en']);
    expect(await getBroadcastSourceForGuild(client, 'g-fr')).toEqual({ guildId: 'source-1', channelId: 'ch-source' });
    expect(await getBroadcastSourceForGuild(client, 'g-en')).toEqual({ guildId: 'source-1', channelId: 'ch-source-en' });
  });

  test('subscribeAllGuildsToBroadcastSource ignore le serveur source et découpe avec maxImmediate', async () => {
    const followedChannels: string[] = [];
    const client = makeFakeClient(
      [
        { id: 'source-1', name: 'Source', channelId: 'ch-source', channelType: ChannelType.GuildAnnouncement },
        { id: 'g-1', name: 'Serveur 1', channelId: 'ch-1' },
        { id: 'g-2', name: 'Serveur 2', channelId: 'ch-2' },
        { id: 'g-3', name: 'Serveur 3', channelId: 'ch-3' },
      ],
      // Le message du salon par defaut passe aussi par rest.post, sans webhook_channel_id.
      (chId) => followedChannels.push(chId),
    );

    const summary = await subscribeAllGuildsToBroadcastSource(client, { maxImmediate: 2 });

    expect(summary.total).toBe(2);
    expect(summary.subscribed).toBe(2);
    expect(summary.pending).toBe(1);
    expect(followedChannels).toEqual(['ch-1', 'ch-2']);
  });

  test('syncPendingBroadcastSubscriptions abonne les serveurs par lots sans revérifier ceux déjà confirmés', async () => {
    const followedChannels: string[] = [];
    const client = makeFakeClient(
      [
        { id: 'source-1', name: 'Source', channelId: 'ch-source', channelType: ChannelType.GuildAnnouncement },
        { id: 'g-1', name: 'Serveur 1', channelId: 'ch-1' },
        { id: 'g-2', name: 'Serveur 2', channelId: 'ch-2' },
        { id: 'g-3', name: 'Serveur 3', channelId: 'ch-3' },
      ],
      (chId) => followedChannels.push(chId),
    );

    const first = await syncPendingBroadcastSubscriptions(client, 2);
    expect(first).toEqual({ checked: 2, subscribed: 2 });

    const second = await syncPendingBroadcastSubscriptions(client, 2);
    expect(second).toEqual({ checked: 1, subscribed: 1 });

    const third = await syncPendingBroadcastSubscriptions(client, 2);
    expect(third).toEqual({ checked: 0, subscribed: 0 });
    expect(followedChannels).toEqual(['ch-1', 'ch-2', 'ch-3']);
  });

  test('deliverBroadcastViaSource abonne les serveurs manquants avant crosspost et remonte toutes les livraisons', async () => {
    const timeline: string[] = [];
    const client = makeFakeClient(
      [
        { id: 'source-1', name: 'Source', channelId: 'ch-source', channelType: ChannelType.GuildAnnouncement },
        { id: 'g-1', name: 'Serveur 1', channelId: 'ch-1' },
        { id: 'g-2', name: 'Serveur 2', channelId: 'ch-2', alreadyFollowing: true },
        { id: 'g-3', name: 'Serveur 3', channelId: 'ch-3', canManageWebhooks: false },
      ],
      (chId) => timeline.push(`follow:${chId}`),
      () => timeline.push('send-source'),
    );

    const deliveries = await deliverBroadcastViaSource(client, storedSource!, {
      title: 'Annonce',
      message: 'Contenu',
      color: '#5865F2',
      thumbnailUrl: null,
      imageUrl: null,
      footerText: 'Footer',
    });

    expect(timeline).toEqual(['follow:ch-1', 'send-source']);
    expect(deliveries.map((d) => ({ guildId: d.guildId, status: d.status }))).toEqual([
      { guildId: 'source-1', status: 'SENT' },
      { guildId: 'g-1', status: 'SENT' },
      { guildId: 'g-2', status: 'SENT' },
      { guildId: 'g-3', status: 'SKIPPED' },
    ]);
  });

  test('deliverBroadcastViaSource propage léchec source à tous les serveurs abonnés', async () => {
    const client = makeFakeClient([
      { id: 'source-1', name: 'Source', channelId: 'ch-source', channelType: ChannelType.GuildAnnouncement, failSend: true },
      { id: 'g-1', name: 'Serveur 1', channelId: 'ch-1' },
    ]);

    const deliveries = await deliverBroadcastViaSource(client, storedSource!, {
      title: 'Annonce',
      message: 'Contenu',
      color: '#5865F2',
      thumbnailUrl: null,
      imageUrl: null,
      footerText: 'Footer',
    });

    expect(deliveries).toHaveLength(2);
    expect(deliveries.every((d) => d.status === 'FAILED')).toBe(true);
    expect(deliveries[1].reason).toContain('Discord send error');
  });

  test('le message du salon par défaut part une fois, jamais pour un salon choisi', async () => {
    const notices: string[] = [];
    const client = makeFakeClient(
      [
        { id: 'g-1', name: 'Serveur 1', channelId: 'ch-1' },
        { id: 'g-2', name: 'Serveur 2', channelId: 'ch-2' },
      ],
      undefined,
      undefined,
      (route) => notices.push(route),
    );

    await subscribeGuildToBroadcastSource(client, 'g-1', 'ch-source');
    await subscribeGuildToBroadcastSource(client, 'g-1', 'ch-source');
    await subscribeGuildToBroadcastSource(client, 'g-2', 'ch-source', 'ch-2');
    expect(notices).toEqual(['/channels/ch-1/messages']);

    const refused = await subscribeGuildToBroadcastSource(client, 'g-2', 'ch-source', 'salon-inconnu');
    expect(refused.status).toBe('SKIPPED');
  });
  test("un serveur qui a retiré l'abonnement n'est plus réabonné tout seul", async () => {
    const followedChannels: string[] = [];
    const client = makeFakeClient([{ id: 'g-1', name: 'Serveur 1', channelId: 'ch-1' }], (chId) => followedChannels.push(chId));

    const first = await subscribeGuildToBroadcastSource(client, 'g-1', 'ch-source');
    expect(first.status).toBe('SUBSCRIBED');
    expect(guildRows.get('g-1')?.broadcastFollowedSourceId).toBe('ch-source');

    // Le faux client ne garde pas l'abonnement : c'est un serveur qui l'a retiré sur Discord.
    resetBroadcastSubscriptionCache();
    const again = await subscribeGuildToBroadcastSource(client, 'g-1', 'ch-source');
    expect(again.status).toBe('SKIPPED');
    expect(await syncPendingBroadcastSubscriptions(client)).toEqual({ checked: 0, subscribed: 0 });
    expect(followedChannels).toEqual(['ch-1']);
  });

  test('un salon choisi au dashboard, ou un nouveau salon source, réabonne le serveur', async () => {
    const followedChannels: string[] = [];
    const client = makeFakeClient([{ id: 'g-1', name: 'Serveur 1', channelId: 'ch-1' }], (chId) => followedChannels.push(chId));
    guildRows.set('g-1', { broadcastChannelId: 'ch-1', broadcastFollowedSourceId: 'ch-source' });

    expect((await subscribeGuildToBroadcastSource(client, 'g-1', 'ch-source', 'ch-1')).status).toBe('SUBSCRIBED');
    expect((await subscribeGuildToBroadcastSource(client, 'g-1', 'ch-autre-source')).status).toBe('SUBSCRIBED');
    expect(guildRows.get('g-1')?.broadcastFollowedSourceId).toBe('ch-autre-source');
    expect(followedChannels).toEqual(['ch-1', 'ch-1']);
  });

  test("un abonnement déjà en place est retenu comme suivi de la source", async () => {
    const client = makeFakeClient([{ id: 'g-1', name: 'Serveur 1', channelId: 'ch-1', alreadyFollowing: true }]);
    guildRows.set('g-1', { broadcastChannelId: 'ch-1' });

    expect((await subscribeGuildToBroadcastSource(client, 'g-1', 'ch-source')).status).toBe('ALREADY_SUBSCRIBED');
    expect(guildRows.get('g-1')?.broadcastFollowedSourceId).toBe('ch-source');
  });
});
