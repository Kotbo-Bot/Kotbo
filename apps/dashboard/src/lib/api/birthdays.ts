/** Anniversaires : réglages du serveur et prochains anniversaires. */
import type { BirthdaySettings } from '@kotbo/shared';
import { authStore } from '../stores/auth.svelte';
import { dashboardRequest } from './client';
import { m } from '../i18n';

export interface UpcomingBirthday {
  userId: string;
  day: number;
  month: number;
  /** Jours restants, zéro le jour même. */
  inDays: number;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface BirthdaysData {
  config: BirthdaySettings;
  /** Le bot peut-il donner le rôle choisi ? `null` sans rôle ou s'il ne peut pas le vérifier. */
  roleManageable: boolean | null;
  /** Membres ayant enregistré leur date sur le serveur. */
  total: number;
  upcoming: UpcomingBirthday[];
}

export async function fetchBirthdaysData(guildId = authStore.selectedGuildId): Promise<BirthdaysData | null> {
  return dashboardRequest<BirthdaysData>('/birthdays', {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Birthdays):',
    silent: true,
  });
}

export async function updateBirthdayConfig(
  payload: Partial<BirthdaySettings>,
  guildId = authStore.selectedGuildId,
): Promise<Pick<BirthdaysData, 'config' | 'roleManageable'> | null> {
  return dashboardRequest('/birthdays/config', {
    method: 'PATCH',
    successMessage: m.api_ok_update_birthday_config(),
    payload,
    guildId,
    errorContext: 'API Error (Update Birthday Config):',
  });
}

/** Crée le rôle d'anniversaire sur le serveur et l'enregistre dans les réglages. */
export async function createBirthdayRole(
  guildId = authStore.selectedGuildId,
): Promise<Pick<BirthdaysData, 'config' | 'roleManageable'> & { created: boolean } | null> {
  return dashboardRequest('/birthdays/role', {
    method: 'POST',
    successMessage: m.bdy_role_created(),
    guildId,
    errorContext: 'API Error (Create Birthday Role):',
  });
}
