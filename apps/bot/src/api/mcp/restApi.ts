/**
 * API REST en lecture : expose les outils de lecture MCP en GET, avec la même
 * clé `mcp_…` créée depuis le dashboard (mêmes permissions, même plafond,
 * même offre). Pas de second jeu de requêtes à maintenir : chaque outil MCP
 * de lecture devient une route.
 *
 *   GET /api/v1/:guildId                → outils accessibles à la clé
 *   GET /api/v1/:guildId/:outil?arg=…   → résultat de l'outil, en JSON
 *
 * Authentification : `Authorization: Bearer mcp_…` ou `X-API-Key: mcp_…`.
 */
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { verifyMcpKey } from './mcpKeyService.js';
import { registerMcpTools } from './mcpTools.js';
import { checkRateLimit, isValidMcpGuildId, MCP_RATE_LIMIT, mcpRateLimiter } from './mcpServer.js';
import { PANNE_INTERNE_META, type McpToolConfig, type McpToolHandler } from './toolkit.js';
import { getGuildPlan } from '../../services/system/planService.js';
import { logger } from '../../utils/logger.js';
import { GENERIC_ERROR_MESSAGE, publicErrorMessage } from '../../utils/publicError.js';

// shortcut: lecture seule déduite du nom de l'outil, faute d'annotation readOnlyHint sur les outils.
export const isReadTool = (name: string) => /^(get|list|search|read)_/.test(name);

type Tool = { config: McpToolConfig; handler: McpToolHandler };

function collectTools(guildId: string, permissions: Parameters<typeof registerMcpTools>[2], client: Client, ownerId: string | null, keyId: string) {
  const tools = new Map<string, Tool>();
  const collector = {
    registerTool: (name: string, config: McpToolConfig, handler: McpToolHandler) => {
      if (isReadTool(name)) tools.set(name, { config, handler });
    },
  };
  registerMcpTools(collector as unknown as McpServer, guildId, permissions, client, { ownerId, keyId });
  return tools;
}

function inputSchemaOf(config: McpToolConfig): z.ZodObject<z.ZodRawShape> {
  const raw = config.inputSchema ?? {};
  return raw instanceof z.ZodObject ? raw : z.object(raw as z.ZodRawShape);
}

function lectureJson(texte: string): unknown[] {
  try {
    return [JSON.parse(texte)];
  } catch {
    return [];
  }
}

/**
 * La query string n'a que des chaînes : chaque champ garde sa valeur brute si
 * son schéma l'accepte, sinon on essaie sa lecture JSON (nombre, booléen,
 * tableau), puis un tableau d'une valeur. Les IDs Discord restent des chaînes,
 * JSON.parse les arrondirait.
 */
export function argsFromQuery(schema: z.ZodObject<z.ZodRawShape>, params: URLSearchParams) {
  const args: Record<string, unknown> = {};
  for (const key of new Set(params.keys())) {
    const values = params.getAll(key);
    const raw: unknown = values.length > 1 ? values : values[0];
    const field = schema.shape[key];
    if (!field) {
      args[key] = raw;
      continue;
    }
    // Le JSON passe avant la valeur seule : `["1","2"]` serait sinon un tableau d'un élément.
    const lectures = [raw, ...lectureJson(String(raw)), [raw]];
    const valides = lectures.filter((lecture) => field.safeParse(lecture).success);
    args[key] = valides.length > 0 ? valides[0] : raw;
  }
  return schema.strict().safeParse(args);
}

export function statutOutil(result: Pick<CallToolResult, 'isError' | '_meta'>): number {
  if (!result.isError) return 200;
  if (result._meta?.['mcp/www_authenticate']) return 403;
  return result._meta?.[PANNE_INTERNE_META] ? 500 : 400;
}

export type ApiKey = NonNullable<Awaited<ReturnType<typeof verifyMcpKey>>>;

/** Offre, clé et plafond communs à toute l'API REST. Rend la réponse d'erreur, ou la clé. */
export async function authenticateApiKey(c: Context, client: Client, guildId: string): Promise<Response | { key: ApiKey; guildId: string }> {
  if (!isValidMcpGuildId(guildId)) {
    return c.json({ error: 'invalid_guild_id', error_description: 'Identifiant de serveur invalide.' }, 400);
  }
  if ((await getGuildPlan(guildId)) === 'FREE') {
    return c.json({
      error: 'plan_required',
      error_description: "L'API Kotbo fait partie de l'offre complète. Abonne le serveur depuis la page Facturation du dashboard.",
    }, 402);
  }

  const authHeader = c.req.header('authorization');
  const headerKey = c.req.header('x-api-key');
  const rawKey = (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : headerKey)?.trim();
  const key = rawKey?.startsWith('mcp_') ? await verifyMcpKey(rawKey, guildId, client) : null;
  if (!key) {
    return c.json({ error: 'invalid_api_key', error_description: 'Clé API absente, invalide ou inactive pour ce serveur.' }, 401);
  }
  const allowed = checkRateLimit(key.id);
  c.header('X-RateLimit-Limit', String(MCP_RATE_LIMIT));
  c.header('X-RateLimit-Remaining', String(Math.max(0, MCP_RATE_LIMIT - (mcpRateLimiter.get(key.id)?.length ?? 0))));
  if (!allowed) {
    c.header('Retry-After', '60');
    return c.json({ error: 'rate_limited', error_description: `Trop de requêtes (${MCP_RATE_LIMIT} req/min max).` }, 429);
  }
  return { key, guildId };
}

export function createRestApiRouter(client: Client) {
  const router = new Hono();

  router.on(['GET', 'POST', 'PUT', 'DELETE', 'PATCH'], '/api/v1/:guildId/:toolName?', async (c) => {
    const guildId = c.req.param('guildId');
    if (!guildId || !isValidMcpGuildId(guildId)) {
      return c.json({ error: 'invalid_guild_id', error_description: 'Chemin attendu : /api/v1/:guildId/:outil' }, 400);
    }
    if (c.req.method !== 'GET') {
      return c.json({ error: 'method_not_allowed', error_description: "L'API REST est en lecture seule (GET)." }, 405);
    }

    const auth = await authenticateApiKey(c, client, guildId);
    if (auth instanceof Response) return auth;
    const { key } = auth;

    const tools = collectTools(guildId, key.permissions, client, key.ownerId ?? null, key.id);
    const toolName = c.req.param('toolName');

    if (!toolName) {
      return c.json({
        permissions: key.permissions,
        tools: [...tools].map(([name, { config }]) => ({
          name,
          description: config.description ?? null,
          params: zodToJsonSchema(inputSchemaOf(config)),
        })),
      }, 200);
    }

    const tool = tools.get(toolName);
    if (!tool) {
      return c.json({ error: 'unknown_tool', error_description: `Outil « ${toolName} » introuvable ou non autorisé pour cette clé.` }, 404);
    }

    const url = new URL(c.req.url);
    const parsed = argsFromQuery(inputSchemaOf(tool.config), url.searchParams);
    if (!parsed.success) {
      return c.json({ error: 'invalid_params', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400);
    }

    try {
      const result = await tool.handler(parsed.data);
      const text = result.content?.find((item) => item.type === 'text')?.text ?? 'null';
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        data = { text };
      }
      return c.json(data, statutOutil(result) as 200);
    } catch (e) {
      logger.error('RestApi', `Outil ${toolName} en échec :`, e);
      return c.json({ error: publicErrorMessage(e, GENERIC_ERROR_MESSAGE, 'RestApi') }, 500);
    }
  });

  return router;
}
