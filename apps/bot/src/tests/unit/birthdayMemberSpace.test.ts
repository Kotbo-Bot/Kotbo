import { describe, expect, mock, test } from 'bun:test';

const GUILD = '111111111111111111';
let enabled = true;
let elsewhere = false;

mock.module('../../utils/db.js', () => ({ default: {}, prisma: {}, prismaRead: {} }));
mock.module('../../services/core/moduleGate.js', () => ({ isModuleEnabled: async () => enabled }));
mock.module('../../services/system/customDomain.js', () => ({
  isOutOfDomainScope: () => false,
  isDomainOnlyElsewhere: () => elsewhere,
}));
mock.module('../../services/features/birthdayService.js', () => ({ BIRTHDAY_MODULE: 'birthdays', getBirthday: async () => null }));

const { resolveBirthdayGuild } = await import('../../services/features/birthdayMemberSpace');

const client = (isMember: boolean) => ({
  guilds: {
    cache: new Map([[GUILD, {
      name: 'Serveur',
      iconURL: () => null,
      members: { fetch: async () => { if (!isMember) throw new Error('Unknown Member'); return {}; } },
    }]]),
  },
}) as never;

describe('resolveBirthdayGuild', () => {
  test('un membre voit le serveur', async () => {
    expect(await resolveBirthdayGuild(client(true), 'u', GUILD)).toMatchObject({ guildId: GUILD, guildName: 'Serveur' });
  });

  test('refuse un non-membre, un module éteint, un serveur réservé à son domaine, un identifiant farfelu', async () => {
    expect(await resolveBirthdayGuild(client(false), 'u', GUILD)).toBeNull();
    enabled = false;
    expect(await resolveBirthdayGuild(client(true), 'u', GUILD)).toBeNull();
    enabled = true;
    elsewhere = true;
    expect(await resolveBirthdayGuild(client(true), 'u', GUILD)).toBeNull();
    elsewhere = false;
    expect(await resolveBirthdayGuild(client(true), 'u', 'abc')).toBeNull();
  });
});
