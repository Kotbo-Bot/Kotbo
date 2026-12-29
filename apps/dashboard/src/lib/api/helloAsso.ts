/** Connexion HelloAsso du serveur. */
import { authStore } from '../stores/auth.svelte';
import { dashboardRequest } from './client';

export interface HelloAssoState {
  connection: {
    organizationSlug: string;
    clientId: string;
    formSlug: string | null;
    minAmount: number | null;
    acceptMemberships: boolean;
    webhookUrl: string;
    lastNotificationAt: string | null;
  } | null;
  workflowReady: boolean;
}

export interface HelloAssoInput {
  organizationSlug: string;
  clientId: string;
  clientSecret: string;
  formSlug: string;
  minAmount: number | null;
  acceptMemberships: boolean;
}

const base = '/helloasso';

export function fetchHelloAsso(guildId = authStore.selectedGuildId) {
  return dashboardRequest<HelloAssoState>(base, { guildId, errorContext: 'API Error (HelloAsso):' });
}

export function saveHelloAsso(input: HelloAssoInput, guildId = authStore.selectedGuildId) {
  return dashboardRequest<HelloAssoState>(base, { method: 'PUT', payload: input, guildId, errorContext: 'API Error (Save HelloAsso):' });
}

export function deleteHelloAsso(guildId = authStore.selectedGuildId) {
  return dashboardRequest<HelloAssoState>(base, { method: 'DELETE', guildId, errorContext: 'API Error (Delete HelloAsso):' });
}
