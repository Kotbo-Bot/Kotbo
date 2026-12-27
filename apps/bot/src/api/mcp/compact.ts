/**
 * Mode compact (`?mode=compact`) : `tools/list` n'expose que trois outils, et
 * les autres se cherchent puis s'appellent à travers eux. Ils restent
 * enregistrés avec leurs gardes (permission, module, salon sensible) : passer
 * par `call_tool` ne contourne rien.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { GENERIC_ERROR_MESSAGE, publicErrorMessage } from '../../utils/publicError.js';
import { err, ok, type McpToolHandler } from './toolResult.js';

export const COMPACT_TOOL_NAMES = new Set(['search_tools', 'call_tool', 'batch_call']);

export const COMPACT_INSTRUCTIONS =
  'Mode compact : les outils Kotbo sont masqués. Trouve-les avec search_tools (nom, description, arguments), puis lance-les avec call_tool, ou batch_call pour en enchaîner plusieurs.';

const MAX_BATCH = 20;

type RegisteredTool = { description?: string; inputSchema?: unknown; enabled?: boolean };

type Internals = {
  _registeredTools: Record<string, RegisteredTool>;
  validateToolInput(tool: unknown, args: unknown, name: string): Promise<unknown>;
  executeToolHandler(tool: unknown, args: unknown, extra: Record<string, unknown>): Promise<CallToolResult>;
};

/** Un outil sans argument (`inputSchema: {}`) est stocké en objet zod 4, que le convertisseur refuse. */
export function zodSchemaToToolInputSchema(schema: unknown): Record<string, unknown> {
  if (!schema) return { type: 'object', properties: {} };

  try {
    const converted = zodToJsonSchema(schema as never) as Record<string, unknown>;
    if (converted && converted.type === 'object') return converted;
  } catch {
    // fall through
  }

  return { type: 'object', properties: {} };
}

const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

async function runTool(srv: Internals, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  const tool = srv._registeredTools[name];
  if (!tool || tool.enabled === false || COMPACT_TOOL_NAMES.has(name)) {
    return err(`Outil introuvable : ${name}. Cherche son nom exact avec search_tools.`);
  }
  try {
    return await srv.executeToolHandler(tool, await srv.validateToolInput(tool, args, name), {});
  } catch (error: unknown) {
    // Même règle qu'un appel direct : un code numérique est une erreur de paramètres, destinée à l'agent.
    return err(
      typeof (error as { code?: unknown })?.code === 'number' && error instanceof Error
        ? error.message
        : publicErrorMessage(error, GENERIC_ERROR_MESSAGE, 'MCP'),
    );
  }
}

function searchTools(srv: Internals, query: string, limit: number): CallToolResult {
  const terms = normalize(query).split(/[^a-z0-9]+/).filter(Boolean);
  const matches = Object.entries(srv._registeredTools)
    .filter(([name, tool]) => tool.enabled !== false && !COMPACT_TOOL_NAMES.has(name))
    .map(([name, tool]) => {
      const inName = normalize(name);
      const inDescription = normalize(tool.description ?? '');
      const score = terms.reduce((sum, t) => sum + (inName.includes(t) ? 3 : 0) + (inDescription.includes(t) ? 1 : 0), 0);
      return { name, tool, score };
    })
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  if (matches.length === 0) return ok({ tools: [], hint: 'Aucun outil trouvé : essaie un autre mot, en français ou en anglais.' });

  return ok({
    total: matches.length,
    tools: matches.slice(0, limit).map(({ name, tool }) => ({
      name,
      description: tool.description,
      inputSchema: zodSchemaToToolInputSchema(tool.inputSchema),
    })),
  });
}

/**
 * @param charge compte un appel dans le plafond de la clé ; `false` quand il est atteint.
 *               Un lot ne vaut qu'une requête HTTP, chaque appel au-delà du premier est donc compté ici.
 */
export function registerCompactTools(mcpServer: McpServer, charge: () => boolean) {
  const srv = mcpServer as unknown as Internals;
  // Même vue non générique que dans `mcpTools.ts` : l'inférence du SDK coûte des Go au typecheck.
  const register = mcpServer.registerTool.bind(mcpServer) as unknown as (name: string, config: object, cb: McpToolHandler) => void;

  const call = { name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) };

  register(
    'search_tools',
    {
      description: 'Cherche les outils Kotbo par mots-clés (ex. « sanction », « ticket close ») et renvoie leurs arguments.',
      inputSchema: { query: z.string().min(1), limit: z.number().int().min(1).max(20).default(8) },
      annotations: { readOnlyHint: true },
    },
    ({ query, limit }) => searchTools(srv, query, limit),
  );

  register(
    'call_tool',
    {
      description: 'Lance un outil Kotbo trouvé avec search_tools. Peut écrire, sanctionner ou supprimer selon l’outil visé.',
      inputSchema: call,
      annotations: { destructiveHint: true },
    },
    ({ name, arguments: args }) => runTool(srv, name, args),
  );

  register(
    'batch_call',
    {
      description: `Lance jusqu'à ${MAX_BATCH} outils Kotbo à la suite et s'arrête au premier échec.`,
      inputSchema: { calls: z.array(z.object(call)).min(1).max(MAX_BATCH) },
      annotations: { destructiveHint: true },
    },
    async ({ calls }: { calls: { name: string; arguments: Record<string, unknown> }[] }) => {
      const content: CallToolResult['content'] = [];
      for (const [i, { name, arguments: args }] of calls.entries()) {
        const result = i > 0 && !charge() ? err('Trop de requêtes (100 req/min max)') : await runTool(srv, name, args);
        content.push({ type: 'text', text: `#${i + 1} ${name}` }, ...result.content);
        if (result.isError) {
          content.push({ type: 'text', text: `Arrêt : ${calls.length - i - 1} appel(s) non lancé(s).` });
          return { content, isError: true, ...(result._meta ? { _meta: result._meta } : {}) };
        }
      }
      return { content };
    },
  );
}
