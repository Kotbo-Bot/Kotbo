/** Forme des appels d'un outil MCP vers une route du dashboard, sans dépendance au bot. */
import { err, PANNE_INTERNE_META, type McpToolHandler } from './toolResult.js';

type ToolResult = Awaited<ReturnType<McpToolHandler>>;

export type DashboardMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type DashboardQuery = Record<string, string | number | boolean | string[] | null | undefined>;

/** Refus à rendre tel quel à l'agent. */
export class ToolRefusal extends Error {
  constructor(readonly response: ToolResult) {
    super('Refus');
  }
}

export function refuseTool(message: string, meta?: Record<string, unknown>): never {
  throw new ToolRefusal(err(message, meta));
}

/**
 * Adresse de la route. Chaque morceau est encodé, et un morceau vide, `.` ou `..` est
 * refusé : un identifiant fourni par l'agent mènerait sinon à la route d'un autre module.
 */
export function dashboardPath(guildId: string, segments: ReadonlyArray<string | number>, query: DashboardQuery = {}): string {
  const parts = segments.map((segment) => {
    const value = String(segment);
    if (/^\s*\.{0,2}\s*$/.test(value)) return refuseTool('Identifiant invalide.');
    return encodeURIComponent(value);
  });
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue;
    for (const item of [value].flat()) params.append(key, String(item));
  }
  const search = params.toString();
  return `/api/dashboard/guilds/${guildId}/${parts.join('/')}${search ? `?${search}` : ''}`;
}

/** Contenu d'une réponse de route ; un statut d'erreur devient un refus avec le message de la route. */
export function dashboardData(status: number, text: string): unknown {
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Réponse sans JSON : seul le statut compte.
  }
  if (status < 400) return data;
  const message = (data as { error?: unknown } | null)?.error;
  return refuseTool(
    typeof message === 'string' && message ? message : `La demande a échoué (${status}).`,
    status >= 500 ? { [PANNE_INTERNE_META]: true } : undefined,
  );
}

/** Retire les champs non fournis : la route garde alors leur valeur. */
export function provided<T extends Record<string, unknown>>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;
}
