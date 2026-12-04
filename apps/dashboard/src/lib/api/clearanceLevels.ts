/** Niveaux d'habilitation du staff, propres à chaque serveur. */
import { dashboardMutation, dashboardRequest } from './client';
import type { StaffClearanceLevel } from '../types';

export type ClearanceLevelPayload = { name?: string; color?: string | null; rank?: number };

export async function fetchClearanceLevels(guildId: string): Promise<StaffClearanceLevel[]> {
  const data = await dashboardRequest<{ levels?: StaffClearanceLevel[] }>('/staff/clearance-levels', {
    guildId,
    errorContext: 'API Error (Fetch Clearance Levels):',
  });
  return data?.levels ?? [];
}

export async function createClearanceLevel(guildId: string, payload: ClearanceLevelPayload): Promise<StaffClearanceLevel | null> {
  const data = await dashboardRequest<{ level?: StaffClearanceLevel }>('/staff/clearance-levels', {
    method: 'POST',
    payload,
    guildId,
    errorContext: 'API Error (Create Clearance Level):',
  });
  return data?.level ?? null;
}

export async function updateClearanceLevel(guildId: string, levelId: string, payload: ClearanceLevelPayload): Promise<StaffClearanceLevel | null> {
  const data = await dashboardRequest<{ level?: StaffClearanceLevel }>(`/staff/clearance-levels/${levelId}`, {
    method: 'PATCH',
    payload,
    guildId,
    errorContext: 'API Error (Update Clearance Level):',
  });
  return data?.level ?? null;
}

export function deleteClearanceLevel(guildId: string, levelId: string): Promise<boolean> {
  return dashboardMutation(`/staff/clearance-levels/${levelId}`, {
    method: 'DELETE',
    guildId,
    errorContext: 'API Error (Delete Clearance Level):',
  });
}
