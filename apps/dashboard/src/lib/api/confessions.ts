/** Confessions : réglages, historique et message permanent. L'auteur n'est jamais transmis au dashboard. */
import { authStore } from '../stores/auth.svelte';
import { m } from '../i18n';
import { dashboardRequest } from './client';

export interface ConfessionSettings {
  channelId: string | null;
  logChannelId: string | null;
  cooldownSeconds: number;
  replyCooldownSeconds: number;
  showAuthor: boolean;
  reviewEnabled: boolean;
}

export interface ConfessionEntry {
  number: number;
  content: string;
  createdAt: string;
  deletedAt: string | null;
  status: 'PENDING' | 'PUBLISHED' | 'REJECTED';
  replies: number;
}

export interface ConfessionRevealEntry {
  id: string;
  number: number;
  isReply: boolean;
  revealedBy: string;
  revealedByName: string;
  reason: string | null;
  createdAt: string;
}

export interface ConfessionsData {
  config: ConfessionSettings;
  confessions: ConfessionEntry[];
  reveals: ConfessionRevealEntry[];
}

export async function fetchConfessionsData(guildId = authStore.selectedGuildId): Promise<ConfessionsData | null> {
  return dashboardRequest<ConfessionsData>('/confessions', {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Confessions):',
    silent: true,
  });
}

export async function updateConfessionSettings(
  payload: ConfessionSettings,
  guildId = authStore.selectedGuildId,
): Promise<Pick<ConfessionsData, 'config'> | null> {
  return dashboardRequest('/confessions/config', {
    method: 'PATCH',
    successMessage: m.cfs_saved(),
    payload,
    guildId,
    errorContext: 'API Error (Update Confessions):',
  });
}

export async function postConfessionPanel(guildId = authStore.selectedGuildId): Promise<{ ok: true } | null> {
  return dashboardRequest('/confessions/panel', {
    method: 'POST',
    successMessage: m.cfs_panel_sent(),
    guildId,
    errorContext: 'API Error (Confession Panel):',
  });
}
