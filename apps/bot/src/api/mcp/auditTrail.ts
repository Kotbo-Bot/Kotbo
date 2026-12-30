/**
 * Trace des actions MCP dans le journal du dashboard.
 *
 * Chaque outil écrit sa propre ligne avec `ctx.audit`, mais rien n'y obligeait :
 * toute la gestion du staff n'en laissait aucune. La garde pose une ligne
 * générique quand une écriture réussit sans s'être inscrite, y compris pour les
 * outils à venir.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { mcpToolRight } from './toolModules.js';
import type { McpToolHandler } from './toolResult.js';

const currentCall = new AsyncLocalStorage<{ audited: boolean }>();

/** L'outil en cours a écrit sa ligne : la garde n'en ajoute pas. */
export function markAudited(): void {
  const call = currentCall.getStore();
  if (call) call.audited = true;
}

/** Aperçus d'images, et demande d'accord dont la ligne du journal est la demande elle-même. */
const UNTRACKED = /studio|^request_staff_approval$/;

/** Arguments qui disent sur quoi porte l'action ; un texte libre (note, message) n'entre pas au journal. */
const LOGGED_ARG = /(^|_)(ids?|member|assignee|role|name|key|title|status|grade|mode|enabled|channel)$/;
const MAX_DETAILS = 300;

export function describeToolArgs(args: Record<string, unknown> | undefined): string {
  return Object.entries(args ?? {})
    .filter(([key, value]) => key !== 'key_name' && LOGGED_ARG.test(key) && value !== undefined && value !== null)
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : String(value)}`)
    .join(' | ')
    .slice(0, MAX_DETAILS);
}

export function withAuditTrail(
  toolName: string,
  handler: McpToolHandler,
  write: (details: string) => Promise<unknown>,
): McpToolHandler {
  if (mcpToolRight(toolName) === 'canView' || UNTRACKED.test(toolName)) return handler;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (args: any) => {
    const call = { audited: false };
    return currentCall.run(call, async () => {
      const result = await handler(args);
      if (!result.isError && !call.audited) await write(describeToolArgs(args));
      return result;
    });
  };
}

/** `key_name` est rempli par l'agent : le nom de la vraie clé le remplace. */
export function withKeyName(
  config: { inputSchema?: Record<string, unknown> },
  handler: McpToolHandler,
  keyName: string | null | undefined,
): McpToolHandler {
  if (!keyName || !config.inputSchema || !('key_name' in config.inputSchema)) return handler;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (args: any) => handler({ ...args, key_name: keyName });
}
