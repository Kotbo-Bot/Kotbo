/**
 * Règles du marché sans accès base : prix proposé, offres, prolongation, statistiques.
 */

import { LISTING_PRICE_RANGE, MARKET_SETTING_RANGES, type MarketSettings } from '@kotbo/shared';

/** Fenêtre des ventes prises en compte pour le prix moyen. */
export const SUGGESTED_PRICE_WINDOW_DAYS = 30;

/** Majoration du prix boutique par niveau de forge, quand le marché n'a encore rien vendu. */
export const UPGRADE_PRICE_BONUS = 0.25;

export { LISTING_PRICE_RANGE };

/** Bornes de la taxe du marché, en pourcentage du prix de vente. */
export const MARKETPLACE_TAX_RANGE = MARKET_SETTING_RANGES.marketplaceTaxPercent;

/**
 * Part du prix retenue par la taxe, arrondie à l'unité inférieure : sur une petite vente, le
 * vendeur ne perd jamais plus que le taux affiché. Un taux hors bornes est ramené dedans.
 */
export function marketplaceTax(price: number, taxPercent: number): number {
  const rate = Math.min(MARKETPLACE_TAX_RANGE.max, Math.max(MARKETPLACE_TAX_RANGE.min, Math.floor(taxPercent || 0)));
  return Math.floor(Math.max(0, price) * rate / 100);
}

export type PriceSample = { price: number; quantity: number };

export type SuggestedPrice = {
  unitPrice: number;
  /** `market` : moyenne des ventes récentes. `shop` : prix boutique, faute de ventes. */
  source: 'market' | 'shop';
  samples: number;
};

/**
 * Prix unitaire proposé : la moyenne des ventes récentes du même objet au même niveau de
 * forge, pondérée par la quantité. Sans vente, le prix boutique majoré selon la forge : un
 * objet +5 ne doit pas se proposer au prix d'un objet neuf.
 */
export function suggestedUnitPrice(samples: PriceSample[], shopPrice: number, upgrade: number): SuggestedPrice {
  const quantity = samples.reduce((sum, sample) => sum + Math.max(0, sample.quantity), 0);
  if (quantity > 0) {
    const total = samples.reduce((sum, sample) => sum + Math.max(0, sample.price), 0);
    return { unitPrice: Math.max(LISTING_PRICE_RANGE.min, Math.round(total / quantity)), source: 'market', samples: samples.length };
  }

  const base = Math.max(LISTING_PRICE_RANGE.min, Math.round(Math.max(0, shopPrice) * (1 + UPGRADE_PRICE_BONUS * Math.max(0, upgrade))));
  return { unitPrice: base, source: 'shop', samples: 0 };
}

/** Lit un entier positif saisi dans une fenêtre, espaces et séparateurs de milliers tolérés. */
export function parsePositiveInt(raw: string | null | undefined): number | null {
  const cleaned = (raw ?? '').replace(/[\s_.,']/g, '');
  if (!/^\d+$/.test(cleaned)) return null;
  const value = Number.parseInt(cleaned, 10);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Offre minimale : au-dessus de la mise de départ, puis au-dessus de l'offre en cours d'au moins le pas réglé. */
export function minimumBid(price: number, currentBid: number | null | undefined, stepPercent: number): number {
  if (!currentBid) return price + 1;
  return currentBid + Math.max(1, Math.ceil(currentBid * stepPercent / 100));
}

/** Fin d'une enchère après une offre : repoussée si l'offre tombe dans les dernières minutes, jamais avancée. */
export function extendedExpiry(expiresAt: Date, now: Date, antiSnipeMin: number): Date {
  return new Date(Math.max(expiresAt.getTime(), now.getTime() + antiSnipeMin * 60_000));
}

/** Prix par exemplaire dans les bornes du serveur, pour une annonce au prix total donné. */
export function unitPriceAllowed(
  total: number,
  quantity: number,
  settings: Pick<MarketSettings, 'marketMinUnitPrice' | 'marketMaxUnitPrice'>,
): boolean {
  return total >= settings.marketMinUnitPrice * quantity && total <= settings.marketMaxUnitPrice * quantity;
}

const DAY_MS = 86_400_000;
const TOP_SIZE = 5;

export type MarketSale = {
  id: string;
  itemId: string;
  upgrade: number;
  quantity: number;
  price: number;
  sellerId: string;
  buyerId: string;
  createdAt: Date;
};

/** Minuit UTC du premier des `days` jours de la période, aujourd'hui compris. */
export function periodStart(now: Date, days: number): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(today - (days - 1) * DAY_MS);
}

/** Volume et nombre de ventes de chaque jour, jours sans vente compris. */
export function dailySales(sales: MarketSale[], now: Date, days: number): { date: string; volume: number; sales: number }[] {
  const start = periodStart(now, days).getTime();
  const series = Array.from({ length: days }, (_, index) => ({
    date: new Date(start + index * DAY_MS).toISOString().slice(0, 10),
    volume: 0,
    sales: 0,
  }));
  for (const sale of sales) {
    const day = series[Math.floor((sale.createdAt.getTime() - start) / DAY_MS)];
    if (!day) continue;
    day.volume += sale.price;
    day.sales += 1;
  }
  return series;
}

/** Un objet +5 ne se compare pas au même objet neuf. */
const copyKey = (sale: Pick<MarketSale, 'itemId' | 'upgrade'>) => `${sale.itemId}:${sale.upgrade}`;

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const sum = (sales: MarketSale[], field: 'price' | 'quantity') => sales.reduce((total, sale) => total + sale[field], 0);

export type TopItem = {
  itemId: string;
  upgrade: number;
  quantity: number;
  volume: number;
  unitPrice: number;
  /** Écart du prix moyen avec la période précédente, en %. `null` si l'objet ne s'y est pas vendu. */
  trendPercent: number | null;
};

export function topItems(sales: MarketSale[], previous: MarketSale[]): TopItem[] {
  const before = groupBy(previous, copyKey);
  return [...groupBy(sales, copyKey)]
    .map(([key, group]) => {
      const quantity = sum(group, 'quantity');
      const volume = sum(group, 'price');
      const past = before.get(key);
      const average = volume / quantity;
      const pastAverage = past ? sum(past, 'price') / sum(past, 'quantity') : 0;
      return {
        itemId: group[0].itemId,
        upgrade: group[0].upgrade,
        quantity,
        volume,
        unitPrice: Math.round(average),
        trendPercent: pastAverage > 0 ? Math.round((average / pastAverage - 1) * 100) : null,
      };
    })
    .sort((a, b) => b.quantity - a.quantity || b.volume - a.volume)
    .slice(0, TOP_SIZE);
}

export function topSellers(sales: MarketSale[]): { userId: string; sales: number; volume: number }[] {
  return [...groupBy(sales, (sale) => sale.sellerId)]
    .map(([userId, group]) => ({ userId, sales: group.length, volume: sum(group, 'price') }))
    .sort((a, b) => b.volume - a.volume)
    .slice(0, TOP_SIZE);
}

/** Écart au prix médian, dans un sens ou l'autre, qui rend une vente suspecte. */
export const SUSPICIOUS_PRICE_FACTOR = 5;
/** En dessous, le prix médian d'un objet ne veut rien dire. */
export const SUSPICIOUS_MIN_SAMPLES = 5;
/** Ventes entre deux mêmes membres, dans un sens ou l'autre, avant de les signaler. */
export const SUSPICIOUS_PAIR_SALES = 5;
const SUSPICIOUS_MAX = 20;

export type SuspiciousPrice = Omit<MarketSale, 'price' | 'quantity'> & { unitPrice: number; medianPrice: number };
export type SuspiciousPair = { memberIds: [string, string]; sales: number; volume: number };

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Prix très loin du prix médian du même objet : une façon de passer des pièces d'un compte à l'autre. */
export function suspiciousPrices(sales: MarketSale[]): SuspiciousPrice[] {
  const found: SuspiciousPrice[] = [];
  for (const group of groupBy(sales, copyKey).values()) {
    if (group.length < SUSPICIOUS_MIN_SAMPLES) continue;
    const reference = median(group.map((sale) => sale.price / sale.quantity));
    for (const { price, quantity, ...sale } of group) {
      const unit = price / quantity;
      if (unit < reference * SUSPICIOUS_PRICE_FACTOR && unit * SUSPICIOUS_PRICE_FACTOR > reference) continue;
      found.push({ ...sale, unitPrice: Math.round(unit), medianPrice: Math.round(reference) });
    }
  }
  return found.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, SUSPICIOUS_MAX);
}

export function suspiciousPairs(sales: MarketSale[]): SuspiciousPair[] {
  return [...groupBy(sales, (sale) => [sale.sellerId, sale.buyerId].sort().join(':')).values()]
    .filter((group) => group.length >= SUSPICIOUS_PAIR_SALES)
    .map((group) => ({
      memberIds: [group[0].sellerId, group[0].buyerId] as [string, string],
      sales: group.length,
      volume: sum(group, 'price'),
    }))
    .sort((a, b) => b.sales - a.sales)
    .slice(0, SUSPICIOUS_MAX);
}
