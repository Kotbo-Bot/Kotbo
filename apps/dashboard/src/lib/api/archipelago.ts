/** L'Archipel : réglages du serveur, mer en cours et classement. */
import type { ArchipelagoSeaSize, ArchipelagoSettings } from '@kotbo/shared';
import { authStore } from '../stores/auth.svelte';
import { dashboardRequest } from './client';
import { m } from '../i18n';

export interface ArchipelagoSea {
  number: number;
  name: string;
  size: ArchipelagoSeaSize;
  startedAt: string;
  /** Renseignée quand tout est exploré : la suivante s'ouvre au prochain départ. */
  completedAt: string | null;
  percent: number;
  islands: { found: number; total: number };
  lighthouses: { lit: number; total: number };
  sailors: number;
}

export interface ArchipelagoData {
  config: ArchipelagoSettings;
  /** `null` tant que personne n'a pris la mer. */
  sea: ArchipelagoSea | null;
  leaderboard: Array<{ userId: string; renown: number; displayName: string | null; avatarUrl: string | null }>;
}

export async function fetchArchipelagoData(guildId = authStore.selectedGuildId): Promise<ArchipelagoData | null> {
  return dashboardRequest<ArchipelagoData>('/archipelago', {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Archipelago):',
    silent: true,
  });
}

export async function updateArchipelagoConfig(
  payload: Partial<ArchipelagoSettings>,
  guildId = authStore.selectedGuildId,
): Promise<Pick<ArchipelagoData, 'config'> | null> {
  return dashboardRequest('/archipelago/config', {
    method: 'PATCH',
    successMessage: m.arcp_saved(),
    payload,
    guildId,
    errorContext: 'API Error (Update Archipelago Config):',
  });
}
