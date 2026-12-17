/**
 * Réglages du module Anniversaires, partagés entre le bot (validation de l'API)
 * et le dashboard (limites affichées avant l'envoi).
 *
 * Ces réglages ne concernent que le serveur : aucune date de membre ne passe
 * par ici, chaque membre saisit la sienne depuis Discord.
 */
import { XP_BOOST_MAX_MULTIPLIER, XP_BOOST_MIN_MULTIPLIER } from '../leveling/xpBoost.js';

export const BIRTHDAY_MESSAGE_MAX = 1000;

/** Messages de rechange, tirés au sort avec le message principal. */
export const BIRTHDAY_EXTRA_MESSAGES_MAX = 10;

/** Plafond du cadeau, en pièces comme en XP. */
export const BIRTHDAY_GIFT_MAX = 100_000;

export const BIRTHDAY_IMAGE_URL_MAX = 500;

/** Fenêtre de la liste des prochains anniversaires, en jours. */
export const BIRTHDAY_UPCOMING_DAYS = 30;

export interface BirthdaySettings {
  channelId: string | null;
  roleId: string | null;
  message: string | null;
  /** Variantes tirées au sort avec `message`, pour ne pas répéter la même phrase. */
  extraMessages: string[];
  /** Message quand plusieurs membres sont fêtés le même jour, avec `{users}`. */
  groupMessage: string | null;
  /** Heure locale du serveur à laquelle part l'annonce (0 à 23). */
  announceHour: number;
  embedEnabled: boolean;
  /** Couleur de l'embed, `#RRGGBB`. */
  embedColor: string | null;
  /** Image ou GIF de l'embed, en https. */
  imageUrl: string | null;
  /** Bouton « Souhaiter un bon anniversaire » sous l'annonce. */
  wishButton: boolean;
  /** Message privé au membre le jour J. */
  dmEnabled: boolean;
  /** Texte du message privé, avec les placeholders habituels. Vide : le texte par défaut. */
  dmMessage: string | null;
  /** Salon du staff prévenu la veille. */
  reminderChannelId: string | null;
  /** Salon du calendrier du mois, limité aux membres qui l'ont accepté. */
  calendarChannelId: string | null;
  giftCoins: number;
  giftXp: number;
  /** Boost d'XP personnel pendant 24 heures le jour J ; 0 : aucun. */
  giftXpBoost: number;
  /** Rôle gardé, offert le jour de l'anniversaire. */
  giftRoleId: string | null;
  /** Objet de boutique (`RpgItem`) offert le jour de l'anniversaire. */
  giftItemId: string | null;
  /** Les membres peuvent offrir de leurs pièces depuis l'annonce. */
  memberGifts: boolean;
}

export const DEFAULT_BIRTHDAY_SETTINGS: BirthdaySettings = {
  channelId: null,
  roleId: null,
  message: null,
  extraMessages: [],
  groupMessage: null,
  announceHour: 0,
  embedEnabled: false,
  embedColor: null,
  imageUrl: null,
  wishButton: true,
  dmEnabled: false,
  dmMessage: null,
  reminderChannelId: null,
  calendarChannelId: null,
  giftCoins: 0,
  giftXp: 0,
  giftXpBoost: 0,
  giftRoleId: null,
  giftItemId: null,
  memberGifts: false,
};

export type BirthdaySettingsError =
  | 'EMPTY'
  | 'BAD_CHANNEL'
  | 'BAD_ROLE'
  | 'BAD_MESSAGE'
  | 'MESSAGE_TOO_LONG'
  | 'TOO_MANY_MESSAGES'
  | 'BAD_HOUR'
  | 'BAD_COLOR'
  | 'BAD_IMAGE'
  | 'BAD_TOGGLE'
  | 'BAD_GIFT'
  | 'BAD_ITEM';

const SNOWFLAKE_RE = /^\d{17,20}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

const has = (body: object, key: string): boolean => Object.prototype.hasOwnProperty.call(body, key);

class SettingsError extends Error {
  constructor(readonly code: BirthdaySettingsError) {
    super(code);
  }
}

function readId(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value === 'string' && SNOWFLAKE_RE.test(value.trim())) return value.trim();
  throw new SettingsError('BAD_CHANNEL');
}

/** Texte libre : vide ou `null` revient au texte par défaut. */
function readMessage(value: unknown): string | null {
  if (value !== null && typeof value !== 'string') throw new SettingsError('BAD_MESSAGE');
  const message = typeof value === 'string' ? value.trim() : '';
  if (message.length > BIRTHDAY_MESSAGE_MAX) throw new SettingsError('MESSAGE_TOO_LONG');
  return message || null;
}

function readMessages(value: unknown): string[] {
  if (!Array.isArray(value)) throw new SettingsError('BAD_MESSAGE');
  const messages = [...new Set(value.map(readMessage).filter((message): message is string => message !== null))];
  if (messages.length > BIRTHDAY_EXTRA_MESSAGES_MAX) throw new SettingsError('TOO_MANY_MESSAGES');
  return messages;
}

function readInt(value: unknown, min: number, max: number, error: BirthdaySettingsError): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new SettingsError(error);
  return value;
}

function readToggle(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new SettingsError('BAD_TOGGLE');
  return value;
}

function readColor(value: unknown): string | null {
  if (value === null || value === '') return null;
  if (typeof value === 'string' && COLOR_RE.test(value.trim())) return value.trim().toUpperCase();
  throw new SettingsError('BAD_COLOR');
}

/** Une image affichée par Discord : https seulement, jamais un autre schéma. */
function readImageUrl(value: unknown): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string') throw new SettingsError('BAD_IMAGE');
  const url = value.trim();
  if (url.length > BIRTHDAY_IMAGE_URL_MAX) throw new SettingsError('BAD_IMAGE');
  try {
    if (new URL(url).protocol !== 'https:') throw new SettingsError('BAD_IMAGE');
  } catch {
    throw new SettingsError('BAD_IMAGE');
  }
  return url;
}

/** @everyone porte l'identifiant du serveur : le donner ne changerait rien. */
function readRoleId(value: unknown, guildId: string): string | null {
  if (value === null) return null;
  if (typeof value === 'string' && SNOWFLAKE_RE.test(value.trim()) && value.trim() !== guildId) return value.trim();
  throw new SettingsError('BAD_ROLE');
}

/** 0 : pas de boost ; sinon un multiplicateur de boost, au centième. */
function readXpBoost(value: unknown): number {
  if (value === 0) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new SettingsError('BAD_GIFT');
  const multiplier = Math.round(value * 100) / 100;
  if (multiplier < XP_BOOST_MIN_MULTIPLIER || multiplier > XP_BOOST_MAX_MULTIPLIER) throw new SettingsError('BAD_GIFT');
  return multiplier;
}

function readItemId(value: unknown): string | null {
  if (value === null || value === '') return null;
  if (typeof value === 'string' && /^[\w-]{1,64}$/.test(value)) return value;
  throw new SettingsError('BAD_ITEM');
}

type Readers = { [K in keyof BirthdaySettings]: (value: unknown, guildId: string) => BirthdaySettings[K] };

const READERS: Readers = {
  channelId: readId,
  roleId: readRoleId,
  message: readMessage,
  extraMessages: readMessages,
  groupMessage: readMessage,
  announceHour: (value) => readInt(value, 0, 23, 'BAD_HOUR'),
  embedEnabled: readToggle,
  embedColor: readColor,
  imageUrl: readImageUrl,
  wishButton: readToggle,
  dmEnabled: readToggle,
  dmMessage: readMessage,
  reminderChannelId: readId,
  calendarChannelId: readId,
  giftCoins: (value) => readInt(value, 0, BIRTHDAY_GIFT_MAX, 'BAD_GIFT'),
  giftXp: (value) => readInt(value, 0, BIRTHDAY_GIFT_MAX, 'BAD_GIFT'),
  giftXpBoost: readXpBoost,
  giftRoleId: readRoleId,
  giftItemId: readItemId,
  memberGifts: readToggle,
};

/**
 * Seuls les champs présents sont retenus. `null` retire un salon, un rôle ou un
 * texte ; un message vide revient au message par défaut.
 */
export function parseBirthdaySettingsPatch(
  body: unknown,
  guildId: string,
): { patch: Partial<BirthdaySettings> } | { error: BirthdaySettingsError } {
  if (!body || typeof body !== 'object') return { error: 'EMPTY' };
  const source = body as Record<string, unknown>;
  const patch: Record<string, unknown> = {};

  try {
    for (const key of Object.keys(READERS) as Array<keyof BirthdaySettings>) {
      if (has(source, key)) patch[key] = READERS[key](source[key], guildId);
    }
  } catch (error) {
    if (error instanceof SettingsError) return { error: error.code };
    throw error;
  }

  if (Object.keys(patch).length === 0) return { error: 'EMPTY' };
  return { patch: patch as Partial<BirthdaySettings> };
}
