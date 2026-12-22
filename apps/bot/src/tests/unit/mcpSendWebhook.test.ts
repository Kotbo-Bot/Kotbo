/* eslint-disable @typescript-eslint/no-explicit-any -- doubles de test */
import { describe, expect, test } from 'bun:test';
import { ChannelType, MessageFlags } from 'discord.js';
import { registerWriteMessagesTools } from '../../api/mcp/tools/write-messages.js';

describe('send_message par webhook', () => {
  test('prend le nom et le logo du serveur par défaut', async () => {
    const sent: any[] = [];
    const channel: any = {
      id: '1', name: 'annonces', type: ChannelType.GuildText,
      isTextBased: () => true, isThread: () => false,
      client: { user: { id: 'bot' } },
      guild: { name: 'Mon serveur', iconURL: () => 'https://cdn.discordapp.com/icons/1/a.png' },
      fetchWebhooks: async () => [],
      createWebhook: async () => ({ send: async (body: any) => (sent.push(body), { id: '2' }) }),
    };
    const cache: any = new Map([[channel.id, channel]]);
    cache.find = (fn: any) => [...cache.values()].find(fn);
    cache.filter = (fn: any) => [...cache.values()].filter(fn);
    const handlers: Record<string, any> = {};
    registerWriteMessagesTools({
      server: { registerTool: (name: string, _def: unknown, handler: unknown) => { handlers[name] = handler; } },
      guildId: 'g',
      client: { guilds: { cache: new Map([['g', { channels: { cache } }]]) }, channels: { cache } },
      shouldRegister: () => true,
      guard: (_permission: string, handler: unknown) => handler,
      audit: async () => {},
    } as any);

    const result = await handlers.send_message({ channel: '<#1>', content: 'salut', format: 'v2', webhook: {} });

    expect(result.isError).toBeFalsy();
    expect(sent[0]).toMatchObject({
      username: 'Mon serveur',
      avatarURL: 'https://cdn.discordapp.com/icons/1/a.png',
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: ['users', 'roles'] },
    });
  });
});
