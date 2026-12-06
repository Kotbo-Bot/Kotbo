/**
 * Disponibilité du Wrapped pour le serveur affiché : ouvert, verrouillé (pas encore la date) ou absent.
 *
 * Le bot ne propose pas de route « statut » légère : on lit le Wrapped membre lui-même, une seule fois par
 * serveur et par session, et la page le réutilise telle quelle. Un refus `wrapped_locked` cache l'entrée.
 */
import type { WrappedMemberReadResponse } from '@kotbo/contracts';
import { fetchMemberWrapped, wrappedFailure, type WrappedFailure } from '../api/wrapped';

export type WrappedAvailability = 'unknown' | 'loading' | 'open' | 'locked' | 'none';

interface Entry {
  state: WrappedAvailability;
  response: WrappedMemberReadResponse | null;
  failure: WrappedFailure | null;
}

class WrappedStore {
  private entries = $state<Record<string, Entry>>({});
  private inflight = new Map<string, Promise<Entry>>();

  stateOf(guildId: string | null): WrappedAvailability {
    return (guildId && this.entries[guildId]?.state) || 'unknown';
  }

  responseOf(guildId: string | null): WrappedMemberReadResponse | null {
    return (guildId && this.entries[guildId]?.response) || null;
  }

  isOpen(guildId: string | null): boolean {
    return this.stateOf(guildId) === 'open';
  }

  /** Lit (une fois) le Wrapped du serveur ; `force` relit après un partage ou une génération. */
  load(guildId: string, force = false): Promise<Entry> {
    const known = this.entries[guildId];
    if (known && known.state !== 'loading' && !force) return Promise.resolve(known);
    const running = this.inflight.get(guildId);
    if (running) return running;
    if (!known) this.entries[guildId] = { state: 'loading', response: null, failure: null };
    const promise = fetchMemberWrapped(guildId)
      .then((response): Entry => ({ state: 'open', response, failure: null }))
      .catch((err): Entry => {
        const failure = wrappedFailure(err);
        return { state: failure === 'locked' ? 'locked' : 'none', response: null, failure };
      })
      .then((entry) => {
        this.entries[guildId] = entry;
        this.inflight.delete(guildId);
        return entry;
      });
    this.inflight.set(guildId, promise);
    return promise;
  }

  failureOf(guildId: string | null): WrappedFailure | null {
    return (guildId && this.entries[guildId]?.failure) || null;
  }

  /** Met à jour le partage dans le cache (sans relire). */
  setShare(guildId: string, share: WrappedMemberReadResponse['share']): void {
    const entry = this.entries[guildId];
    if (entry?.response) entry.response = { ...entry.response, share };
  }
}

export const wrappedStore = new WrappedStore();

const seenKey = (guildId: string) => `kotbo_wrapped_seen_${guildId}`;
export const wrappedSeen = (guildId: string): boolean => {
  try { return localStorage.getItem(seenKey(guildId)) === '1'; } catch { return false; }
};
export const markWrappedSeen = (guildId: string): void => {
  try { localStorage.setItem(seenKey(guildId), '1'); } catch { /* stockage indisponible */ }
};
