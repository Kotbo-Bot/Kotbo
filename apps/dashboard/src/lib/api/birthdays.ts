/** Anniversaires : réglages du serveur et prochains anniversaires. */
import type { BirthdaySettings } from '@kotbo/shared';
import { authStore } from '../stores/auth.svelte';
import { BASE_URL, authorizedFetch, dashboardRequest } from './client';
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

export interface BirthdayStats {
  /** Inscriptions des six derniers mois, du plus ancien au mois en cours (`AAAA-MM`). */
  signups: Array<{ month: string; count: number }>;
  /** Membres qui acceptent d'apparaître dans le calendrier. */
  visible: number;
}

export interface BirthdaysData {
  config: BirthdaySettings;
  /** Le bot peut-il donner le rôle choisi ? `null` sans rôle ou s'il ne peut pas le vérifier. */
  roleManageable: boolean | null;
  /** Membres ayant enregistré leur date sur le serveur. */
  total: number;
  /** Membres du serveur, `null` si le bot ne le voit pas. */
  memberCount: number | null;
  stats: BirthdayStats;
  upcoming: UpcomingBirthday[];
  /** Objets de boutique offrables le jour J. */
  giftItems: Array<{ id: string; name: string; emoji: string }>;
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

/** Annonce d'essai avec les réglages du formulaire, même non enregistrés. */
export async function sendBirthdayTest(payload: Partial<BirthdaySettings>, guildId = authStore.selectedGuildId) {
  return dashboardRequest<{ ok: true }>('/birthdays/test', {
    method: 'POST',
    successMessage: m.bdy_test_sent(),
    payload,
    guildId,
    errorContext: 'API Error (Birthday Test):',
  });
}

/** Message permanent d'inscription, posté dans le salon choisi. */
export async function postBirthdayPanel(payload: { channelId: string; text?: string }, guildId = authStore.selectedGuildId) {
  return dashboardRequest<{ ok: true }>('/birthdays/panel', {
    method: 'POST',
    successMessage: m.bdy_panel_posted(),
    payload,
    guildId,
    errorContext: 'API Error (Birthday Panel):',
  });
}

/**
 * Image du calendrier du mois, rendue par le bot avec le code du salon. Renvoie
 * une URL locale à libérer avec `URL.revokeObjectURL`, ou `null` en cas d'échec.
 */
export async function fetchBirthdayCalendarPreview(guildId = authStore.selectedGuildId): Promise<string | null> {
  if (!guildId) return null;
  const response = await authorizedFetch(`${BASE_URL}/guilds/${guildId}/birthdays/calendar.png`).catch(() => null);
  if (!response?.ok) return null;
  return URL.createObjectURL(await response.blob());
}
