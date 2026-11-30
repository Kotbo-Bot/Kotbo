/**
 * Réglages du module Anniversaires, partagés entre le bot (validation de l'API)
 * et le dashboard (limites affichées avant l'envoi).
 *
 * Ces réglages ne concernent que le serveur : aucune date de membre ne passe
 * par ici, chaque membre saisit la sienne depuis Discord.
 */

export const BIRTHDAY_MESSAGE_MAX = 1000;

/** Fenêtre de la liste des prochains anniversaires, en jours. */
export const BIRTHDAY_UPCOMING_DAYS = 30;

export interface BirthdaySettings {
  channelId: string | null;
  roleId: string | null;
  message: string | null;
}

export type BirthdaySettingsError = 'EMPTY' | 'BAD_CHANNEL' | 'BAD_ROLE' | 'BAD_MESSAGE' | 'MESSAGE_TOO_LONG';

const SNOWFLAKE_RE = /^\d{17,20}$/;

const has = (body: object, key: string): boolean => Object.prototype.hasOwnProperty.call(body, key);

function readId(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' && SNOWFLAKE_RE.test(value.trim()) ? value.trim() : undefined;
}

/**
 * Seuls les champs présents sont retenus. `null` retire le salon, le rôle ou le
 * message ; un message vide revient au message par défaut.
 */
export function parseBirthdaySettingsPatch(
  body: unknown,
  guildId: string,
): { patch: Partial<BirthdaySettings> } | { error: BirthdaySettingsError } {
  if (!body || typeof body !== 'object') return { error: 'EMPTY' };
  const source = body as Record<string, unknown>;
  const patch: Partial<BirthdaySettings> = {};

  if (has(source, 'channelId')) {
    const id = readId(source.channelId);
    if (id === undefined) return { error: 'BAD_CHANNEL' };
    patch.channelId = id;
  }

  if (has(source, 'roleId')) {
    const id = readId(source.roleId);
    // @everyone porte l'identifiant du serveur : le donner ne changerait rien.
    if (id === undefined || id === guildId) return { error: 'BAD_ROLE' };
    patch.roleId = id;
  }

  if (has(source, 'message')) {
    const value = source.message;
    if (value !== null && typeof value !== 'string') return { error: 'BAD_MESSAGE' };
    const message = typeof value === 'string' ? value.trim() : '';
    if (message.length > BIRTHDAY_MESSAGE_MAX) return { error: 'MESSAGE_TOO_LONG' };
    patch.message = message || null;
  }

  if (Object.keys(patch).length === 0) return { error: 'EMPTY' };
  return { patch };
}
