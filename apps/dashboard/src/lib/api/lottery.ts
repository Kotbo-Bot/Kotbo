/** Loteries organisées par le staff. */
import type { LotteryOffer, LotteryPrize, LotteryStatus } from '@kotbo/shared';
import type { BotRoleAccess } from '@kotbo/contracts';
import { authStore } from '../stores/auth.svelte';
import { dashboardMutation, dashboardRequest } from './client';
import { m } from '../i18n';

/** Gagnant d'un rang. `name` vide quand le membre a quitté le serveur. */
export interface LotteryWinner {
  id: string;
  rank: number;
  userId: string;
  name: string | null;
  avatarUrl: string | null;
  /** `null` si le lot enregistré ne se relit plus. */
  prize: LotteryPrize | null;
  paidAt: string | null;
  /** Dernier motif d'échec de la remise. */
  failure: 'member_left' | 'role_blocked' | 'item_gone' | 'error' | null;
  attempts: number;
}

export interface Lottery {
  id: string;
  title: string;
  description: string;
  channelId: string | null;
  status: LotteryStatus;
  offers: LotteryOffer[];
  prizes: LotteryPrize[];
  maxTicketsPerMember: number;
  ticketCount: number;
  participants: number;
  /** Achats d'une loterie annulée que le remboursement n'a pas pu rendre. */
  unrefundedPurchases: number;
  endsAt: string;
  openedAt: string | null;
  drawnAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  winners: LotteryWinner[];
}

export interface LotteryItem {
  id: string;
  name: string;
  emoji: string;
  rarity: string;
}

export interface LotteriesData {
  lotteries: Lottery[];
  items: LotteryItem[];
  /** Sans RPG, les offres en objets ne peuvent pas être payées. */
  rpgEnabled: boolean;
  botRoleAccess: BotRoleAccess | null;
}

export interface LotteryPayload {
  title: string;
  description: string;
  channelId: string | null;
  endsAt: string;
  maxTicketsPerMember: number;
  offers: LotteryOffer[];
  prizes: LotteryPrize[];
}

export async function fetchLotteries(guildId = authStore.selectedGuildId): Promise<LotteriesData | null> {
  return dashboardRequest<LotteriesData>('/lotteries', { method: 'GET', guildId, errorContext: 'API Error (Lotteries):', silent: true });
}

export async function createLottery(payload: LotteryPayload, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation('/lotteries', { method: 'POST', successMessage: m.api_ok_create_lottery(), payload, guildId, errorContext: 'API Error (Create Lottery):' });
}

/** Une loterie ouverte ne garde que le titre, la description et l'échéance envoyés. */
export async function updateLottery(lotteryId: string, payload: Partial<LotteryPayload>, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}`, { method: 'PUT', successMessage: m.api_ok_update_lottery(), payload, guildId, errorContext: 'API Error (Update Lottery):' });
}

export async function deleteLottery(lotteryId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}`, { method: 'DELETE', successMessage: m.api_ok_delete_lottery(), guildId, errorContext: 'API Error (Delete Lottery):' });
}

export async function publishLottery(lotteryId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}/publish`, { method: 'POST', successMessage: m.api_ok_publish_lottery(), guildId, errorContext: 'API Error (Publish Lottery):' });
}

export async function drawLotteryNow(lotteryId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}/draw`, { method: 'POST', successMessage: m.api_ok_draw_lottery(), guildId, errorContext: 'API Error (Draw Lottery):' });
}

export async function cancelLottery(lotteryId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}/cancel`, { method: 'POST', successMessage: m.api_ok_cancel_lottery(), guildId, errorContext: 'API Error (Cancel Lottery):' });
}

export async function retryLotteryPrizes(lotteryId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}/retry-prizes`, { method: 'POST', successMessage: m.api_ok_retry_lottery_prizes(), guildId, errorContext: 'API Error (Retry Lottery Prizes):' });
}

export async function markLotteryPrizeDelivered(lotteryId: string, winnerId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}/winners/${winnerId}/delivered`, { method: 'POST', successMessage: m.api_ok_lottery_prize_delivered(), guildId, errorContext: 'API Error (Lottery Prize Delivered):' });
}
