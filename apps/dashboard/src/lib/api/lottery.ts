/** Loteries organisées par le staff. */
import type { LotteryAppearance, LotteryOffer, LotteryOverview, LotteryPrize, LotterySalesStats, LotteryStatus, PublicLottery } from '@kotbo/shared';
import type { BotRoleAccess } from '@kotbo/contracts';
import { authStore } from '../stores/auth.svelte';
import { API_BASE_URL, dashboardMutation, dashboardRequest } from './client';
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

/** Billet libre (payé hors de Discord) qu'un membre a demandé et que le staff doit valider. */
export interface LotteryRequest {
  id: string;
  userId: string;
  name: string | null;
  avatarUrl: string | null;
  tickets: number;
  /** Offre demandée, recopiée ; `null` si elle ne se relit plus. */
  offer: LotteryOffer | null;
  createdAt: string;
}

export interface Lottery {
  id: string;
  title: string;
  description: string;
  channelId: string | null;
  /** Salon où le bot pose les demandes de billets libres. */
  requestChannelId: string | null;
  /** Roue animée (GIF) jointe à l'annonce des gagnants. */
  wheelAnimation: boolean;
  status: LotteryStatus;
  offers: LotteryOffer[];
  prizes: LotteryPrize[];
  maxTicketsPerMember: number;
  /** Plafond de tickets de toute la loterie ; `null` = sans limite. */
  maxTickets: number | null;
  /** Rôles dont l'un est demandé pour participer ; vide = ouverte à tous. */
  requiredRoleIds: string[];
  /**
   * Couleur, image et bouton « Mes tickets » de l'annonce. Absent tant que le bot n'est
   * pas déployé avec : l'annonce garde alors son apparence par défaut.
   */
  appearance?: LotteryAppearance;
  /** Lien vers l'annonce sur Discord ; `null` tant qu'elle n'est pas publiée. */
  messageUrl: string | null;
  ticketCount: number;
  participants: number;
  /** Membres « intéressés » par l'événement Discord ; `null` sans événement. */
  interested?: number | null;
  /** Achats d'une loterie annulée que le remboursement n'a pas pu rendre. */
  unrefundedPurchases: number;
  endsAt: string;
  openedAt: string | null;
  drawnAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  winners: LotteryWinner[];
  /** Billets libres en attente, sur une loterie ouverte. */
  requests: LotteryRequest[];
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
  /** Sans l'économie, les offres et lots en monnaie ou en objets ne fonctionnent pas. */
  economyEnabled: boolean;
  /** Sans RPG, les offres en objets ne peuvent pas être payées. */
  rpgEnabled: boolean;
  /** Monnaie de l'économie du serveur, renommable. */
  currency: { name: string; emoji: string };
  botRoleAccess: BotRoleAccess | null;
  /** Le bot peut créer des événements Discord ; `null` si on ne sait pas. */
  canCreateEvents?: boolean | null;
}

export interface LotteryPayload {
  title: string;
  description: string;
  channelId: string | null;
  endsAt: string;
  maxTicketsPerMember: number;
  maxTickets: number | null;
  requestChannelId: string | null;
  wheelAnimation: boolean;
  requiredRoleIds: string[];
  offers: LotteryOffer[];
  prizes: LotteryPrize[];
  appearance: LotteryAppearance;
}

export async function fetchLotteries(guildId = authStore.selectedGuildId): Promise<LotteriesData | null> {
  return dashboardRequest<LotteriesData>('/lotteries', { method: 'GET', guildId, errorContext: 'API Error (Lotteries):', silent: true });
}

export async function createLottery(payload: LotteryPayload, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation('/lotteries', { method: 'POST', successMessage: m.api_ok_create_lottery(), payload, guildId, errorContext: 'API Error (Create Lottery):' });
}

/**
 * Une loterie ouverte ne garde que le titre, la description, l'échéance, le salon des
 * demandes, la roue et l'apparence envoyés ; ses offres ne changent que d'apparence.
 */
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

/** Tire un nouveau gagnant pour le seul rang de ce gagnant, dont le lot n'est pas remis. */
export async function rerollLotteryWinner(lotteryId: string, winnerId: string, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}/winners/${winnerId}/reroll`, { method: 'POST', successMessage: m.api_ok_lottery_reroll(), guildId, errorContext: 'API Error (Lottery Reroll):' });
}

/** Accepte (les tickets comptent) ou refuse le billet libre demandé par un membre. */
export async function decideLotteryRequest(lotteryId: string, requestId: string, accept: boolean, guildId = authStore.selectedGuildId): Promise<boolean> {
  return dashboardMutation(`/lotteries/${lotteryId}/requests/${requestId}/${accept ? 'accept' : 'reject'}`, {
    method: 'POST',
    successMessage: accept ? m.api_ok_accept_lottery_request() : m.api_ok_reject_lottery_request(),
    guildId,
    errorContext: 'API Error (Lottery Request):',
  });
}

/** Statistiques de vente d'une loterie, avec le nom des plus gros acheteurs. */
export type LotteryStats = Omit<LotterySalesStats, 'topBuyers'> & {
  topBuyers: Array<LotterySalesStats['topBuyers'][number] & { name: string | null; avatarUrl: string | null }>;
};

/** Bilan des dernières loteries tirées, avec le nom des habitués. Réservé aux admins. */
export type LotteryOverviewData = Omit<LotteryOverview, 'regulars'> & {
  regulars: Array<LotteryOverview['regulars'][number] & { name: string | null; avatarUrl: string | null }>;
};

export async function fetchLotteryOverview(guildId = authStore.selectedGuildId): Promise<LotteryOverviewData | null> {
  return dashboardRequest<LotteryOverviewData>('/lotteries/overview', { method: 'GET', guildId, errorContext: 'API Error (Lottery Overview):', silent: true });
}

/** Tickets et achats d'un membre dans une loterie, pour le support. Réservé aux admins. */
export interface LotteryMemberSheet {
  tickets: number;
  purchases: Array<{
    id: string;
    tickets: number;
    offer: LotteryOffer | null;
    /** PAID : tickets comptés ; PENDING : billet libre en attente ; REJECTED : refusé. */
    status: 'PAID' | 'PENDING' | 'REJECTED';
    createdAt: string;
    refunded: boolean;
  }>;
}

export async function fetchLotteryMember(lotteryId: string, userId: string, guildId = authStore.selectedGuildId): Promise<LotteryMemberSheet | null> {
  return dashboardRequest<LotteryMemberSheet>(`/lotteries/${lotteryId}/members/${userId}`, { method: 'GET', guildId, errorContext: 'API Error (Lottery Member):', silent: true });
}

export async function fetchLotteryStats(lotteryId: string, guildId = authStore.selectedGuildId): Promise<LotteryStats | null> {
  return dashboardRequest<LotteryStats>(`/lotteries/${lotteryId}/stats`, { method: 'GET', guildId, errorContext: 'API Error (Lottery Stats):', silent: true });
}

/** Loterie de la page publique : gagnants avec pseudo et avatar, jamais les participants. */
export interface PublicLotteryEntry extends Omit<PublicLottery, 'winners'> {
  winners: Array<PublicLottery['winners'][number] & { displayName: string | null; avatarUrl: string | null }>;
}

/** De quoi nommer offres, lots et rôles sur la page publique. */
interface PublicLotteryLabels {
  guildName: string;
  guildIcon: string | null;
  currency: string;
  items: Array<Pick<LotteryItem, 'id' | 'name' | 'emoji'>>;
  roles: Array<{ id: string; name: string }>;
}

export interface PublicLotteriesResponse extends PublicLotteryLabels {
  enabled: boolean;
  lotteries: PublicLotteryEntry[];
}

export interface PublicLotteryResponse extends PublicLotteryLabels {
  enabled: boolean;
  lottery: PublicLotteryEntry | null;
}

const NO_LABELS: PublicLotteryLabels = { guildName: 'Kotbo Server', guildIcon: null, currency: '', items: [], roles: [] };

async function publicLotteryGet<T>(path: string, failure: () => string): Promise<T | null> {
  const response = await fetch(`${API_BASE_URL}/api/public/guilds/${path}`, { method: 'GET', headers: { Accept: 'application/json' } });
  // Loterie supprimée, en brouillon ou lien bricolé : pas une panne, la page l'annonce.
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || failure());
  }
  return response.json();
}

export async function fetchPublicLotteries(guildId: string): Promise<PublicLotteriesResponse> {
  return (await publicLotteryGet<PublicLotteriesResponse>(`${guildId}/lotteries`, () => m.lot_public_failed()))
    ?? { enabled: true, ...NO_LABELS, lotteries: [] };
}

export async function fetchPublicLottery(guildId: string, lotteryId: string): Promise<PublicLotteryResponse> {
  return (await publicLotteryGet<PublicLotteryResponse>(`${guildId}/lotteries/${encodeURIComponent(lotteryId)}`, () => m.lot_public_failed()))
    ?? { enabled: true, ...NO_LABELS, lottery: null };
}
