/**
 * Banc d'essai des outils MCP adossés aux routes du dashboard : un faux routeur note les
 * appels et rend la réponse prévue, l'outil et la construction de la requête sont réels.
 */
import { Hono } from 'hono';
import { Collection, type Client } from 'discord.js';
import { bindDashboardApp } from '../../api/mcp/dashboardRoutes.js';
import type { McpToolContext } from '../../api/mcp/toolkit.js';
import { internalActorOf } from '../../api/shared/internalActor.js';

export const OWNER = '100000000000000001';
export const SALON = '200000000000000002';
export const MEMBRE = '300000000000000003';

type Args = Record<string, unknown>;
type Result = { isError?: boolean; content: Array<{ text: string }> };

/** `replies` : réponse par « MÉTHODE chemin » (sous `/guilds/g/`), `{}` par défaut. */
export function mcpDashboardTools(
  register: (ctx: McpToolContext) => void,
  replies: Record<string, unknown> = {},
  ownerId: string | null = OWNER,
) {
  const calls: Array<{ route: string; body?: unknown }> = [];
  const actors: Array<string | undefined> = [];
  const permissions: Record<string, string> = {};
  const handlers: Record<string, (args: Args) => Promise<Result>> = {};

  const app = new Hono();
  app.all('*', async (c) => {
    const url = new URL(c.req.url);
    const route = `${c.req.method} ${url.pathname.replace('/api/dashboard/guilds/g/', '')}${url.search}`;
    const text = await c.req.text();
    calls.push({ route, ...(text ? { body: JSON.parse(text) } : {}) });
    actors.push(internalActorOf(c.env)?.userId);
    return c.json((replies[route] ?? {}) as object);
  });

  const channel = { id: SALON, name: 'annonces', isTextBased: () => true };
  const channels = new Collection([[SALON, channel]]);
  const client = {
    guilds: { cache: new Map([['g', { channels: { cache: channels } }]]) },
    users: { cache: new Map([[OWNER, { username: 'alice' }]]) },
  } as unknown as Client;
  void bindDashboardApp(client, Promise.resolve(app));

  register({
    server: { registerTool: (name: string, _config: unknown, cb: (typeof handlers)[string]) => { handlers[name] = cb; } },
    guildId: 'g',
    client,
    ownerId,
    keyName: 'essai',
    shouldRegister: () => true,
    guard: (permission: string, handler: (typeof handlers)[string]) => Object.assign(handler, { permission }),
    toolMeta: { securitySchemes: [] },
  } as unknown as McpToolContext);
  for (const [name, handler] of Object.entries(handlers)) permissions[name] = (handler as unknown as { permission: string }).permission;

  return {
    calls,
    actors,
    permissions,
    async tool(name: string, args: Args = {}) {
      const result = await handlers[name]!(args);
      return { isError: result.isError === true, data: JSON.parse(result.content[0]!.text) };
    },
  };
}
