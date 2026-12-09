/**
 * Statistiques de vente d'une loterie, et bilan de toutes les loteries tirées d'un serveur,
 * calculés depuis les achats payés et les gagnants. Lecture seule : rien ne se configure,
 * tout se déduit de ce qui a été vendu et gagné.
 */
import { lotteryOfferTermsKey, type LotteryOffer, type LotteryPrize } from './policy.js';

/** Nombre d'acheteurs rendus par le classement. */
export const LOTTERY_TOP_BUYERS = 5;
/** Loteries tirées prises en compte par le bilan, les plus récentes. */
export const LOTTERY_OVERVIEW_LOTTERIES = 20;
/** Nombre d'habitués rendus par le bilan. */
export const LOTTERY_REGULARS_MAX = 10;

const HOUR_MS = 60 * 60 * 1000;

/** Un achat payé. `offer` est null quand l'offre recopiée ne se relit plus. */
export interface LotterySale {
  userId: string;
  tickets: number;
  offer: LotteryOffer | null;
  createdAt: Date;
}

export interface LotterySalesStats {
  tickets: number;
  purchases: number;
  participants: number;
  /**
   * Ventes par heure pleine (début de l'heure, ISO en UTC), dans l'ordre du temps, heures
   * sans vente omises. Le dashboard les regroupe ensuite par jour ou par heure de la
   * journée dans le fuseau du lecteur.
   */
  timeline: Array<{ hour: string; tickets: number; purchases: number }>;
  /** Par offre, l'apparence du bouton mise à part, de la plus vendue à la moins vendue. */
  offers: Array<{ offer: LotteryOffer; tickets: number; purchases: number }>;
  topBuyers: Array<{ userId: string; tickets: number }>;
  /** Ce que les membres ont payé dans l'économie. */
  revenue: { coins: number; items: Array<{ itemId: string; quantity: number }> };
}

/** Additionne `amount` à la clé `key`, en gardant l'ordre de première apparition. */
function addTo(map: Map<string, number>, key: string, amount: number): void {
  map.set(key, (map.get(key) ?? 0) + amount);
}

export function summarizeLotterySales(sales: readonly LotterySale[]): LotterySalesStats {
  const hours = new Map<number, { tickets: number; purchases: number }>();
  const offers = new Map<string, { offer: LotteryOffer; tickets: number; purchases: number }>();
  const buyers = new Map<string, number>();
  const items = new Map<string, number>();
  let tickets = 0;
  let coins = 0;

  for (const sale of sales) {
    tickets += sale.tickets;
    addTo(buyers, sale.userId, sale.tickets);

    const hour = Math.floor(sale.createdAt.getTime() / HOUR_MS) * HOUR_MS;
    const slot = hours.get(hour) ?? { tickets: 0, purchases: 0 };
    hours.set(hour, { tickets: slot.tickets + sale.tickets, purchases: slot.purchases + 1 });

    const offer = sale.offer;
    if (!offer) continue;
    const key = lotteryOfferTermsKey(offer);
    const row = offers.get(key) ?? { offer, tickets: 0, purchases: 0 };
    offers.set(key, { ...row, tickets: row.tickets + sale.tickets, purchases: row.purchases + 1 });
    if (offer.kind === 'COINS') coins += offer.coins;
    if (offer.kind === 'ITEM') addTo(items, offer.itemId, offer.quantity);
  }

  return {
    tickets,
    purchases: sales.length,
    participants: buyers.size,
    timeline: [...hours.entries()]
      .sort(([a], [b]) => a - b)
      .map(([hour, slot]) => ({ hour: new Date(hour).toISOString(), ...slot })),
    offers: [...offers.values()].sort((a, b) => b.tickets - a.tickets),
    topBuyers: [...buyers.entries()]
      .map(([userId, held]) => ({ userId, tickets: held }))
      .sort((a, b) => b.tickets - a.tickets)
      .slice(0, LOTTERY_TOP_BUYERS),
    revenue: { coins, items: [...items.entries()].map(([itemId, quantity]) => ({ itemId, quantity })) },
  };
}

/** Achat payé d'une loterie du bilan. */
export interface LotteryOverviewSale {
  lotteryId: string;
  userId: string;
  tickets: number;
  offer: LotteryOffer | null;
}

/** Gagnant d'une loterie du bilan. `prize` est null quand le lot recopié ne se relit plus. */
export interface LotteryOverviewWinner {
  lotteryId: string;
  userId: string;
  prize: LotteryPrize | null;
  paidAt: Date | null;
}

export interface LotteryOverview {
  lotteries: number;
  tickets: number;
  participants: number;
  /** Pièces payées en tickets, et pièces rendues par les lots déjà remis. */
  coins: { spent: number; awarded: number };
  /** Une ligne par loterie, dans l'ordre des tirages. */
  trend: Array<{ lotteryId: string; title: string; drawnAt: string; tickets: number; participants: number }>;
  /** Membres qui jouent le plus souvent, puis qui prennent le plus de tickets. */
  regulars: Array<{ userId: string; lotteries: number; tickets: number; wins: number }>;
}

/**
 * Bilan des loteries tirées. Ventes et gagnants d'une loterie absente de `lotteries` sont
 * ignorés : le bilan ne porte que sur les loteries qu'il liste.
 */
export function summarizeLotteryOverview(input: {
  lotteries: ReadonlyArray<{ id: string; title: string; drawnAt: Date }>;
  sales: readonly LotteryOverviewSale[];
  winners: readonly LotteryOverviewWinner[];
}): LotteryOverview {
  const perLottery = new Map(input.lotteries.map((lottery) => [lottery.id, { tickets: 0, buyers: new Set<string>() }]));
  const players = new Map<string, { lotteries: Set<string>; tickets: number; wins: number }>();
  const player = (userId: string) => {
    const found = players.get(userId) ?? { lotteries: new Set<string>(), tickets: 0, wins: 0 };
    players.set(userId, found);
    return found;
  };
  let tickets = 0;
  let spent = 0;
  let awarded = 0;

  for (const sale of input.sales) {
    const lottery = perLottery.get(sale.lotteryId);
    if (!lottery) continue;
    lottery.tickets += sale.tickets;
    lottery.buyers.add(sale.userId);
    const buyer = player(sale.userId);
    buyer.lotteries.add(sale.lotteryId);
    buyer.tickets += sale.tickets;
    tickets += sale.tickets;
    if (sale.offer?.kind === 'COINS') spent += sale.offer.coins;
  }

  for (const winner of input.winners) {
    if (!perLottery.has(winner.lotteryId)) continue;
    player(winner.userId).wins += 1;
    if (winner.paidAt && winner.prize?.kind === 'COINS') awarded += winner.prize.coins;
  }

  return {
    lotteries: input.lotteries.length,
    tickets,
    participants: [...players.values()].filter((entry) => entry.tickets > 0).length,
    coins: { spent, awarded },
    trend: [...input.lotteries]
      .sort((a, b) => a.drawnAt.getTime() - b.drawnAt.getTime())
      .map((lottery) => {
        const sold = perLottery.get(lottery.id) ?? { tickets: 0, buyers: new Set<string>() };
        return { lotteryId: lottery.id, title: lottery.title, drawnAt: lottery.drawnAt.toISOString(), tickets: sold.tickets, participants: sold.buyers.size };
      }),
    regulars: [...players.entries()]
      .filter(([, entry]) => entry.tickets > 0)
      .map(([userId, entry]) => ({ userId, lotteries: entry.lotteries.size, tickets: entry.tickets, wins: entry.wins }))
      .sort((a, b) => b.lotteries - a.lotteries || b.tickets - a.tickets)
      .slice(0, LOTTERY_REGULARS_MAX),
  };
}
