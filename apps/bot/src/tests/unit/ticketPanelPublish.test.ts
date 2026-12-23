import { describe, expect, test } from 'bun:test';
import { panelDescriptionRoom, publishTicketPanel } from '../../services/features/ticketPanelPublish.js';

const BOT_ID = 'kotbo';

/** Les boutons d'un panneau V2 sont imbriqués : conteneur, rangée, bouton. */
const panel = (...customIds: string[]) => [{ components: [{ content: 'Titre' }, { components: customIds.map((customId) => ({ customId })) }] }];

function fakeChannel(messages: Array<{ id: string; authorId: string; components: unknown[] }>, options: { sendFails?: boolean } = {}) {
  const calls: string[] = [];
  const channel = {
    client: { user: { id: BOT_ID } },
    messages: {
      fetch: async ({ before }: { before: string }) => {
        calls.push(`fetch avant ${before}`);
        return new Map(messages.map((message) => [message.id, {
          author: { id: message.authorId },
          components: message.components,
          delete: async () => { calls.push(`supprime ${message.id}`); },
        }]));
      },
    },
    send: async () => {
      if (options.sendFails) throw new Error('refus de Discord');
      calls.push('envoi');
      return { id: 'nouveau' };
    },
  };
  return { channel: channel as never, calls };
}

const publish = (channel: never, typePanelIds: string[] = []) => publishTicketPanel(channel, {} as never, new Set(typePanelIds));

describe('publication du panneau de tickets', () => {
  test("ne supprime rien quand l'envoi échoue", async () => {
    const { channel, calls } = fakeChannel([{ id: 'ancien', authorId: BOT_ID, components: panel('ticket:open_modal:a') }], { sendFails: true });
    await expect(publish(channel)).rejects.toThrow('refus de Discord');
    expect(calls).toEqual([]);
  });

  test("retire l'ancien panneau de Kotbo une fois le nouveau publié", async () => {
    const { channel, calls } = fakeChannel([
      { id: 'boutons', authorId: BOT_ID, components: panel('ticket:open_modal:a', 'ticket:open_modal:b') },
      { id: 'menu', authorId: BOT_ID, components: panel('ticket:select_type') },
    ]);
    expect(await publish(channel)).toBe(2);
    expect(calls).toEqual(['envoi', 'fetch avant nouveau', 'supprime boutons', 'supprime menu']);
  });

  test("laisse le panneau d'un autre bot et les autres messages de Kotbo", async () => {
    const { channel, calls } = fakeChannel([
      { id: 'johnbot', authorId: 'johnbot', components: panel('ticket:open_modal:a') },
      { id: 'roles', authorId: BOT_ID, components: panel('reaction_role:1') },
      { id: 'annonce', authorId: BOT_ID, components: [] },
    ]);
    expect(await publish(channel)).toBe(0);
    expect(calls).toEqual(['envoi', 'fetch avant nouveau']);
  });

  test('laisse le panneau réservé à un type', async () => {
    const { channel, calls } = fakeChannel([
      { id: 'type', authorId: BOT_ID, components: panel('ticket:open_modal:a') },
      { id: 'general', authorId: BOT_ID, components: panel('ticket:open_modal:a', 'ticket:open_modal:b') },
    ]);
    expect(await publish(channel, ['a'])).toBe(1);
    expect(calls).toContain('supprime general');
    expect(calls).not.toContain('supprime type');
  });
});

describe('place laissée à la description', () => {
  test('le total des textes tient dans la limite de Discord', () => {
    const others = ['t'.repeat(256), 'p'.repeat(2048), undefined];
    const room = panelDescriptionRoom(others);
    expect(room).toBeGreaterThan(1000);
    expect(room + 256 + 2048).toBeLessThan(4000);
  });
});
