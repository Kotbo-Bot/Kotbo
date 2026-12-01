import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Guild } from 'discord.js';

let snapshot: unknown = null;

const prismaMock = {
  guild: {
    findUnique: mock(async () => ({ regulationLockSnapshot: snapshot })),
    update: mock(async (args: { data: { regulationLockSnapshot: unknown } }) => {
      snapshot = args.data.regulationLockSnapshot;
    }),
  },
};

for (const extension of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${extension}`), () => ({
    default: prismaMock,
    prisma: prismaMock,
    prismaRead: prismaMock,
  }));
}

const { applyRegulationLock } = await import('../../services/staff/regulationService.js');

type Overwrites = Record<string, boolean | null>;

function makeChannel(id: string, initial: Overwrites = {}) {
  const views: Overwrites = { ...initial };
  return {
    id,
    name: id,
    views,
    permissionsFor: () => ({ has: () => views.everyone !== false }),
    permissionOverwrites: {
      cache: {
        get: (target: string) =>
          target in views
            ? { allow: { has: () => views[target] === true }, deny: { has: () => views[target] === false } }
            : undefined,
      },
      edit: mock(async (target: string, patch: { ViewChannel: boolean | null }) => {
        views[target] = patch.ViewChannel;
      }),
    },
  };
}

let publicChannel: ReturnType<typeof makeChannel>;
let staffChannel: ReturnType<typeof makeChannel>;
let rulesChannel: ReturnType<typeof makeChannel>;
let guild: Guild;

beforeEach(() => {
  snapshot = null;
  publicChannel = makeChannel('general');
  staffChannel = makeChannel('staff', { everyone: false, moderator: true });
  rulesChannel = makeChannel('rules');
  const channels = new Map([publicChannel, staffChannel, rulesChannel].map((c) => [c.id, c]));
  guild = {
    id: 'guild',
    name: 'guild',
    roles: { everyone: { id: 'everyone' }, cache: new Map([['verified', {}]]) },
    channels: { fetch: async () => channels },
    members: { fetchMe: async () => ({ id: 'bot' }) },
  } as unknown as Guild;
});

describe('applyRegulationLock', () => {
  test('sans masquage antérieur, la désactivation ne touche aucun salon', async () => {
    await applyRegulationLock(guild, 'verified', 'rules', false);

    for (const channel of [publicChannel, staffChannel, rulesChannel]) {
      expect(channel.permissionOverwrites.edit).not.toHaveBeenCalled();
    }
  });

  test('le masquage laisse les salons privés intacts', async () => {
    await applyRegulationLock(guild, 'verified', 'rules', true);

    expect(staffChannel.permissionOverwrites.edit).not.toHaveBeenCalled();
    expect(publicChannel.views).toEqual({ bot: true, verified: true, everyone: false });
    expect(rulesChannel.views).toEqual({ everyone: true });
  });

  test('la désactivation rend les valeurs d’origine', async () => {
    await applyRegulationLock(guild, 'verified', 'rules', true);
    await applyRegulationLock(guild, null, null, false);

    expect(publicChannel.views).toEqual({ bot: null, verified: null, everyone: null });
    expect(rulesChannel.views).toEqual({ everyone: null });
    expect(staffChannel.views).toEqual({ everyone: false, moderator: true });
    expect(snapshot).toEqual([]);
  });

  test('réappliquer ne perd pas les valeurs d’origine', async () => {
    await applyRegulationLock(guild, 'verified', 'rules', true);
    await applyRegulationLock(guild, 'verified', 'rules', true);
    await applyRegulationLock(guild, 'verified', 'rules', false);

    expect(publicChannel.views.everyone).toBeNull();
  });
});
