// Fin de saison : le QG des clans battus apprend lui aussi qui devient chef de clan.
import { describe, expect, mock, test } from 'bun:test';
import type { EmbedBuilder, Guild } from 'discord.js';
import { announceClanLeaders, replaceLeaderRoles } from '../../services/community/clanSeasonLeaders.js';

const clan = (id: string, generalChannelId: string | null = `qg-${id}`) => ({ id, name: `Clan ${id}`, generalChannelId });
const leaders = new Map([
  ['a', { userIds: ['1'], xp: 900 }],
  ['b', { userIds: ['2'], xp: 1500 }],
  ['c', { userIds: ['3', '4'], xp: 200 }],
]);

function fakeGuild(failing: string[] = []) {
  const sent = new Map<string, { title?: string; description?: string }>();
  const channel = (id: string) => ({
    isTextBased: () => true,
    send: mock(({ embeds }: { embeds: EmbedBuilder[] }) => {
      if (failing.includes(id)) return Promise.reject(new Error('Missing Access'));
      sent.set(id, embeds[0]!.data);
      return Promise.resolve({});
    }),
  });
  const guild = {
    channels: { cache: { get: channel }, fetch: () => Promise.resolve(null) },
  } as unknown as Guild;
  return { guild, sent };
}

const announce = (guild: Guild, clans: ReturnType<typeof clan>[]) =>
  announceClanLeaders({ guild, clans, leaders, season: 4, locale: 'fr' });

describe('annonce des chefs de clan dans les QG', () => {
  test('chaque clan reçoit le nom de son propre chef', async () => {
    const { guild, sent } = fakeGuild();
    await announce(guild, [clan('a'), clan('b')]);
    expect(sent.get('qg-a')?.title).toContain('Clan a');
    expect(sent.get('qg-a')?.description).toContain('<@1>');
    expect(sent.get('qg-b')?.description).toContain('<@2>');
    expect(sent.get('qg-b')?.description).not.toContain('<@1>');
  });

  test('des ex æquo sont tous nommés', async () => {
    const { guild, sent } = fakeGuild();
    await announce(guild, [clan('c')]);
    expect(sent.get('qg-c')?.description).toContain('<@3>, <@4>');
  });

  test('ni QG ni chef : aucun message', async () => {
    const { guild, sent } = fakeGuild();
    await announce(guild, [clan('a', null), clan('sans-chef')]);
    expect(sent.size).toBe(0);
  });

  test('un QG qui refuse le message n\'empêche pas les suivants', async () => {
    const { guild, sent } = fakeGuild(['qg-a']);
    await announce(guild, [clan('a'), clan('b')]);
    expect([...sent.keys()]).toEqual(['qg-b']);
  });
});

describe('rôles de chef de clan', () => {
  function guildWithRoles(holders: Record<string, string[]>) {
    const held = new Map(Object.entries(holders).map(([role, users]) => [role, new Set(users)]));
    const member = (id: string) => ({
      user: { tag: id },
      roles: {
        add: (role: string) => Promise.resolve(held.get(role)?.add(id)),
        remove: (role: string) => Promise.resolve(held.get(role)?.delete(id)),
      },
    });
    const guild = {
      roles: {
        cache: { get: (role: string) => held.has(role) ? { members: new Map([...held.get(role)!].map((id) => [id, member(id)])) } : undefined },
        fetch: () => Promise.resolve(null),
      },
      members: { cache: { get: member } },
    } as unknown as Guild;
    return { guild, held };
  }
  const replace = (guild: Guild, clans: Array<{ id: string; name: string; leaderRoleId: string | null }>) =>
    replaceLeaderRoles({ guild, clans, leaders, removeReason: 'fin', addReason: (name) => name });

  test('les anciens chefs laissent la place à tous les ex æquo', async () => {
    const { guild, held } = guildWithRoles({ chef: ['ancien'] });
    await replace(guild, [{ id: 'c', name: 'C', leaderRoleId: 'chef' }, { id: 'a', name: 'A', leaderRoleId: null }]);
    expect([...held.get('chef')!]).toEqual(['3', '4']);
  });

  test('un rôle de chef commun à deux clans garde les chefs des deux', async () => {
    const { guild, held } = guildWithRoles({ chef: ['ancien'] });
    await replace(guild, [{ id: 'a', name: 'A', leaderRoleId: 'chef' }, { id: 'b', name: 'B', leaderRoleId: 'chef' }]);
    expect([...held.get('chef')!]).toEqual(['1', '2']);
  });
});
