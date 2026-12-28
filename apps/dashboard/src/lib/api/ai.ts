/** Fonctionnalités IA du serveur : clés, choix par module, rapport Analytics rédigé. */
import { dashboardFetch } from './client';
import { m } from '../i18n';
import { authStore } from '../stores/auth.svelte';

export type AiModule = 'tickets' | 'analytics' | 'level_import' | 'moderation' | 'management' | 'writing';

export interface AiKey {
  id: string;
  label: string;
  provider: string;
  model: string | null;
  hourlyLimit: number;
  monthlyLimit: number;
  usedThisMonth: number;
}

export interface AiSettings {
  planOk: boolean;
  kotboAvailable: boolean;
  kotboHourlyLimits: Record<AiModule, number>;
  kotboUsed: number;
  providers: string[];
  modules: Record<AiModule, string>;
  keys: AiKey[];
}

export interface AiReportText {
  summary: string;
  causes: string[];
  actions: string[];
}

const assistTasks = new Map<string, Promise<string[]>>();

async function call<T>(path: string, method = 'GET', payload?: unknown, timeoutMs?: number): Promise<T> {
  const res = await dashboardFetch(path, { method, payload, timeoutMs });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || m.common_error());
  // Un réglage d'IA change les aides proposées à l'écran.
  if (method !== 'GET' && path.startsWith('/ai/') && path !== '/ai/assist') assistTasks.clear();
  return body as T;
}

export const fetchAiSettings = () => call<AiSettings>('/ai');
export const addAiKey = (input: { label: string; provider: string; apiKey: string }) => call<AiSettings>('/ai/keys', 'POST', input);
export const saveAiKeyLimits = (id: string, hourlyLimit: number, monthlyLimit: number) =>
  call<AiSettings>(`/ai/keys/${encodeURIComponent(id)}`, 'PUT', { hourlyLimit, monthlyLimit });
export const fetchAiModels = (id: string) => call<{ models: string[] }>(`/ai/keys/${encodeURIComponent(id)}/models`);
export const saveAiKeyModel = (id: string, model: string) => call<AiSettings>(`/ai/keys/${encodeURIComponent(id)}/model`, 'PUT', { model });
export const removeAiKey = (id: string) => call<AiSettings>(`/ai/keys/${encodeURIComponent(id)}`, 'DELETE');
export const saveAiModule = (module: AiModule, choice: string) => call<AiSettings>('/ai/modules', 'PUT', { module, choice });
/** `report` nul : l'IA est éteinte pour Analytics, ou le serveur est en gratuit. */
export const fetchAiReport = (digest: string, locale: string) =>
  call<{ report: AiReportText | null }>('/analytics/ai-report', 'POST', { digest, locale }, 90_000);

export type AssistTaskId =
  | 'sanction_report' | 'ban_appeal_summary' | 'ban_appeal_reply' | 'transcript_summary' | 'message_summary'
  | 'application_summary' | 'suggestion_reply' | 'staff_review' | 'pulse_summary'
  | 'announcement' | 'auto_response' | 'rule' | 'site_text' | 'daily_question';

/** Aides que la personne peut demander sur ce serveur, demandées une fois par serveur. */
export function fetchAssistTasks(): Promise<string[]> {
  const guildId = authStore.selectedGuildId ?? '';
  let tasks = assistTasks.get(guildId);
  if (!tasks) {
    tasks = call<{ tasks: string[] }>('/ai/assist').then((res) => res.tasks).catch(() => {
      assistTasks.delete(guildId);
      return [];
    });
    assistTasks.set(guildId, tasks);
  }
  return tasks;
}

export const requestAssist = (task: AssistTaskId, input: string, instruction: string, locale: string) =>
  call<{ text: string }>('/ai/assist', 'POST', { task, input, instruction, locale }, 120_000);
