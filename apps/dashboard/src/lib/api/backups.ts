/** Sauvegardes de configuration. */
import type { RecentChanges, RestorePreview, RevertJob, RevertPreview } from '@kotbo/contracts';
import { authStore } from '../stores/auth.svelte';
import { BASE_URL, authorizedFetch, getGuildId, dashboardMutation, dashboardRequest } from './client';

import { m } from '../i18n';
// Backup API functions
export async function fetchBackups(guildId = authStore.selectedGuildId) {
  return dashboardRequest('/backups', { method: 'GET', guildId, errorContext: 'API Error (Fetch Backups):' });
}

export async function createBackup(payload: {
  name?: string;
  description?: string;
  includeMessages?: boolean;
  includeMembers?: boolean;
  includeRoles?: boolean;
  includeChannels?: boolean;
  includeEmojis?: boolean;
  includeStickers?: boolean;
  includeKotbo?: boolean;
  messagesDays?: number;
}, guildId = authStore.selectedGuildId) {
  return dashboardRequest('/backups', { method: 'POST', successMessage: m.api_ok_create_backup(), payload, guildId, errorContext: 'API Error (Create Backup):' });
}

export async function deleteBackup(backupId: string, guildId = authStore.selectedGuildId) {
  return dashboardMutation(`/backups/${backupId}`, { method: 'DELETE', guildId, errorContext: 'API Error (Delete Backup):' });
}

export async function exportBackup(backupId: string, guildId = authStore.selectedGuildId) {
  const selectedGuildId = getGuildId(guildId);
  if (!selectedGuildId) return null;

  try {
    const response = await authorizedFetch(`${BASE_URL}/guilds/${selectedGuildId}/backups/${backupId}/export`);
    if (!response.ok) {
      throw new Error(`Server error: ${response.status}`);
    }
    return response;
  } catch (error) {
    console.error('API Error (Export Backup):', error);
    throw error;
  }
}

export async function importBackup(fileContent: string, name?: string, guildId = authStore.selectedGuildId) {
  return dashboardRequest('/backups/import', {
    method: 'POST',
    successMessage: m.api_ok_import_backup(),
    payload: { file: fileContent, name },
    guildId,
    errorContext: 'API Error (Import Backup):'
  });
}

export async function restoreBackup(backupId: string, guildId = authStore.selectedGuildId) {
  return dashboardRequest(`/backups/${backupId}/restore`, {
    method: 'POST',
    successMessage: m.api_ok_restore_backup(),
    guildId,
    errorContext: 'API Error (Restore Backup):'
  });
}

/** Ce que la restauration changerait, sans rien appliquer. */
export async function fetchRestorePreview(backupId: string, guildId = authStore.selectedGuildId) {
  return dashboardRequest<RestorePreview>(`/backups/${backupId}/restore-preview`, {
    method: 'GET',
    guildId,
    errorContext: 'API Error (Restore Preview):'
  });
}

/** Annulation ciblée des changements récents. */
export async function fetchRecentChanges() {
  return dashboardRequest<RecentChanges>('/backups/changes', { method: 'GET', errorContext: 'API Error (Recent Changes):' });
}

export async function fetchRevertJob() {
  return dashboardRequest<{ job: RevertJob | null }>('/backups/changes/job', { method: 'GET', errorContext: 'API Error (Revert Job):' });
}

export async function fetchRevertPreview(entryIds: string[]) {
  return dashboardRequest<RevertPreview>('/backups/changes/preview', { method: 'POST', payload: { entryIds }, errorContext: 'API Error (Revert Preview):' });
}

export async function startRevert(entryIds: string[]) {
  return dashboardRequest('/backups/changes/revert', { method: 'POST', payload: { entryIds }, successMessage: m.rvt_started(), errorContext: 'API Error (Revert):' });
}

export async function setRevertAdmins(adminsAllowed: boolean) {
  return dashboardRequest<{ adminsAllowed: boolean }>('/backups/changes/settings', { method: 'PUT', payload: { adminsAllowed }, errorContext: 'API Error (Revert Settings):' });
}
