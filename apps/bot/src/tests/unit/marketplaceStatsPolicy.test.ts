import { describe, expect, test } from 'bun:test';
import {
  dailySales,
  extendedExpiry,
  minimumBid,
  periodStart,
  suspiciousPairs,
  suspiciousPrices,
  topItems,
  topSellers,
  unitPriceAllowed,
  type MarketSale,
} from '../../services/economy/marketplacePolicy.js';

const NOW = new Date('2026-03-10T15:00:00Z');
let nextId = 0;
const sale = (over: Partial<MarketSale> = {}): MarketSale => ({
  id: `tx-${nextId++}`, itemId: 'epee', upgrade: 0, quantity: 1, price: 100, sellerId: 'a', buyerId: `b${nextId}`, createdAt: NOW, ...over,
});

describe('offres', () => {
  test('la première dépasse la mise de départ, les suivantes suivent le pas', () => {
    expect(minimumBid(100, null, 5)).toBe(101);
    expect(minimumBid(100, 1_000, 5)).toBe(1_050);
  });

  test('une surenchère vaut toujours au moins une pièce de plus', () => {
    expect(minimumBid(1, 3, 5)).toBe(4);
    expect(minimumBid(1, 1_000, 0)).toBe(1_001);
  });

  test('une offre de dernière minute repousse la fin, une offre précoce non', () => {
    const soon = new Date(NOW.getTime() + 60_000);
    const later = new Date(NOW.getTime() + 3_600_000);
    expect(extendedExpiry(soon, NOW, 5)).toEqual(new Date(NOW.getTime() + 300_000));
    expect(extendedExpiry(later, NOW, 5)).toEqual(later);
    expect(extendedExpiry(soon, NOW, 0)).toEqual(soon);
  });
});

test('les bornes de prix portent sur l’exemplaire, pas sur le lot', () => {
  const bounds = { marketMinUnitPrice: 10, marketMaxUnitPrice: 50 };
  expect(unitPriceAllowed(200, 10, bounds)).toBe(true);
  expect(unitPriceAllowed(50, 10, bounds)).toBe(false);
  expect(unitPriceAllowed(501, 10, bounds)).toBe(false);
});

describe('statistiques', () => {
  test('une entrée par jour, jours vides compris', () => {
    expect(periodStart(NOW, 7)).toEqual(new Date('2026-03-04T00:00:00Z'));
    const series = dailySales([sale(), sale({ createdAt: new Date('2026-03-04T00:00:00Z'), price: 40 })], NOW, 7);
    expect(series).toHaveLength(7);
    expect(series[0]).toEqual({ date: '2026-03-04', volume: 40, sales: 1 });
    expect(series[3].sales).toBe(0);
    expect(series[6]).toEqual({ date: '2026-03-10', volume: 100, sales: 1 });
  });

  test('les objets les plus vendus, par niveau de forge, avec leur évolution de prix', () => {
    const items = topItems([sale({ quantity: 3, price: 360 }), sale({ upgrade: 5, price: 900 })], [sale({ price: 100 })]);
    expect(items[0]).toMatchObject({ itemId: 'epee', upgrade: 0, quantity: 3, unitPrice: 120, trendPercent: 20 });
    expect(items[1]).toMatchObject({ upgrade: 5, trendPercent: null });
  });

  test('les vendeurs par volume', () => {
    expect(topSellers([sale(), sale(), sale({ sellerId: 'z', price: 500 })])).toEqual([
      { userId: 'z', sales: 1, volume: 500 },
      { userId: 'a', sales: 2, volume: 200 },
    ]);
  });
});

describe('ventes suspectes', () => {
  test('un prix très loin du prix médian, dans les deux sens', () => {
    const normal = Array.from({ length: 5 }, () => sale());
    const found = suspiciousPrices([...normal, sale({ price: 5_000 }), sale({ price: 2 }), sale({ price: 300 })]);
    expect(found.map((entry) => entry.unitPrice).sort((a, b) => a - b)).toEqual([2, 5_000]);
    expect(found[0].medianPrice).toBe(100);
  });

  test('rien à signaler sans assez de ventes', () => {
    expect(suspiciousPrices([sale(), sale({ price: 9_000 })])).toEqual([]);
  });

  test('deux membres qui s’échangent sans cesse, quel que soit le sens', () => {
    const swaps = Array.from({ length: 5 }, (_, i) => sale(i % 2 ? { sellerId: 'x', buyerId: 'y' } : { sellerId: 'y', buyerId: 'x' }));
    const pairs = suspiciousPairs([...swaps, sale()]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ sales: 5, volume: 500 });
  });
});
