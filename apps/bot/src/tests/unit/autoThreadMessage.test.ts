/** Fils automatiques : numéro du fil, message repris sans droit d'écrire, modérateur absent du cache. */
import { beforeEach, describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import { ChannelType, PermissionFlagsBits, PermissionsBitField, type Client, type Message } from 'discord.js';

const update = mock(async (): Promise<{ threadCount: number } | null> => ({ threadCount: 4 }));
const updateMany = mock(async (_args?: unknown) => ({ count: 1 }));
let ligne: Record<string, unknown> = {};
const mockDb = {
  guild: { findUnique: mock(async () => null) },
  autoThreadConfig: { findMany: mock(async () => [ligne]), update, updateMany },
  autoThreadCreated: { create: mock(async () => ({})) },
};
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { handleAutoThreadMessage } = await import('../../services/features/autoThreadService.js');
const { defaultAutoThreadConfig } = await import('@kotbo/shared');

const client = { user: { id: 'kotbo' } } as unknown as Client;
let serveur = 0;

/** Message texte dans un salon armé ; `droitsBot` et `droitsAuteur` sont ceux du salon. */
function message(droitsBot: bigint[], droitsAuteur: bigint[] = []) {
  const guildId = `autothread-${++serveur}`;
  ligne = { ...defaultAutoThreadConfig(), ...ligne, id: 'c', guildId, channelId: 'salon', position: 0, enabled: true };
  const permissions = (bits: bigint[]) => ({ permissionsIn: () => new PermissionsBitField(bits) });
  const auteur = { ...permissions(droitsAuteur), roles: { cache: new Map() } };
  const guild = { id: guildId, preferredLocale: 'fr', members: { me: permissions(droitsBot), fetch: mock(async () => auteur) } };
  const remove = mock(async () => undefined);
  const reply = mock(async () => ({ id: 'avertissement', delete: async () => undefined }));
  const startThread = mock(async () => ({ id: 'fil' }));
  return {
    remove, reply, startThread,
    message: {
      id: 'msg', guildId, guild, channelId: 'salon', content: 'Bonjour', cleanContent: 'Bonjour',
      author: { id: 'u1', bot: false, username: 'u', displayName: 'u' }, member: null,
      attachments: new Map(), embeds: [], stickers: new Map(), reference: null, createdAt: new Date(), hasThread: false,
      flags: { has: () => false },
      channel: { id: 'salon', name: 'salon', type: ChannelType.GuildText, isThread: () => false, guild },
      delete: remove, reply, startThread,
    } as unknown as Message<true>,
  };
}

const FIL = [PermissionFlagsBits.CreatePublicThreads, PermissionFlagsBits.SendMessagesInThreads];

beforeEach(() => {
  ligne = {};
  update.mockClear();
  updateMany.mockClear();
});

describe('numéro du fil', () => {
  test('rendu quand Discord refuse le fil', async () => {
    const monde = message(FIL);
    monde.startThread.mockRejectedValueOnce(new Error('refusé'));
    expect(await handleAutoThreadMessage(client, monde.message)).toBeNull();
    expect(updateMany).toHaveBeenCalledWith({ where: { id: 'c', threadCount: 4 }, data: { threadCount: { decrement: 1 } } });
  });

  test('base muette : aucun fil plutôt qu\'un fil numéroté 1', async () => {
    const monde = message(FIL);
    update.mockRejectedValueOnce(new Error('base'));
    expect(await handleAutoThreadMessage(client, monde.message)).toBeNull();
    expect(monde.startThread).not.toHaveBeenCalled();
  });
});

describe('message hors sujet', () => {
  const horsSujet = { trigger: 'media', rejectAction: 'delete', rejectDelaySeconds: 3 };

  test('un modérateur absent du cache n\'est pas repris', async () => {
    ligne = horsSujet;
    const monde = message([PermissionFlagsBits.ManageMessages, PermissionFlagsBits.SendMessages], [PermissionFlagsBits.ManageMessages]);
    await handleAutoThreadMessage(client, monde.message);
    expect(monde.reply).not.toHaveBeenCalled();
  });

  test('un membre est averti quand le bot peut écrire', async () => {
    ligne = horsSujet;
    const monde = message([PermissionFlagsBits.ManageMessages, PermissionFlagsBits.SendMessages]);
    await handleAutoThreadMessage(client, monde.message);
    expect(monde.reply).toHaveBeenCalledTimes(1);
  });
});
