/**
 * Formulaire de la page Anniversaires : passage entre les réglages de l'API et
 * les champs, et validation faite avant l'envoi.
 */
import { BIRTHDAY_MESSAGE_MAX, type BirthdaySettings } from '@kotbo/shared';

/** Couleur proposée tant que le serveur n'en a pas choisi, celle du calendrier côté bot. */
export const DEFAULT_EMBED_COLOR = '#F47FFF';

type TextFields = 'message' | 'groupMessage' | 'dmMessage' | 'imageUrl' | 'embedColor' | 'channelId' | 'roleId'
  | 'reminderChannelId' | 'calendarChannelId' | 'giftRoleId' | 'giftItemId';

/**
 * État du formulaire : les textes s'y écrivent `''` plutôt que `null`, pour se
 * lier aux champs. `toSettings` les rend au format de l'API.
 */
export type BirthdayForm = Omit<BirthdaySettings, TextFields> & Record<TextFields, string>;

export function toForm(source: BirthdaySettings): BirthdayForm {
  return {
    ...source,
    channelId: source.channelId ?? '',
    roleId: source.roleId ?? '',
    giftRoleId: source.giftRoleId ?? '',
    giftItemId: source.giftItemId ?? '',
    reminderChannelId: source.reminderChannelId ?? '',
    calendarChannelId: source.calendarChannelId ?? '',
    message: source.message ?? '',
    groupMessage: source.groupMessage ?? '',
    dmMessage: source.dmMessage ?? '',
    imageUrl: source.imageUrl ?? '',
    embedColor: source.embedColor ?? DEFAULT_EMBED_COLOR,
    extraMessages: [...source.extraMessages],
  };
}

/** Boost offert : 0 (aucun) ou le multiplicateur saisi, que l'API borne. */
const xpBoostGift = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : 0);

const gift = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0);

export function toSettings(form: BirthdayForm): BirthdaySettings {
  return {
    channelId: form.channelId || null,
    roleId: form.roleId || null,
    message: form.message.trim() || null,
    extraMessages: form.extraMessages.map((text) => text.trim()).filter(Boolean),
    groupMessage: form.groupMessage.trim() || null,
    announceHour: form.announceHour,
    embedEnabled: form.embedEnabled,
    embedColor: form.embedColor || null,
    imageUrl: form.imageUrl.trim() || null,
    wishButton: form.wishButton,
    dmEnabled: form.dmEnabled,
    dmMessage: form.dmMessage.trim() || null,
    reminderChannelId: form.reminderChannelId || null,
    calendarChannelId: form.calendarChannelId || null,
    giftCoins: gift(form.giftCoins),
    giftXp: gift(form.giftXp),
    giftXpBoost: xpBoostGift(form.giftXpBoost),
    giftRoleId: form.giftRoleId || null,
    giftItemId: form.giftItemId || null,
    memberGifts: form.memberGifts,
  };
}

export const isTooLong = (text: string) => text.trim().length > BIRTHDAY_MESSAGE_MAX;

export const messagesValid = (form: BirthdayForm) => ![form.message, form.groupMessage, form.dmMessage, ...form.extraMessages].some(isTooLong);

export const imageValid = (form: BirthdayForm) => !form.imageUrl.trim() || form.imageUrl.trim().startsWith('https://');

export type BirthdayTab = 'overview' | 'announcement' | 'rewards' | 'members';

/** Champs réglés par chaque onglet, pour signaler celui qui a changé. */
const TAB_FIELDS: Record<Exclude<BirthdayTab, 'overview'>, Array<keyof BirthdaySettings>> = {
  announcement: ['channelId', 'announceHour', 'message', 'extraMessages', 'groupMessage', 'embedEnabled', 'embedColor', 'imageUrl', 'wishButton', 'dmEnabled', 'dmMessage'],
  rewards: ['roleId', 'giftCoins', 'giftXp', 'giftXpBoost', 'giftRoleId', 'giftItemId', 'memberGifts'],
  members: ['calendarChannelId', 'reminderChannelId'],
};

export function tabDirty(tab: Exclude<BirthdayTab, 'overview'>, form: BirthdayForm, saved: BirthdayForm): boolean {
  const current = toSettings(form);
  const before = toSettings(saved);
  return TAB_FIELDS[tab].some((field) => JSON.stringify(current[field]) !== JSON.stringify(before[field]));
}

/** Options d'un sélecteur de salon facultatif : « aucun » en tête. */
export const withNone = (options: Array<{ id: string; name: string }>, none: string) => [{ id: '', name: none }, ...options];
