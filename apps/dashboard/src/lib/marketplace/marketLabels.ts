import { stripCustomEmoji } from '../emojiParser';
import { dateLocale, m } from '../i18n';
import type { MarketItem } from '../api';

/** Ouvre la fiche d'un membre ; `null` sans accès à « Membres ». */
export type OpenMember = ((userId: string, name: string) => void) | null;

/** Nom d'un objet, avec son niveau de forge pour un exemplaire forgé. */
export function marketItemLabel(entry: { itemId: string; upgrade: number; item: MarketItem | null }): string {
  const name = entry.item ? `${stripCustomEmoji(entry.item.emoji)} ${entry.item.name}`.trim() : entry.itemId;
  return entry.upgrade > 0 ? `${name} +${entry.upgrade}` : name;
}

export const marketNumber = (value: number) => value.toLocaleString(dateLocale());

export const marketCoins = (value: number) => m.mar_price_coins({ price: marketNumber(value) });
