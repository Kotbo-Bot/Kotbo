import { describe, expect, test } from 'bun:test';
import { DiscordAPIError, type MessageCreateOptions } from 'discord.js';
import { clipText, FALLBACK_EMOJI, panelDescriptionRoom, panelMediaUrl, panelTypes, publishTicketPanel, sendPanelMessage } from '../../services/features/ticketPanelPublish.js';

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

describe('refus du panneau par Discord', () => {
  const refus = (errors: unknown) => new DiscordAPIError(
    { code: 50035, message: 'Invalid Form Body', errors } as never,
    50035, 400, 'POST', '/channels/1/messages', { body: undefined, files: undefined },
  );
  /** Erreur placée au chemin donné, dans la forme que renvoie Discord. */
  const erreurA = (chemin: string, code: string): unknown =>
    chemin.split('.').reduceRight<unknown>((node, key) => ({ [key]: node }), { _errors: [{ code, message: '' }] });

  const payload = () => ({
    flags: 32768,
    components: [{
      toJSON: () => ({
        type: 17,
        components: [
          { type: 10, content: 'Titre' },
          { type: 1, components: [{ type: 2, emoji: { name: '\u{1F527}' } }, { type: 2, emoji: { id: '1', name: 'supprime' } }] },
        ],
      }),
    }],
  }) as unknown as MessageCreateOptions;

  function salon(...refusals: Error[]) {
    const envois: MessageCreateOptions[] = [];
    return {
      envois,
      send: async (message: MessageCreateOptions) => {
        envois.push(message);
        const refusal = refusals.shift();
        if (refusal) throw refusal;
        return { id: 'nouveau' };
      },
    };
  }
  const EMOJI = 'components.0.components.1.components.1.emoji.id';
  const emojisDe = (message: MessageCreateOptions) =>
    (message.components as unknown as Array<{ components: Array<{ components: Array<{ emoji: unknown }> }> }>)[0].components[1].components.map((b) => b.emoji);

  test('remplace le seul emoji refusé et renvoie le panneau', async () => {
    const channel = salon(refus(erreurA(EMOJI, 'BUTTON_COMPONENT_INVALID_EMOJI')));
    expect(await sendPanelMessage(channel, payload())).toEqual({ id: 'nouveau' });
    expect(channel.envois).toHaveLength(2);
    expect(emojisDe(channel.envois[1])).toEqual([{ name: '\u{1F527}' }, { name: FALLBACK_EMOJI }]);
    expect(channel.envois[1].flags).toBe(32768);
  });

  test("remplace l'emoji d'une option de menu", async () => {
    const menu = { components: [{ components: [{ options: [{ emoji: { name: 'texte' } }] }] }] } as unknown as MessageCreateOptions;
    const channel = salon(refus(erreurA('components.0.components.0.options.0.emoji.name', 'COMPONENT_INVALID_EMOJI')));
    await sendPanelMessage(channel, menu);
    expect(JSON.stringify(channel.envois[1])).toContain(FALLBACK_EMOJI);
  });

  test("s'arrête quand Discord refuse encore le même emoji", async () => {
    const channel = salon(...Array.from({ length: 5 }, () => refus(erreurA(EMOJI, 'COMPONENT_INVALID_EMOJI'))));
    await expect(sendPanelMessage(channel, payload())).rejects.toThrow('Discord refuse un élément du panneau');
    expect(channel.envois).toHaveLength(2);
  });

  test("nomme l'image refusée, même après un emoji remplacé", async () => {
    const channel = salon(
      refus(erreurA(EMOJI, 'COMPONENT_INVALID_EMOJI')),
      refus(erreurA('components.0.components.2.items.0.media.url', 'URL_TYPE_INVALID_URL')),
    );
    await expect(sendPanelMessage(channel, payload())).rejects.toThrow('image du panneau');
  });

  test('nomme le texte refusé', async () => {
    const channel = salon(refus(erreurA('components.0.components.0.content', 'BASE_TYPE_BAD_LENGTH')));
    await expect(sendPanelMessage(channel, payload())).rejects.toThrow('vide ou trop long');
  });

  test('laisse passer telle quelle une autre erreur', async () => {
    const panne = new Error('réseau');
    const channel = salon(panne);
    await expect(sendPanelMessage(channel, payload())).rejects.toBe(panne);
    expect(channel.envois).toHaveLength(1);
  });
});

describe('préparation du panneau', () => {
  test("une coupe ne laisse pas de moitié d'emoji", () => {
    expect(clipText(`ab${FALLBACK_EMOJI}`, 3)).toBe('ab');
    expect(clipText(`ab${FALLBACK_EMOJI}`, 4)).toBe(`ab${FALLBACK_EMOJI}`);
  });

  test('écarte une adresse que Discord refuserait', () => {
    expect(panelMediaUrl(' https://exemple.fr/a.png ')).toBe('https://exemple.fr/a.png');
    for (const url of [null, '', '/uploads/a.png', 'exemple.fr/a.png', 'https://a b.png', 'https://', `https://a.fr/${'x'.repeat(2048)}`]) {
      expect(panelMediaUrl(url)).toBeNull();
    }
  });

  test('retire les identifiants en double et refuse au-delà de 25 types', () => {
    expect(panelTypes([{ id: 'a', n: 1 }, { id: 'b', n: 2 }, { id: 'a', n: 3 }])).toEqual([{ id: 'a', n: 1 }, { id: 'b', n: 2 }]);
    expect(() => panelTypes(Array.from({ length: 26 }, (_, i) => ({ id: String(i) })))).toThrow('25 types');
  });
});
