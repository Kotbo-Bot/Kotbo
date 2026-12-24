import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { Events, type Client } from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import { registerEventBusBridge } from '../../events/eventBusBridge.js';

describe('pont des réactions', () => {
  test('message hors cache : auteur lu dans les détails, retenu pour le retrait, bot connu signalé', () => {
    const client = Object.assign(new EventEmitter(), { users: { cache: new Map([['robot', { bot: true }]]) } });
    registerEventBusBridge(client as unknown as Client);
    const seen: unknown[] = [];
    for (const event of ['reaction:add', 'reaction:remove'] as const) {
      kotboEventBus.subscribe(event, async (p) => { seen.push([p.messageAuthorId, p.messageAuthorIsBot]); }, 'test');
    }

    const user = { id: 'lecteur', bot: false };
    for (const authorId of ['auteur', 'robot']) {
      const reaction = { message: { guildId: 'g1', channelId: 'c', id: 'm', author: null }, emoji: { name: '👍' }, count: null };
      client.emit(Events.MessageReactionAdd, reaction, user, { messageAuthorId: authorId });
      client.emit(Events.MessageReactionRemove, reaction, user, {});
    }

    expect(seen).toEqual([['auteur', false], ['auteur', false], ['robot', true], ['robot', true]]);
  });
});
