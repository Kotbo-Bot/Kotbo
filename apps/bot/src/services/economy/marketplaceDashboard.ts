/** Lectures et réglages du marché pour le dashboard. */

import { marketSettings, type MarketSettings } from '@kotbo/shared';
import type { Prisma } from '@prisma/client';
import prisma, { prismaRead } from '../../utils/db.js';
import { getOrCreateEconomyConfig } from '../features/economyService.js';
import { attachItemsToListings } from './marketplaceService.js';
import { dailySales, periodStart, suspiciousPairs, suspiciousPrices, topItems, topSellers } from './marketplacePolicy.js';

export const MARKET_PAGE_SIZE = 20;
/** Ventes lues par période : au-delà, les classements portent sur les plus récentes. */
const STATS_SALES_MAX = 10_000;
const SEARCH_MATCH_MAX = 200;

export const MARKET_SORTS = {
  recent: { createdAt: 'desc' },
  ending: { expiresAt: 'asc' },
  price_asc: { price: 'asc' },
  price_desc: { price: 'desc' },
} as const satisfies Record<string, Prisma.MarketplaceListingOrderByWithRelationInput>;
export type MarketSort = keyof typeof MARKET_SORTS;

export type MarketListQuery = { page: number; search: string };

/** Objets et membres dont le nom contient la recherche ; l'annonce ne porte que leurs identifiants. */
async function searchMatches(guildId: string, search: string): Promise<{ itemIds: string[]; userIds: string[] } | null> {
  if (!search) return null;
  const contains = { contains: search, mode: 'insensitive' } as const;
  const [items, members] = await Promise.all([
    prismaRead.rpgItem.findMany({
      where: { OR: [{ guildId: null }, { guildId }], name: contains },
      select: { id: true },
      take: SEARCH_MATCH_MAX,
    }),
    prismaRead.memberProfile.findMany({
      where: { guildId, OR: [{ displayName: contains }, { globalName: contains }, { username: contains }] },
      select: { userId: true },
      take: SEARCH_MATCH_MAX,
    }),
  ]);
  return { itemIds: items.map((item) => item.id), userIds: [...members.map((member) => member.userId), search] };
}

const activeWhere = (guildId: string) => ({ guildId, status: 'ACTIVE', expiresAt: { gt: new Date() } }) as const;

export async function getMarketOverview(guildId: string) {
  const [activeListings, totals] = await Promise.all([
    prismaRead.marketplaceListing.count({ where: activeWhere(guildId) }),
    prismaRead.marketplaceTransaction.aggregate({ where: { guildId }, _count: true, _sum: { price: true, tax: true } }),
  ]);
  return {
    activeListings,
    totalTransactions: totals._count,
    totalVolume: totals._sum.price ?? 0,
    totalTax: totals._sum.tax ?? 0,
  };
}

export async function getMarketListingsPage(
  guildId: string,
  { page, search, type, sort }: MarketListQuery & { type?: 'FIXED_PRICE' | 'AUCTION'; sort: MarketSort },
) {
  const matches = await searchMatches(guildId, search);
  const where: Prisma.MarketplaceListingWhereInput = {
    ...activeWhere(guildId),
    ...(type ? { type } : {}),
    ...(matches
      ? { OR: [{ itemId: { in: matches.itemIds } }, { sellerId: { in: matches.userIds } }, { bidderId: { in: matches.userIds } }] }
      : {}),
  };
  // Base primaire : la liste se relit juste après un retrait, qu'une réplique en retard montrerait encore.
  const [rows, total] = await Promise.all([
    prisma.marketplaceListing.findMany({
      where,
      orderBy: [MARKET_SORTS[sort], { id: 'asc' }],
      skip: page * MARKET_PAGE_SIZE,
      take: MARKET_PAGE_SIZE,
    }),
    prisma.marketplaceListing.count({ where }),
  ]);
  return { rows: await attachItemsToListings(rows), total, pageSize: MARKET_PAGE_SIZE };
}

export async function getMarketHistoryPage(guildId: string, { page, search }: MarketListQuery) {
  const matches = await searchMatches(guildId, search);
  const where: Prisma.MarketplaceTransactionWhereInput = {
    guildId,
    ...(matches
      ? { OR: [{ itemId: { in: matches.itemIds } }, { sellerId: { in: matches.userIds } }, { buyerId: { in: matches.userIds } }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prismaRead.marketplaceTransaction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: page * MARKET_PAGE_SIZE,
      take: MARKET_PAGE_SIZE,
    }),
    prismaRead.marketplaceTransaction.count({ where }),
  ]);
  return { rows: await attachItemsToListings(rows), total, pageSize: MARKET_PAGE_SIZE };
}

export async function getMarketStats(guildId: string, days: number) {
  const now = new Date();
  const since = periodStart(now, days);
  const readSales = (createdAt: Prisma.DateTimeFilter) => prismaRead.marketplaceTransaction.findMany({
    where: { guildId, createdAt },
    select: { id: true, itemId: true, upgrade: true, quantity: true, price: true, tax: true, sellerId: true, buyerId: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take: STATS_SALES_MAX,
  });
  const [sales, previous] = await Promise.all([
    readSales({ gte: since }),
    readSales({ gte: periodStart(since, days + 1), lt: since }),
  ]);

  return {
    days,
    truncated: sales.length === STATS_SALES_MAX,
    sales: sales.length,
    volume: sales.reduce((total, sale) => total + sale.price, 0),
    tax: sales.reduce((total, sale) => total + (sale.tax ?? 0), 0),
    daily: dailySales(sales, now, days),
    topItems: await attachItemsToListings(topItems(sales, previous)),
    topSellers: topSellers(sales),
    suspiciousPrices: await attachItemsToListings(suspiciousPrices(sales)),
    suspiciousPairs: suspiciousPairs(sales),
  };
}

export async function getMarketSettings(guildId: string): Promise<MarketSettings> {
  return marketSettings(await getOrCreateEconomyConfig(guildId));
}

/** Objets que le serveur peut interdire à la vente. */
export async function getMarketItems(guildId: string) {
  return prismaRead.rpgItem.findMany({
    where: { OR: [{ guildId: null }, { guildId }] },
    select: { id: true, name: true, emoji: true },
    orderBy: { name: 'asc' },
  });
}

/** Enregistre les réglages. `null` si la fourchette de prix obtenue est inversée. */
export async function updateMarketSettings(guildId: string, patch: Partial<MarketSettings>): Promise<MarketSettings | null> {
  const next = { ...(await getMarketSettings(guildId)), ...patch };
  if (next.marketMinUnitPrice > next.marketMaxUnitPrice) return null;
  return marketSettings(await prisma.economyConfig.update({ where: { guildId }, data: patch }));
}
