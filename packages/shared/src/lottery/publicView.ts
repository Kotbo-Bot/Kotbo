/**
 * Ce qu'une loterie montre sur sa page publique : les règles, les totaux et les gagnants.
 * Jamais la liste des participants ni ce que chacun a acheté.
 */
import {
  lotteryMessageUrl,
  readStoredLotteryAppearance,
  readStoredLotteryOffers,
  readStoredLotteryPrizes,
  type LotteryOfferTerms,
  type LotteryPrize,
} from './policy.js';

export interface PublicLotteryWinner {
  rank: number;
  userId: string;
  /** `null` si le lot enregistré ne se relit plus. */
  prize: LotteryPrize | null;
}

export interface PublicLottery {
  id: string;
  title: string;
  description: string;
  status: 'OPEN' | 'DRAWN';
  endsAt: string;
  drawnAt: string | null;
  ticketCount: number;
  maxTickets: number | null;
  maxTicketsPerMember: number;
  participants: number;
  requiredRoleIds: string[];
  /** Offres sans l'apparence de leur bouton, qui ne sert qu'à Discord. */
  offers: LotteryOfferTerms[];
  prizes: LotteryPrize[];
  imageUrl: string | null;
  messageUrl: string | null;
  /** Gagnants dans l'ordre des rangs ; vide tant que la loterie n'est pas tirée. */
  winners: PublicLotteryWinner[];
}

export interface PublicLotteryRow {
  id: string;
  title: string;
  description: string;
  status: string;
  channelId: string | null;
  messageId: string | null;
  endsAt: Date;
  drawnAt: Date | null;
  ticketCount: number;
  maxTickets: number | null;
  maxTicketsPerMember: number;
  requiredRoleIds: string[];
  offers: unknown;
  prizes: unknown;
  appearance: unknown;
}

/** `null` pour un brouillon ou une loterie annulée : elles ne sont pas publiques. */
export function publicLotteryView(
  guildId: string,
  lottery: PublicLotteryRow,
  participants: number,
  winners: Array<{ rank: number; userId: string; prize: unknown }>,
): PublicLottery | null {
  if (lottery.status !== 'OPEN' && lottery.status !== 'DRAWN') return null;
  return {
    id: lottery.id,
    title: lottery.title,
    description: lottery.description,
    status: lottery.status,
    endsAt: lottery.endsAt.toISOString(),
    drawnAt: lottery.drawnAt?.toISOString() ?? null,
    ticketCount: lottery.ticketCount,
    maxTickets: lottery.maxTickets,
    maxTicketsPerMember: lottery.maxTicketsPerMember,
    participants,
    requiredRoleIds: lottery.requiredRoleIds,
    offers: readStoredLotteryOffers(lottery.offers).map(({ button: _button, ...terms }) => terms),
    prizes: readStoredLotteryPrizes(lottery.prizes),
    imageUrl: readStoredLotteryAppearance(lottery.appearance).imageUrl ?? null,
    messageUrl: lotteryMessageUrl(guildId, lottery),
    winners: [...winners]
      .sort((a, b) => a.rank - b.rank)
      .map((winner) => ({ rank: winner.rank, userId: winner.userId, prize: readStoredLotteryPrizes([winner.prize])[0] ?? null })),
  };
}
