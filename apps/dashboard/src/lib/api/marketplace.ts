/** Marché entre joueurs : annonces, ventes, statistiques et réglages. */
import type { MarketSettings } from '@kotbo/shared';
import { authStore } from '../stores/auth.svelte';
import { dashboardRequest } from './client';
import { m } from '../i18n';

export type MarketItem = { name: string; emoji: string };
export type MarketMembers = Record<string, { displayName: string | null; avatarUrl: string | null }>;

interface MarketEntry {
  id: string;
  sellerId: string;
  itemId: string;
  quantity: number;
  price: number;
  upgrade: number;
  item: MarketItem | null;
}

export interface MarketListing extends MarketEntry {
  type: 'FIXED_PRICE' | 'AUCTION';
  currentBid: number | null;
  bidderId: string | null;
  buyoutPrice: number | null;
  expiresAt: string;
}

export interface MarketSale extends MarketEntry {
  buyerId: string;
  tax: number | null;
  createdAt: string;
}

export interface MarketOverview {
  activeListings: number;
  totalTransactions: number;
  totalVolume: number;
  totalTax: number;
}

export interface MarketPageData<Row> {
  rows: Row[];
  total: number;
  pageSize: number;
  members: MarketMembers;
}

export type MarketSort = 'recent' | 'ending' | 'price_asc' | 'price_desc';
export interface MarketPageQuery {
  page: number;
  search: string;
}

export interface MarketStats {
  days: number;
  /** Trop de ventes sur la période : seules les plus récentes sont comptées. */
  truncated: boolean;
  sales: number;
  volume: number;
  tax: number;
  daily: { date: string; volume: number; sales: number }[];
  topItems: { itemId: string; upgrade: number; quantity: number; volume: number; unitPrice: number; trendPercent: number | null; item: MarketItem | null }[];
  topSellers: { userId: string; sales: number; volume: number }[];
  suspiciousPrices: { id: string; itemId: string; upgrade: number; sellerId: string; buyerId: string; createdAt: string; unitPrice: number; medianPrice: number; item: MarketItem | null }[];
  suspiciousPairs: { memberIds: [string, string]; sales: number; volume: number }[];
  members: MarketMembers;
}

export interface MarketSettingsData {
  config: MarketSettings;
  items: { id: string; name: string; emoji: string }[];
}

const read = <T>(path: string, guildId: string | null) =>
  dashboardRequest<T>(`/marketplace${path}`, { method: 'GET', guildId, errorContext: 'API Error (Marketplace):' });

export const fetchMarketOverview = (guildId = authStore.selectedGuildId) => read<MarketOverview>('', guildId);

export function fetchMarketListings(
  { page, search, type, sort }: MarketPageQuery & { type: MarketListing['type'] | 'all'; sort: MarketSort },
  guildId = authStore.selectedGuildId,
) {
  const params = new URLSearchParams({ page: String(page), search, sort, ...(type === 'all' ? {} : { type }) });
  return read<MarketPageData<MarketListing>>(`/listings?${params}`, guildId);
}

export function fetchMarketHistory({ page, search }: MarketPageQuery, guildId = authStore.selectedGuildId) {
  return read<MarketPageData<MarketSale>>(`/history?${new URLSearchParams({ page: String(page), search })}`, guildId);
}

export const fetchMarketStats = (days: number, guildId = authStore.selectedGuildId) => read<MarketStats>(`/stats?days=${days}`, guildId);

export const fetchMarketSettings = (guildId = authStore.selectedGuildId) => read<MarketSettingsData>('/settings', guildId);

export function updateMarketSettings(payload: Partial<MarketSettings>, guildId = authStore.selectedGuildId) {
  return dashboardRequest<Pick<MarketSettingsData, 'config'>>('/marketplace/settings', {
    method: 'PATCH',
    payload: { ...payload },
    successMessage: m.mar_settings_saved(),
    guildId,
    errorContext: 'API Error (Marketplace Settings):',
  });
}

export function withdrawMarketListing(listingId: string, reason: string, guildId = authStore.selectedGuildId) {
  return dashboardRequest<{ ok: boolean }>(`/marketplace/listings/${encodeURIComponent(listingId)}/withdraw`, {
    method: 'POST',
    payload: { reason },
    successMessage: m.mar_withdrawn(),
    guildId,
    errorContext: 'API Error (Marketplace Withdraw):',
  });
}
