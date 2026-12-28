/** Fonctionnalités IA du serveur : clés, choix par module, rapport Analytics rédigé. */
import { dashboardFetch } from './client';
import { m } from '../i18n';

export type AiModule = 'tickets' | 'analytics' | 'level_import';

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

async function call<T>(path: string, method = 'GET', payload?: unknown, timeoutMs?: number): Promise<T> {
  const res = await dashboardFetch(path, { method, payload, timeoutMs });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || m.common_error());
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
