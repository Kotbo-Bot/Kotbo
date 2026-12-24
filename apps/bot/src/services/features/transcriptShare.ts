/**
 * Lien public d'une transcription : jeton, expiration, ETag. Logique pure.
 */
import { randomBytes } from 'node:crypto';
import type { ShareExpiration } from '@kotbo/shared';

const DURATIONS_MS: Record<Exclude<ShareExpiration, 'never'>, number> = {
  '24h': 24 * 3_600_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
};

/** 32 octets aléatoires en base64url : 256 bits, imprévisible, sûr dans une URL. */
export const newShareToken = (): string => randomBytes(32).toString('base64url');

/** Forme attendue d'un jeton, vérifiée avant toute requête. */
export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Date d'expiration, `null` pour « jamais ». */
export function shareExpiresAt(expiresIn: ShareExpiration, now = new Date()): Date | null {
  return expiresIn === 'never' ? null : new Date(now.getTime() + DURATIONS_MS[expiresIn]);
}

export type ShareState = { shareToken: string | null; shareExpiresAt: Date | null };

/** Le lien existe-t-il et est-il encore valable ? Un lien révoqué n'a plus de jeton. */
export function shareStatus(row: ShareState, now = new Date()): 'none' | 'active' | 'expired' {
  if (!row.shareToken) return 'none';
  if (row.shareExpiresAt && row.shareExpiresAt.getTime() <= now.getTime()) return 'expired';
  return 'active';
}

/**
 * ETag d'une transcription servie. `revision` change à chaque modification : un
 * masque ajouté ou retiré invalide les caches sans attendre leur péremption.
 * `variant` distingue les rendus d'une même ligne (JSON historique, HTML...).
 */
export const transcriptEtag = (id: string, variant: string, revision: number): string => `"transcript-${id}-${variant}-r${revision}"`;
