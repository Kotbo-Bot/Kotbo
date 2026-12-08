/**
 * Statistiques de vente d'une loterie, calculées depuis ses achats payés. Lecture seule :
 * rien ne se configure, tout se déduit de ce qui a été vendu.
 */
import { lotteryOfferTermsKey, type LotteryOffer } from './policy.js';

/** Nombre d'acheteurs rendus par le classement. */
export const LOTTERY_TOP_BUYERS = 5;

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
