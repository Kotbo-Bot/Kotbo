/** Réglages de L'Archipel, partagés entre le bot (validation de l'API) et le dashboard. */

export const ARCHIPELAGO_SEA_SIZES = ['SMALL', 'MEDIUM', 'LARGE'] as const;
export type ArchipelagoSeaSize = (typeof ARCHIPELAGO_SEA_SIZES)[number];

export interface ArchipelagoSettings {
  /** Taille des prochaines mers : celle en cours garde la sienne. */
  seaSize: ArchipelagoSeaSize;
  /** Salon des paliers d'exploration. `null` : le salon où l'on joue. */
  announceChannelId: string | null;
}

export const DEFAULT_ARCHIPELAGO_SETTINGS: ArchipelagoSettings = { seaSize: 'SMALL', announceChannelId: null };

const SNOWFLAKE_RE = /^\d{17,20}$/;

export const isArchipelagoSeaSize = (value: unknown): value is ArchipelagoSeaSize =>
  (ARCHIPELAGO_SEA_SIZES as readonly unknown[]).includes(value);

const isChannel = (value: unknown): value is string | null => value === null || (typeof value === 'string' && SNOWFLAKE_RE.test(value));

/** Champs envoyés par le dashboard, ou `null` si l'un d'eux est invalide ou qu'aucun n'est connu. */
export function parseArchipelagoSettingsPatch(body: unknown): Partial<ArchipelagoSettings> | null {
  if (!body || typeof body !== 'object') return null;
  const { seaSize, announceChannelId } = body as Record<string, unknown>;
  const patch: Partial<ArchipelagoSettings> = {};
  if (seaSize !== undefined) {
    if (!isArchipelagoSeaSize(seaSize)) return null;
    patch.seaSize = seaSize;
  }
  if (announceChannelId !== undefined) {
    if (!isChannel(announceChannelId)) return null;
    patch.announceChannelId = announceChannelId;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}
