// Fin de saison : le QG des clans battus apprend lui aussi qui devient chef de clan.
import { describe, expect, mock, test } from 'bun:test';
import type { EmbedBuilder, Guild } from 'discord.js';
import { announceClanLeaders, presentSeasonResults, replaceLeaderRoles } from '../../services/community/clanSeasonLeaders.js';

const clan = (id: string, generalChannelId: string | null = `qg-${id}`) => ({ id, name: `Clan ${id}`, generalChannelId });
const leaders = new Map([
  ['a', { userIds: ['1'], xp: 900 }],
  ['b', { userIds: ['2'], xp: 1500 }],
  ['c', { userIds: ['3', '4'], xp: 200 }],
]);

function fakeGuild(failing: string[] = []) {
  const sent = new Map<string, { title?: string; description?: string; content?: string; pinged?: readonly string[] }>();
  const channel = (id: string) => ({
    isTextBased: () => true,
    send: mock(({ embeds, content, allowedMentions }: { embeds: EmbedBuilder[]; content?: string; allowedMentions?: { users?: readonly string[] } }) => {
      if (failing.includes(id)) return Promise.reject(new Error('Missing Access'));
      sent.set(id, { ...embeds[0]!.data, content, pinged: allowedMentions?.users });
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

  test('seuls les chefs du clan sont notifiés', async () => {
    const { guild, sent } = fakeGuild();
    await announce(guild, [clan('c')]);
    expect(sent.get('qg-c')?.content).toBe('<@3> <@4>');
    expect(sent.get('qg-c')?.pinged).toEqual(['3', '4']);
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

describe('chefs encore présents sur le serveur', () => {
  type Answer = 'present' | 'other-clan' | 'gone' | 'outage';
  const guildWhere = (answers: Record<string, Answer>, clanRoleExists = true) => ({
    roles: { cache: new Set(clanRoleExists ? ['role-a'] : []) },
    members: {
      cache: new Map(),
      fetch: (id: string) => answers[id] === 'present' || answers[id] === 'other-clan'
        ? Promise.resolve({ id, roles: { cache: new Set(answers[id] === 'present' ? ['role-a'] : ['role-b']) } })
        : Promise.reject(Object.assign(new Error(answers[id]), { code: answers[id] === 'gone' ? 10007 : 500 })),
    },
  }) as unknown as Guild;
  const contributions = [['1', 90], ['2', 60], ['3', 30]].map(([userId, xp]) => ({ clanId: 'a', userId: String(userId), xp: Number(xp) }));
  const chiefs = async (answers: Record<string, Answer>, linked: Record<string, string[]> = {}, clanRoleExists = true) =>
    (await presentSeasonResults({
      guild: guildWhere(answers, clanRoleExists),
      clans: [{ id: 'a', roleId: 'role-a' }],
      contributions,
      accountsOf: async (id) => [id, ...(linked[id] ?? [])],
    })).leaders.get('a')?.userIds;

  test('la place passe au meilleur membre encore là', async () => {
    expect(await chiefs({ 1: 'present' })).toEqual(['1']);
    expect(await chiefs({ 1: 'gone', 2: 'gone', 3: 'present' })).toEqual(['3']);
    expect(await chiefs({ 1: 'gone', 2: 'gone', 3: 'gone' })).toBeUndefined();
  });

  test('un compte lié encore là garde la place, et c\'est lui qui est sacré', async () => {
    expect(await chiefs({ 1: 'gone', 9: 'present', 2: 'present' }, { 1: ['9'] })).toEqual(['9']);
  });

  test('qui a changé de clan ne devient pas chef de l\'ancien', async () => {
    expect(await chiefs({ 1: 'other-clan', 2: 'present' })).toEqual(['2']);
    expect(await chiefs({ 1: 'other-clan', 9: 'present', 2: 'present' }, { 1: ['9'] })).toEqual(['9']);
  });

  test('un rôle de clan supprimé n\'écarte personne', async () => {
    expect(await chiefs({ 1: 'other-clan', 2: 'present' }, {}, false)).toEqual(['1']);
  });

  test('une panne de Discord ne détrône personne', async () => {
    expect(await chiefs({ 1: 'outage' })).toEqual(['1']);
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
