import { m, dateLocale } from '../../i18n';
import type { HelloAssoPayment } from '../../api';

export const money = (amount: number) =>
  amount.toLocaleString(dateLocale(), { style: 'currency', currency: 'EUR', maximumFractionDigits: amount % 1 ? 2 : 0 });

export const typeLabel = (type: HelloAssoPayment['type']) =>
  type === 'membership' ? m.ha_type_membership() : type === 'donation' ? m.ha_type_donation() : type === 'ticket' ? m.ha_type_ticket() : m.ha_type_other();

/** « aujourd’hui », « hier », « il y a 3 jours ». */
export function relativeDay(iso: string): string {
  const days = Math.round((new Date(iso).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  return new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' }).format(days, 'day');
}
