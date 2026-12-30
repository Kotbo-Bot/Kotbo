import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { Client } from 'discord.js';

let announceChannelId: string | null = 'salon';
const settings = async () => ({ seaSize: 'SMALL', announceChannelId });
mock.module('../../utils/db.js', () => ({ default: { archipelagoConfig: { findUnique: settings } }, prisma: {}, prismaRead: {} }));

const { BOARD_ID, announceSea, newsCard } = await import('../../services/features/archipelago/archipelagoAnnounce');
const { createProgress } = await import('../../services/features/archipelago/archipelagoEngine');
const { generateSea } = await import('../../services/features/archipelago/archipelagoMap');
const { nodesOf } = await import('../helpers/actionNodes');

const sea = generateSea(42, 'SMALL');
const news = { guildId: 'g', seaNumber: 1, seaName: sea.name, news: 'KRAKEN', locale: 'fr', moment: { sea, progress: createProgress(sea), dayKey: '2026-12-30' } } as const;
type Card = ReturnType<typeof newsCard>;

const clientWith = (send: (card: Card) => Promise<unknown>) =>
  ({ channels: { fetch: async () => ({ isSendable: () => true, send }) } }) as unknown as Client;

beforeEach(() => { announceChannelId = 'salon'; });

describe('annonces de L Archipel', () => {
  test('chaque nouvelle porte un titre, sans gras doublé, et le bouton pour prendre la mer', () => {
    for (const kind of ['HALF', 'DONE', 'CLOSED', 'KRAKEN', 'BEATEN', 'RIDDLE', 'TOWN_1', 'TOWN_2', 'TOWN_3', 'RAID', 'RAID_WON', 'RAID_LOST'] as const) {
      const nodes = nodesOf(newsCard({ seaName: 'Test', news: kind, locale: 'fr' }, null));
      const [title] = nodes.flatMap((node) => node.content ?? []);
      expect(title).toStartWith('### ');
      expect(title).not.toContain('**');
      expect(nodes.flatMap((node) => node.custom_id ?? [])).toEqual([BOARD_ID]);
    }
  });

  test('la carte part dans le salon réglé avec son image', async () => {
    const sent: Card[] = [];
    await announceSea(clientWith(async (card) => sent.push(card)), news);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.files).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.components)).toContain(`attachment://${sent[0]!.files[0]!.name}`);
  });

  test('sans le droit de joindre un fichier, elle part sans image ni lien vers elle', async () => {
    const sent: Card[] = [];
    await announceSea(clientWith(async (card) => {
      if (card.files.length > 0) throw new Error('Missing Permissions');
      return sent.push(card);
    }), news);
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]!.components)).not.toContain('attachment://');
  });

  test('sans salon réglé, le repli reçoit la carte', async () => {
    announceChannelId = null;
    const sent: Card[] = [];
    await announceSea(clientWith(async () => { throw new Error('inattendu'); }), news, async (card) => sent.push(card));
    expect(sent).toHaveLength(1);
  });
});
