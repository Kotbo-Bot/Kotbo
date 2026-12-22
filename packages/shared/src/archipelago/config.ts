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

const DAY_MS = 86_400_000;
/** En deçà, un premier jour très actif ou les cases du départ fausseraient tout. */
const ESTIMATE_FROM = { days: 1, percent: 5 } as const;

/** Jours qu'il reste au rythme tenu depuis l'ouverture, ou `null` s'il est trop tôt pour le dire. */
export function estimateSeaDaysLeft(startedAt: number, percent: number, now: number): number | null {
  const days = (now - startedAt) / DAY_MS;
  if (days < ESTIMATE_FROM.days || percent < ESTIMATE_FROM.percent || percent >= 100) return null;
  return Math.ceil((days * (100 - percent)) / percent);
}

/** Doublons qu'un admin peut donner ou retirer en une fois. */
export const ARCHIPELAGO_GRANT_MAX = 10_000;

/** Montant envoyé par le dashboard, négatif pour un retrait, ou `null` s'il est invalide. */
export function parseDoubloonGrant(body: unknown): number | null {
  const amount = (body as { amount?: unknown } | null)?.amount;
  return typeof amount === 'number' && Number.isInteger(amount) && amount !== 0 && Math.abs(amount) <= ARCHIPELAGO_GRANT_MAX ? amount : null;
}
