import type { WrappedGuildStatus } from '../api/wrapped';

export type WrappedAvailability = 'unknown' | 'loading' | 'open' | 'locked' | 'unavailable' | 'none';

/** Ce que dit la route de statut : pas encore ouvert, ouvert, ou rien à montrer (statistiques coupées, parcours absent). */
export function availabilityOf(status: Pick<WrappedGuildStatus, 'available' | 'open' | 'route'>): Exclude<WrappedAvailability, 'unknown' | 'loading' | 'none'> {
  if (!status.open) return 'locked';
  return status.available && status.route !== 'none' ? 'open' : 'unavailable';
}
