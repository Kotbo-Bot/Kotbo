import { describe, expect, mock, test } from 'bun:test';
import path from 'node:path';
import type { Client, Message } from 'discord.js';

const regle = (patch: Record<string, unknown>) => ({
  id: 'r1', trigger: 'bonjour', matchType: 'CONTAINS', response: 'Salut !', responseDestination: 'CHANNEL', cooldownSeconds: 0, cooldownScope: 'CHANNEL', ...patch,
});
let regles: unknown[] = [];
const updateMany = mock(async () => ({ count: 1 }));
const mockDb = { autoResponse: { findMany: async () => regles, updateMany } };
for (const ext of ['ts', 'js']) {
  mock.module(path.resolve(import.meta.dir, `../../utils/db.${ext}`), () => ({ default: mockDb, prisma: mockDb, prismaRead: mockDb }));
}

const { claimAutoResponseCooldown, handleAutoResponse, handleFormTrigger, invalidateAutoResponseCache } = await import('../../services/features/autoResponseService.js');

describe('claimAutoResponseCooldown', () => {
  const ici = { channelId: 'c1', userId: 'u1' };

  test('sans délai, toujours libre', () => {
    const item = { id: 'a', cooldownSeconds: 0, cooldownScope: 'CHANNEL' };
    expect(claimAutoResponseCooldown(item, ici, 0)).toBe(true);
    expect(claimAutoResponseCooldown(item, ici, 0)).toBe(true);
  });

  test('par salon : bloque tout le salon jusqu\'à la fin du délai, pas les autres', () => {
    const item = { id: 'b', cooldownSeconds: 60, cooldownScope: 'CHANNEL' };
    expect(claimAutoResponseCooldown(item, ici, 1000)).toBe(true);
    expect(claimAutoResponseCooldown(item, { channelId: 'c1', userId: 'u2' }, 60_999)).toBe(false);
    expect(claimAutoResponseCooldown(item, { channelId: 'c2', userId: 'u1' }, 2000)).toBe(true);
    expect(claimAutoResponseCooldown(item, ici, 61_000)).toBe(true);
  });

  test('par membre : suit le membre dans tous les salons', () => {
    const item = { id: 'c', cooldownSeconds: 60, cooldownScope: 'MEMBER' };
    expect(claimAutoResponseCooldown(item, ici, 1000)).toBe(true);
    expect(claimAutoResponseCooldown(item, { channelId: 'c2', userId: 'u1' }, 2000)).toBe(false);
    expect(claimAutoResponseCooldown(item, { channelId: 'c1', userId: 'u2' }, 2000)).toBe(true);
  });
});

describe('handleAutoResponse avec délai', () => {
  test('la règle en pause ne répond ni ne compte, la suivante garde sa chance', async () => {
    regles = [regle({ id: 'pause', cooldownSeconds: 60 }), regle({ id: 'suite', trigger: 'bon', response: 'Suite' })];
    invalidateAutoResponseCache('g1');
    const envois: unknown[] = [];
    const message = {
      guildId: 'g1', channelId: 'salon', content: 'bonjour', author: { id: 'u1', bot: false, username: 'u' },
      member: { id: 'u1', displayName: 'u', user: { username: 'u' } },
      channel: { isTextBased: () => true, isSendable: () => true },
      reply: async (payload: unknown) => { envois.push(payload); },
    } as unknown as Message;

    await handleAutoResponse(message);
    await handleAutoResponse(message);

    expect(envois.map((envoi) => (envoi as { content: string }).content)).toEqual(['Salut !', 'Suite']);
    expect(updateMany.mock.calls.map(([args]: unknown[]) => (args as { where: { id: string } }).where.id)).toEqual(['pause', 'suite']);
  });
});

describe('réponse envoyée', () => {
  /** Ce que reçoit le salon quand `pseudo` déclenche une règle qui répond `response`. */
  async function reponseA(response: string, pseudo = 'u') {
    regles = [regle({ response })];
    invalidateAutoResponseCache('g2');
    const envois: Array<{ content?: string; embeds?: Array<{ data: unknown }>; allowedMentions?: unknown }> = [];
    await handleAutoResponse({
      guildId: 'g2', channelId: 'salon', content: 'bonjour', author: { id: 'u1', bot: false, username: 'u' },
      member: { id: 'u1', displayName: pseudo, user: { username: 'u' } },
      channel: { isTextBased: () => true, isSendable: () => true },
      reply: async (payload: never) => { envois.push(payload); },
    } as unknown as Message);
    return envois;
  }

  test('textes pondérés tous à 0 : rien n\'est envoyé', async () => {
    expect(await reponseA('[{"message":"a","weight":0}]')).toEqual([]);
  });

  test('un guillemet dans le pseudo ne change pas l\'embed', async () => {
    const [envoi] = await reponseA('{"title":"Bienvenue {username}"}', 'x","description":"piège');
    expect(envoi.embeds?.[0].data).toEqual({ title: 'Bienvenue x","description":"piège' });
  });

  test('un pseudo qui cite un rôle ne le notifie pas, un rôle écrit par le staff si', async () => {
    const [envoi] = await reponseA('{user} {username} <@&111>', '<@&222>');
    expect(envoi.content).toBe('<@u1> <@&222> <@&111>');
    expect(envoi.allowedMentions).toEqual({ parse: [], roles: ['111'], users: ['u1'], repliedUser: true });
  });
});

describe('formulaires', () => {
  test('filtres de rôle, délai et actions avancées s\'appliquent aussi', async () => {
    const send = mock(async () => undefined);
    const member = { id: 'u1', user: { id: 'u1', username: 'u', send }, roles: { cache: { some: (test: (role: { id: string }) => boolean) => [{ id: 'membre' }].some(test) } } };
    const guild = { id: 'g3', preferredLocale: 'fr', members: { cache: new Map([['u1', member]]) } };
    const client = { guilds: { cache: new Map([['g3', guild]]) } } as unknown as Client;
    const formulaire = { triggerType: 'FORM', enabled: true, formId: 'f1', formQuestionLabel: 'Motif', response: null };
    regles = [
      regle({ ...formulaire, id: 'interdite', bannedRoleIds: ['membre'], actions: { sendDm: 'non' } }),
      regle({ ...formulaire, id: 'permise', cooldownSeconds: 60, actions: { sendDm: 'oui' } }),
    ];
    invalidateAutoResponseCache('g3');

    await handleFormTrigger('g3', 'u1', 'f1', { Motif: 'bonjour' }, client);
    await handleFormTrigger('g3', 'u1', 'f1', { Motif: 'bonjour' }, client);

    expect(send.mock.calls).toEqual([['oui']] as never);
  });
});
