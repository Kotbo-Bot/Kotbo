import { describe, expect, test } from 'bun:test';
import {
  LOTTERY_REGULARS_MAX,
  summarizeLotteryOverview,
  type LotteryOffer,
  type LotteryOverviewSale,
  type LotteryOverviewWinner,
  type LotteryPrize,
} from '@kotbo/shared';

const coins: LotteryOffer = { kind: 'COINS', coins: 100, tickets: 1 };
const pack: LotteryOffer = { kind: 'COINS', coins: 400, tickets: 5 };
const free: LotteryOffer = { kind: 'FREE', tickets: 1 };
const jackpot: LotteryPrize = { kind: 'COINS', coins: 1000 };
const drawing: LotteryPrize = { kind: 'CUSTOM', label: 'Un dessin' };

const lottery = (id: string, drawnAt: string) => ({ id, title: `Loterie ${id}`, drawnAt: new Date(drawnAt) });
const sale = (lotteryId: string, userId: string, offer: LotteryOffer): LotteryOverviewSale => ({ lotteryId, userId, tickets: offer.tickets, offer });
const winner = (lotteryId: string, userId: string, prize: LotteryPrize, paid = true): LotteryOverviewWinner => ({
  lotteryId,
  userId,
  prize,
  paidAt: paid ? new Date('2026-12-05T10:00:00Z') : null,
});

describe('summarizeLotteryOverview', () => {
  test('sans loterie tirée, tout est à zéro', () => {
    expect(summarizeLotteryOverview({ lotteries: [], sales: [], winners: [] })).toEqual({
      lotteries: 0,
      tickets: 0,
      participants: 0,
      coins: { spent: 0, awarded: 0 },
      trend: [],
      regulars: [],
    });
  });

  test('additionne les loteries, compte chaque participant une fois', () => {
    const overview = summarizeLotteryOverview({
      lotteries: [lottery('l1', '2026-12-01T20:00:00Z'), lottery('l2', '2026-12-08T20:00:00Z')],
      sales: [sale('l1', 'a', coins), sale('l1', 'b', pack), sale('l2', 'a', free)],
      winners: [],
    });
    expect(overview.lotteries).toBe(2);
    expect(overview.tickets).toBe(7);
    expect(overview.participants).toBe(2);
  });

  test('ignore les ventes et gagnants d une loterie hors du bilan', () => {
    const overview = summarizeLotteryOverview({
      lotteries: [lottery('l1', '2026-12-01T20:00:00Z')],
      sales: [sale('l1', 'a', coins), sale('autre', 'b', pack)],
      winners: [winner('autre', 'b', jackpot)],
    });
    expect(overview.tickets).toBe(1);
    expect(overview.participants).toBe(1);
    expect(overview.coins).toEqual({ spent: 100, awarded: 0 });
  });

  test('pièces dépensées en tickets, pièces redistribuées par les lots remis', () => {
    const overview = summarizeLotteryOverview({
      lotteries: [lottery('l1', '2026-12-01T20:00:00Z')],
      sales: [sale('l1', 'a', coins), sale('l1', 'b', pack), sale('l1', 'c', free)],
      winners: [winner('l1', 'a', jackpot), winner('l1', 'b', jackpot, false), winner('l1', 'c', drawing)],
    });
    // Le lot de b n'est pas encore remis : il n'est pas compté.
    expect(overview.coins).toEqual({ spent: 500, awarded: 1000 });
  });

  test('évolution dans l ordre des tirages, avec tickets et participants de chacun', () => {
    const overview = summarizeLotteryOverview({
      lotteries: [lottery('l2', '2026-12-08T20:00:00Z'), lottery('l1', '2026-12-01T20:00:00Z')],
      sales: [sale('l1', 'a', coins), sale('l2', 'a', pack), sale('l2', 'b', coins), sale('l2', 'a', coins)],
      winners: [],
    });
    expect(overview.trend).toEqual([
      { lotteryId: 'l1', title: 'Loterie l1', drawnAt: '2026-12-01T20:00:00.000Z', tickets: 1, participants: 1 },
      { lotteryId: 'l2', title: 'Loterie l2', drawnAt: '2026-12-08T20:00:00.000Z', tickets: 7, participants: 2 },
    ]);
  });

  test('une loterie sans vente reste dans l évolution, à zéro', () => {
    const overview = summarizeLotteryOverview({ lotteries: [lottery('l1', '2026-12-01T20:00:00Z')], sales: [], winners: [] });
    expect(overview.trend).toEqual([{ lotteryId: 'l1', title: 'Loterie l1', drawnAt: '2026-12-01T20:00:00.000Z', tickets: 0, participants: 0 }]);
  });

  test('habitués : d abord le nombre de loteries jouées, puis les tickets, avec les lots gagnés', () => {
    const overview = summarizeLotteryOverview({
      lotteries: [lottery('l1', '2026-12-01T20:00:00Z'), lottery('l2', '2026-12-08T20:00:00Z')],
      sales: [
        sale('l1', 'a', coins), sale('l2', 'a', coins),
        sale('l1', 'b', pack),
        sale('l1', 'c', coins), sale('l1', 'c', coins), sale('l2', 'c', coins),
      ],
      winners: [winner('l1', 'b', jackpot), winner('l2', 'c', drawing, false)],
    });
    expect(overview.regulars).toEqual([
      { userId: 'c', lotteries: 2, tickets: 3, wins: 1 },
      { userId: 'a', lotteries: 2, tickets: 2, wins: 0 },
      { userId: 'b', lotteries: 1, tickets: 5, wins: 1 },
    ]);
  });

  test('le classement des habitués est borné', () => {
    const sales = Array.from({ length: LOTTERY_REGULARS_MAX + 3 }, (_, index) => sale('l1', `m${index}`, coins));
    const overview = summarizeLotteryOverview({ lotteries: [lottery('l1', '2026-12-01T20:00:00Z')], sales, winners: [] });
    expect(overview.regulars).toHaveLength(LOTTERY_REGULARS_MAX);
  });
});
