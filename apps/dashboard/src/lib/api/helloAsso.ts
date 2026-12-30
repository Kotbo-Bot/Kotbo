/** Connexion HelloAsso du serveur. */
import { authStore } from '../stores/auth.svelte';
import { dashboardRequest } from './client';

export interface HelloAssoTier {
  min: number;
  roleId: string;
}

export interface HelloAssoPayment {
  id: string;
  orderId: string;
  amount: number;
  campaign: string;
  type: 'membership' | 'donation' | 'other';
  createdAt: string;
  payerName: string | null;
  payerEmail: string | null;
  roleIds: string[];
  member: { userId: string; name: string; username: string | null; avatarUrl: string | null } | null;
}

export interface HelloAssoState {
  connection: {
    organizationSlug: string;
    clientId: string;
    formSlug: string | null;
    minAmount: number | null;
    acceptMemberships: boolean;
    memberRoleId: string | null;
    donorTiers: HelloAssoTier[];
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

export function saveHelloAssoRoles(input: { memberRoleId: string | null; donorTiers: HelloAssoTier[] }, guildId = authStore.selectedGuildId) {
  return dashboardRequest<HelloAssoState>(`${base}/roles`, { method: 'PUT', payload: input, guildId, errorContext: 'API Error (HelloAsso roles):' });
}

export function fetchHelloAssoPayments(guildId = authStore.selectedGuildId) {
  return dashboardRequest<{ payments: HelloAssoPayment[] }>(`${base}/payments`, { guildId, errorContext: 'API Error (HelloAsso payments):' });
}

export function linkHelloAssoPayment(paymentId: string, userId: string, guildId = authStore.selectedGuildId) {
  return dashboardRequest(`${base}/payments/${paymentId}/member`, { method: 'PUT', payload: { userId }, guildId, errorContext: 'API Error (HelloAsso link):' });
}

export function unlinkHelloAssoPayment(paymentId: string, guildId = authStore.selectedGuildId) {
  return dashboardRequest(`${base}/payments/${paymentId}/member`, { method: 'DELETE', guildId, errorContext: 'API Error (HelloAsso unlink):' });
}
