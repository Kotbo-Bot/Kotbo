import { dashboardFetch } from '../api/client';
import { authStore } from './auth.svelte';

/**
 * Noms des serveurs du réseau du serveur sélectionné, pour afficher d'où vient
 * une ligne partagée (sanction, ticket, candidature, réponse de formulaire).
 * Vide hors réseau : les listes n'affichent alors rien de plus.
 */
class NetworkOriginsStore {
  names = $state<Record<string, string>>({});
  private loadedFor: string | null = null;

  /** Plus d'un serveur dans le réseau : c'est ce qui justifie de montrer l'origine. */
  get active(): boolean {
    return Object.keys(this.names).length > 1;
  }

  nameOf(guildId: string | null | undefined): string | null {
    return (guildId && this.names[guildId]) || null;
  }

  async ensure(): Promise<void> {
    const guildId = authStore.selectedGuildId;
    if (!guildId || this.loadedFor === guildId) return;
    this.loadedFor = guildId;
    try {
      const res = await dashboardFetch('/billing/network');
      // 403 : réservé aux administrateurs. Sans le nom des serveurs, on n'affiche rien.
      const data = res.ok ? await res.json() : null;
      const members: Array<{ guildId: string; name: string }> = data?.network?.members ?? [];
      this.names = Object.fromEntries(members.map((member) => [member.guildId, member.name]));
    } catch {
      this.loadedFor = null;
    }
  }
}

export const networkOrigins = new NetworkOriginsStore();
