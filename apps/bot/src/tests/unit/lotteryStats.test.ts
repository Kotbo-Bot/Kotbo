import { describe, expect, test } from 'bun:test';
import { LOTTERY_TOP_BUYERS, summarizeLotterySales, type LotteryOffer, type LotterySale } from '@kotbo/shared';

const coins: LotteryOffer = { kind: 'COINS', coins: 100, tickets: 1 };
const pack: LotteryOffer = { kind: 'COINS', coins: 400, tickets: 5 };
const sword: LotteryOffer = { kind: 'ITEM', itemId: 'sword', quantity: 2, tickets: 3 };
const free: LotteryOffer = { kind: 'FREE', tickets: 1 };

const sale = (userId: string, offer: LotteryOffer, at: string): LotterySale => ({ userId, tickets: offer.tickets, offer, createdAt: new Date(at) });

describe('summarizeLotterySales', () => {
  test('sans achat, tout est à zéro', () => {
    expect(summarizeLotterySales([])).toEqual({
      tickets: 0,
      purchases: 0,
      participants: 0,
      timeline: [],
      offers: [],
      topBuyers: [],
      revenue: { coins: 0, items: [] },
    });
  });

  test('compte tickets, achats et participants distincts', () => {
    const stats = summarizeLotterySales([
      sale('a', coins, '2026-12-01T10:05:00Z'),
      sale('a', pack, '2026-12-01T10:40:00Z'),
      sale('b', free, '2026-12-02T08:00:00Z'),
    ]);
    expect(stats.tickets).toBe(7);
    expect(stats.purchases).toBe(3);
    expect(stats.participants).toBe(2);
  });

  test('regroupe les ventes par heure pleine, dans l\'ordre du temps', () => {
    const stats = summarizeLotterySales([
      sale('b', free, '2026-12-02T08:59:59Z'),
      sale('a', coins, '2026-12-01T10:05:00Z'),
      sale('a', pack, '2026-12-01T10:40:00Z'),
    ]);
    expect(stats.timeline).toEqual([
      { hour: '2026-12-01T10:00:00.000Z', tickets: 6, purchases: 2 },
      { hour: '2026-12-02T08:00:00.000Z', tickets: 1, purchases: 1 },
    ]);
  });

  test('regroupe par offre sans tenir compte de l\'apparence du bouton', () => {
    const styled: LotteryOffer = { ...coins, button: { label: 'Un ticket', style: 'success' } };
    const stats = summarizeLotterySales([
      sale('a', coins, '2026-12-01T10:00:00Z'),
      sale('b', styled, '2026-12-01T11:00:00Z'),
      sale('c', pack, '2026-12-01T12:00:00Z'),
    ]);
    expect(stats.offers).toEqual([
      { offer: pack, tickets: 5, purchases: 1 },
      { offer: coins, tickets: 2, purchases: 2 },
    ]);
  });

  test('additionne les pièces et les objets encaissés', () => {
    const stats = summarizeLotterySales([
      sale('a', coins, '2026-12-01T10:00:00Z'),
      sale('a', pack, '2026-12-01T10:00:00Z'),
      sale('b', sword, '2026-12-01T10:00:00Z'),
      sale('c', sword, '2026-12-01T10:00:00Z'),
      sale('d', free, '2026-12-01T10:00:00Z'),
    ]);
    expect(stats.revenue).toEqual({ coins: 500, items: [{ itemId: 'sword', quantity: 4 }] });
  });

  test('classe les plus gros acheteurs, limités au top', () => {
    const buyers = Array.from({ length: LOTTERY_TOP_BUYERS + 2 }, (_, index) => `u${index}`);
    const sales = buyers.flatMap((userId, index) =>
      Array.from({ length: index + 1 }, () => sale(userId, coins, '2026-12-01T10:00:00Z')),
    );
    const stats = summarizeLotterySales(sales);
    expect(stats.topBuyers).toHaveLength(LOTTERY_TOP_BUYERS);
    expect(stats.topBuyers[0]).toEqual({ userId: buyers.at(-1)!, tickets: buyers.length });
    expect(stats.topBuyers.map((buyer) => buyer.tickets)).toEqual(
      [...stats.topBuyers.map((buyer) => buyer.tickets)].sort((a, b) => b - a),
    );
  });

  test('un achat à l\'offre illisible compte ses tickets mais aucune offre ni recette', () => {
    const stats = summarizeLotterySales([{ userId: 'a', tickets: 2, offer: null, createdAt: new Date('2026-12-01T10:00:00Z') }]);
    expect(stats.tickets).toBe(2);
    expect(stats.offers).toEqual([]);
    expect(stats.revenue).toEqual({ coins: 0, items: [] });
  });
});
