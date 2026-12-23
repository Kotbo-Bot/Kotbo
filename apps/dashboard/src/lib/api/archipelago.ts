/** L'Archipel : réglages du serveur, mer en cours et classement. */
import type { ArchipelagoChartArea, ArchipelagoLife, ArchipelagoSeaSize, ArchipelagoSeaTheme, ArchipelagoSettings } from '@kotbo/shared';
import { authStore } from '../stores/auth.svelte';
import { BASE_URL, authorizedFetch, dashboardRequest } from './client';
import { m } from '../i18n';

export interface ArchipelagoSea {
  number: number;
  name: string;
  size: ArchipelagoSeaSize;
  theme: ArchipelagoSeaTheme;
  startedAt: string;
  /** Renseignée quand tout est exploré ou que le staff l'a refermée : la suivante s'ouvre au prochain départ. */
  completedAt: string | null;
  percent: number;
  /** Au rythme actuel. `null` s'il est trop tôt pour le dire ou si la mer est finie. */
  daysLeft: number | null;
  islands: { found: number; total: number };
  lighthouses: { lit: number; total: number };
  sailors: number;
  krakens: { beaten: number; total: number };
  /** Étape de la ville, de 0 à 3. `next` : dons à réunir pour la suivante, `null` au grand port. */
  town: { stage: number; gifts: number; next: number | null };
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

/** Ce qui bouge ou s'écrit sur la carte de la dernière mer. */
export async function fetchArchipelagoLife(fog: boolean, guildId = authStore.selectedGuildId): Promise<ArchipelagoLife | null> {
  return dashboardRequest<ArchipelagoLife>(`/archipelago/chart${fog ? '' : '?fog=off'}`, {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Archipelago Chart):',
    silent: true,
  });
}

/**
 * Fond de la carte, rendu par le bot : en entier, ou une part en plus fin. Renvoie une URL locale
 * à libérer avec `URL.revokeObjectURL`, ou `null` en cas d'échec.
 */
export async function fetchArchipelagoChart(fog: boolean, area: ArchipelagoChartArea | null = null, guildId = authStore.selectedGuildId): Promise<string | null> {
  if (!guildId) return null;
  const query = new URLSearchParams({ ...(fog ? {} : { fog: 'off' }), ...(area ? { area: [area.x, area.y, area.zoom].join(',') } : {}) });
  const response = await authorizedFetch(`${BASE_URL}/guilds/${guildId}/archipelago/chart.webp?${query}`).catch(() => null);
  if (!response?.ok) return null;
  return URL.createObjectURL(await response.blob());
}

/** Referme la mer `number` avant la fin : la suivante s'ouvrira au prochain départ. */
export async function closeArchipelagoSea(number: number, guildId = authStore.selectedGuildId): Promise<{ ok: true } | null> {
  return dashboardRequest('/archipelago/close', {
    method: 'POST',
    successMessage: m.arcp_close_done(),
    payload: { number },
    guildId,
    errorContext: 'API Error (Close Archipelago Sea):',
  });
}

export async function fetchDoubloons(userId: string, guildId = authStore.selectedGuildId): Promise<{ doubloons: number } | null> {
  return dashboardRequest(`/archipelago/purses/${userId}`, {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Archipelago Purse):',
    silent: true,
  });
}

/** Donne des doublons, ou en retire avec un montant négatif. */
export async function grantDoubloons(userId: string, amount: number, guildId = authStore.selectedGuildId): Promise<{ doubloons: number } | null> {
  return dashboardRequest(`/archipelago/purses/${userId}`, {
    method: 'POST',
    successMessage: m.arcp_purse_done(),
    payload: { amount },
    guildId,
    errorContext: 'API Error (Change Archipelago Purse):',
  });
}
