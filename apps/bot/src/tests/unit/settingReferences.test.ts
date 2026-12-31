import { describe, expect, mock, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Guild } from 'discord.js';
import type { GuildReferenceRow } from '../../services/core/settingReferences.js';

const EMPTY = {
  betResolverRoleIds: [], clans: [], levelRoleRewards: [], newsCategoryConfigs: [],
  youtubeFollows: [], twitchFollows: [], githubFollows: [], huggingFaceFollows: [],
};
const mockDb = {
  guild: { findUnique: async () => ({ ...EMPTY, ticketChannelId: 't' }) },
  dashboardFeatureConfig: { findMany: async () => [] },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}
const { collectBrokenReferences, findBrokenReferences, guildReferenceCandidates } = await import('../../services/core/settingReferences.js');

const gone = () => false;
const row = (partial: Record<string, unknown>) => ({ ...EMPTY, ...partial }) as unknown as GuildReferenceRow;
const brokenIds = (partial: Record<string, unknown>, modules = {}) =>
  findBrokenReferences(guildReferenceCandidates(row(partial)), gone, modules).map((item) => item.id);

describe('findBrokenReferences', () => {
  const exists = (kind: 'channel' | 'role', id: string) => (kind === 'channel' ? id === 'c1' : id === 'r1');

  test('ignore les reglages vides et les cibles presentes', () => {
    expect(findBrokenReferences([
      { key: 'logs', kind: 'channel', value: 'c1', label: 'Logs', href: '/logs' },
      { key: 'modo', kind: 'role', value: null, label: 'Modo', href: '/x' },
      { key: 'accueil', kind: 'channel', value: '', label: 'Accueil', href: '/y' },
    ], exists)).toEqual([]);
  });

  test('signale un salon ou un role supprime, avec la page ou le corriger', () => {
    expect(findBrokenReferences([
      { key: 'logs', kind: 'channel', value: 'gone', label: 'Logs', href: '/logs' },
      { key: 'modo', kind: 'role', value: 'r1', label: 'Modo', href: '/x' },
    ], exists)).toEqual([{ id: 'logs', label: 'Logs', href: '/logs', target: 'gone' }]);
  });
});

describe('guildReferenceCandidates', () => {
  const clan = { id: 'k1', name: 'Phénix', roleId: 'r', leaderRoleId: 'l', generalChannelId: 'q' };

  test('un serveur sans réglage ne signale rien', () => {
    expect(brokenIds({})).toEqual([]);
  });

  test('chaque clan est nommé, avec son rôle, son chef et son QG', () => {
    expect(brokenIds({ clans: [clan], clanRewardLeaderRole: true })).toEqual(['clan:k1:role', 'clan:k1:leader', 'clan:k1:hq']);
    expect(guildReferenceCandidates(row({ clans: [clan] })).find((item) => item.key === 'clan:k1:hq')?.label).toContain('Phénix');
  });

  test('un module éteint ne signale rien', () => {
    expect(brokenIds({ clans: [clan], clanAnnouncementChannelId: 'c', ticketChannelId: 't' }, { clans: false })).toEqual(['ticketChannelId']);
  });

  test('un interrupteur coupé ne signale rien', () => {
    expect(brokenIds({ clans: [clan], clanRewardLeaderRole: false })).toEqual(['clan:k1:role', 'clan:k1:hq']);
    expect(brokenIds({ tempVoiceEnabled: false, tempVoiceChannelId: 'c', tempVoiceCategoryId: 'd' })).toEqual([]);
    expect(brokenIds({ tempVoiceEnabled: true, tempVoiceChannelId: 'c' })).toEqual(['tempVoiceChannelId']);
    const welcomeConfig = { welcomeEnabled: false, welcomeChannelId: 'c', leaveEnabled: true, leaveChannelId: 'd' };
    expect(brokenIds({ welcomeConfig, betChannelId: 'b', betsEnabled: false, betResolverRoleIds: ['r'] })).toEqual(['leave:channel']);
    const reward = { betSeasonRewardEnabled: true, betSeasonRewardRoleId: 'r' };
    expect(brokenIds({ ...reward, betsEnabled: false })).toEqual([]);
    expect(brokenIds({ ...reward, betsEnabled: true })).toEqual(['bets:season-reward']);
    expect(brokenIds({ betChannelId: 'b', betsEnabled: true, betResolverRoleIds: ['r'] })).toEqual(['betChannelId', 'bets:resolver:r']);
  });

  test('un mode d\'envoi des passages de niveau n\'est pas un salon', () => {
    for (const levelUpChannelId of ['DM', 'current']) expect(brokenIds({ levelConfig: { levelUpChannelId } })).toEqual([]);
    expect(brokenIds({ levelConfig: { levelUpChannelId: 'c' } })).toEqual(['leveling:level-up']);
  });
});

describe('collectBrokenReferences', () => {
  const guildWith = (loaded: string[], onFetch: string[]) => {
    const cache = new Map(loaded.map((id) => [id, {}]));
    return { channels: { cache, fetch: async () => { for (const id of onFetch) cache.set(id, {}); } }, roles: { cache: new Map() } } as unknown as Guild;
  };

  test('charge les salons du serveur avant de conclure à une suppression', async () => {
    expect(await collectBrokenReferences('g', guildWith([], ['t']), {})).toEqual([]);
    expect((await collectBrokenReferences('g', guildWith(['autre'], []), {})).map((item) => item.id)).toEqual(['ticketChannelId']);
  });

  test('ne signale rien quand Discord ne donne pas la liste des salons', async () => {
    expect(await collectBrokenReferences('g', guildWith([], []), {})).toEqual([]);
  });
});

describe('liens de l\'alerte', () => {
  const read = (file: string) => readFileSync(path.resolve(import.meta.dir, '../../../../..', file), 'utf8');
  // « /* » enveloppe tout le dashboard : il accepterait n'importe quelle adresse.
  const routes = [...read('apps/dashboard/src/App.svelte').matchAll(/path="([^"]+)"/g)].map((match) => match[1] as string).filter((route) => route !== '/*');
  const pageTabs = read('apps/dashboard/src/lib/config/pageTabs.ts');
  const hrefs = [...new Set([...read('apps/bot/src/services/core/settingReferences.ts').matchAll(/href: '([^']+)'/g)].map((match) => match[1] as string))];

  test('chaque lien mène à une page du dashboard', () => {
    expect(hrefs.length).toBeGreaterThan(20);
    const opens = (href: string) => routes.some((route) => (route.endsWith('/*') ? `${href}/`.startsWith(route.slice(0, -1)) : route === href));
    expect(hrefs.filter((href) => !opens(href))).toEqual([]);
  });

  test('un lien vers un onglet nomme un onglet qui existe', () => {
    const unknown = hrefs.filter((href) => {
      const tab = href.slice(href.lastIndexOf('/') + 1);
      const block = pageTabs.split(`  '${href.slice(0, href.lastIndexOf('/'))}': [`)[1]?.split('\n  ],')[0];
      return block !== undefined && !block.includes(`id: '${tab}'`);
    });
    expect(unknown).toEqual([]);
  });
});
