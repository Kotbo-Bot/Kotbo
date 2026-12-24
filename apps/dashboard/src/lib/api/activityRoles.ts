/** Rôles d'activité (page Rôles par réaction). */
import { authStore } from '../stores/auth.svelte';
import { apiRequest } from './client';

export interface ActivityRoleRule {
  roleId: string;
  metric: 'messages' | 'voice';
  threshold: number;
  periodDays: number;
  removeInactive: boolean;
}

const base = () => `/api/activity-roles/${authStore.selectedGuildId || ''}`;
const errorContext = 'API Error (Activity roles):';

export const fetchActivityRoles = () =>
  apiRequest<{ rules: (ActivityRoleRule & { id: string })[] }>(base(), { errorContext });
export const previewActivityRole = (rule: ActivityRoleRule) =>
  apiRequest<{ add: number; remove: number }>(`${base()}/preview`, { method: 'POST', payload: rule, errorContext });
export const saveActivityRole = (rule: ActivityRoleRule) =>
  apiRequest<{ rule: { id: string } }>(base(), { method: 'PUT', payload: rule, errorContext });
export const deleteActivityRole = (id: string) =>
  apiRequest<{ ok: boolean }>(`${base()}/${id}`, { method: 'DELETE', errorContext });
