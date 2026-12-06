/**
 * Disponibilité du Wrapped pour le serveur affiché : ouvert, verrouillé (pas encore la date) ou absent.
 *
 * Une seule requête légère par serveur et par session (`GET …/status`, qui ne calcule rien) : le bandeau, la barre
 * latérale et la page `/wrapped` la partagent. Le Wrapped membre lui-même, lui, n'est lu (et calculé) qu'au lancement.
 */
import type { WrappedMemberReadResponse } from '@kotbo/contracts';
import { fetchGuildStatus, fetchMemberWrapped, wrappedFailure, type WrappedFailure, type WrappedGuildStatus } from '../api/wrapped';
import { availabilityOf, type WrappedAvailability } from '../wrapped/availability';

export type { WrappedAvailability };

interface Entry {
  state: WrappedAvailability;
  status: WrappedGuildStatus | null;
  member: WrappedMemberReadResponse | null;
  failure: WrappedFailure | null;
}

class WrappedStore {
  private entries = $state<Record<string, Entry>>({});
  private inflight = new Map<string, Promise<Entry>>();
  private memberInflight = new Map<string, Promise<WrappedMemberReadResponse>>();

  stateOf(guildId: string | null): WrappedAvailability {
    return (guildId && this.entries[guildId]?.state) || 'unknown';
  }

  statusOf(guildId: string | null): WrappedGuildStatus | null {
    return (guildId && this.entries[guildId]?.status) || null;
  }

  /** Le Wrapped membre, une fois lu par `loadMember`. */
  memberOf(guildId: string | null): WrappedMemberReadResponse | null {
    return (guildId && this.entries[guildId]?.member) || null;
  }

  isOpen(guildId: string | null): boolean {
    return this.stateOf(guildId) === 'open';
  }

  /** Lit (une fois) le statut du serveur ; `force` relit. */
  load(guildId: string, force = false): Promise<Entry> {
    const known = this.entries[guildId];
    if (known && known.state !== 'loading' && !force) return Promise.resolve(known);
    const running = this.inflight.get(guildId);
    if (running) return running;
    if (!known) this.entries[guildId] = { state: 'loading', status: null, member: null, failure: null };
    const promise = fetchGuildStatus(guildId)
      .then((status): Entry => ({ state: availabilityOf(status), status, member: this.entries[guildId]?.member ?? null, failure: null }))
      .catch((err): Entry => {
        const failure = wrappedFailure(err);
        return { state: failure === 'locked' ? 'locked' : 'none', status: null, member: null, failure };
      })
      .then((entry) => {
        this.entries[guildId] = entry;
        this.inflight.delete(guildId);
        return entry;
      });
    this.inflight.set(guildId, promise);
    return promise;
  }

  /** Lit le Wrapped membre (calculé côté serveur) ; mis en cache pour la session. */
  loadMember(guildId: string, force = false): Promise<WrappedMemberReadResponse> {
    const cached = this.entries[guildId]?.member;
    if (cached && !force) return Promise.resolve(cached);
    const running = this.memberInflight.get(guildId);
    if (running) return running;
    const promise = fetchMemberWrapped(guildId)
      .then((member) => {
        const entry = this.entries[guildId];
        if (entry) entry.member = member;
        return member;
      })
      .finally(() => this.memberInflight.delete(guildId));
    this.memberInflight.set(guildId, promise);
    return promise;
  }

  failureOf(guildId: string | null): WrappedFailure | null {
    return (guildId && this.entries[guildId]?.failure) || null;
  }

  /** Met à jour le partage dans le cache (sans relire). */
  setShare(guildId: string, share: WrappedMemberReadResponse['share']): void {
    const entry = this.entries[guildId];
    if (entry?.member) entry.member = { ...entry.member, share };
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
