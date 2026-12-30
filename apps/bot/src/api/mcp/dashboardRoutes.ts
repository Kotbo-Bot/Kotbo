/**
 * Outils MCP adossés aux routes du dashboard.
 *
 * Ces modules gardent leurs règles (bornes, états, droits, journal) dans leurs routes :
 * l'outil appelle la route au nom du propriétaire de la clé plutôt que d'en refaire une
 * copie. Le propriétaire ne fait donc rien par le MCP qu'il ne ferait dans le dashboard.
 */
import type { Client } from 'discord.js';
import type { Hono } from 'hono';
import { internalEnv } from '../shared/internalActor.js';
import { dashboardData, dashboardPath, refuseTool, ToolRefusal, type DashboardMethod, type DashboardQuery } from './dashboardRequest.js';
import { ok, resolveChannel, resolveMember, toolError, type McpToolContext, type McpToolHandler } from './toolkit.js';

const apps = new WeakMap<Client, Promise<Hono>>();

/** Routeur que les outils de ce client appelleront. */
export function bindDashboardApp(client: Client, app: Promise<Hono>): Promise<Hono> {
  apps.set(client, app);
  app.catch(() => apps.delete(client));
  return app;
}

/** Chargé au premier appel : les routes importent elles-mêmes des morceaux du MCP. */
function dashboardApp(client: Client): Promise<Hono> {
  return apps.get(client) ?? bindDashboardApp(client, import('../hono/dashboard/index.js').then(({ createDashboardRouter }) => {
    const router = createDashboardRouter(client);
    // L'outil met l'erreur en forme lui-même (`toolError`).
    router.onError((error) => { throw error; });
    return router;
  }));
}

type Path = ReadonlyArray<string | number>;
type Body = Record<string, unknown>;

export function dashboardRoutes(ctx: Pick<McpToolContext, 'client' | 'guildId' | 'ownerId' | 'keyName'>) {
  const { client, guildId, ownerId, keyName } = ctx;

  // Le type de retour dépend de la route, que chaque outil connaît.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function call(method: DashboardMethod, path: Path, body?: Body, query?: DashboardQuery): Promise<any> {
    if (!ownerId) {
      return refuseTool("Cette clé MCP n'est rattachée à aucun compte Discord, et cet outil agit avec les droits de son propriétaire. Recrée-la depuis le dashboard.");
    }
    const owner = client.users.cache.get(ownerId)?.username ?? 'propriétaire';
    const app = await dashboardApp(client);
    const response = await app.request(
      dashboardPath(guildId, path, query),
      {
        method,
        ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
      },
      internalEnv({ userId: ownerId, username: `MCP[${keyName ?? 'agent'}] ${owner}` }),
    );
    return dashboardData(response.status, await response.text());
  }

  return {
    get: (path: Path, query?: DashboardQuery) => call('GET', path, undefined, query),
    post: (path: Path, body?: Body) => call('POST', path, body),
    put: (path: Path, body?: Body) => call('PUT', path, body),
    patch: (path: Path, body?: Body) => call('PATCH', path, body),
    remove: (path: Path) => call('DELETE', path),

    /** Id du salon donné par son nom, sa mention ou son id ; `null` = aucun salon. */
    channel<T extends string | null | undefined>(raw: T): string | Extract<T, null | undefined> {
      if (raw === undefined || raw === null) return raw as Extract<T, null | undefined>;
      const resolved = resolveChannel(guildId, client, raw);
      if (!resolved.ok) throw new ToolRefusal(resolved.response);
      return resolved.channel.id;
    },

    async member(raw: string): Promise<string> {
      const resolved = await resolveMember(guildId, raw);
      if (!resolved.ok) throw new ToolRefusal(resolved.response);
      return resolved.userId;
    },

    /** Gestionnaire d'outil : rend ce que `action` renvoie, ou le refus rencontré en route. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    run: (action: (args: any) => Promise<unknown>): McpToolHandler => async (args) => {
      try {
        return ok(await action(args));
      } catch (error) {
        return error instanceof ToolRefusal ? error.response : toolError(error);
      }
    },
  };
}

export type DashboardRoutes = ReturnType<typeof dashboardRoutes>;
