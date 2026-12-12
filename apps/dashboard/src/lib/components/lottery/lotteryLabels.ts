/**
 * Libellés des offres et des lots d'une loterie, partagés par la page (cartes des
 * loteries), par l'aperçu Discord de l'éditeur et par la page publique.
 */
import type { LotteryOffer, LotteryPrize } from '@kotbo/shared';
import type { LotteryItem } from '../../api/lottery';
import { m, dateLocale } from '../../i18n';

export interface LotteryLabelContext {
  items: Array<Pick<LotteryItem, 'id' | 'name' | 'emoji'>>;
  /** Emoji et nom de la monnaie de l'économie. */
  currencyLabel: string;
  roles: Array<{ id: string; name: string }>;
}

const formatNumber = (value: number) => value.toLocaleString(dateLocale());

/**
 * `context` est relu à chaque appel : les libellés suivent les objets, rôles et monnaie
 * chargés après coup.
 */
export function createLotteryLabels(context: () => LotteryLabelContext) {
  function itemLabel(itemId: string, quantity: number): string {
    const item = context().items.find((entry) => entry.id === itemId);
    return m.lot_item_quantity({ quantity: formatNumber(quantity), item: item ? `${item.emoji} ${item.name}`.trim() : m.lot_item_deleted() });
  }

  function prizeLabel(prize: LotteryPrize | null): string {
    if (!prize) return m.lot_prize_unreadable();
    switch (prize.kind) {
      case 'COINS': return m.lot_coins_value({ coins: formatNumber(prize.coins), currency: context().currencyLabel });
      case 'ITEM': return itemLabel(prize.itemId, prize.quantity);
      case 'ROLE': return `@${context().roles.find((role) => role.id === prize.roleId)?.name ?? prize.roleId}`;
      case 'CUSTOM': return prize.label;
    }
  }

  function offerLabel(offer: LotteryOffer): string {
    const tickets = formatNumber(offer.tickets);
    switch (offer.kind) {
      case 'FREE': return m.lot_offer_free_value({ tickets });
      case 'COINS': return m.lot_offer_value({ tickets, cost: m.lot_coins_value({ coins: formatNumber(offer.coins), currency: context().currencyLabel }) });
      case 'ITEM': return m.lot_offer_value({ tickets, cost: itemLabel(offer.itemId, offer.quantity) });
      case 'CUSTOM': return m.lot_offer_value({ tickets, cost: offer.label });
    }
  }

  return { itemLabel, prizeLabel, offerLabel };
}
