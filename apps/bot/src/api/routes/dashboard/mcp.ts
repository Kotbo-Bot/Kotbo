import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { Client } from 'discord.js';
import { logger } from '../../../utils/logger.js';
import { getMcpConnectionLogs, makeMcpDirectUrl } from '../../mcp/mcpServer.js';
import { createMcpKey, getMcpKeys, deactivateMcpKey, findActiveMcpKeyById } from '../../mcp/mcpKeyService.js';
import type { McpKeyPermission } from '@prisma/client';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
import { canManageMcpKeys } from './featureGate.js';
import prisma from '../../../utils/db.js';
import { MCP_TONE_MAX } from '../../mcp/guides.js';

const VALID_PERMISSIONS: McpKeyPermission[] = [
  'READ_STATS',
  'READ_MEMBERS',
  'READ_SANCTIONS',
  'READ_STAFF',
  'READ_TICKETS',
  'READ_COMMUNITY',
  'READ_ECONOMY',
  'READ_MODERATION',
  'READ_ANALYTICS',
  'WRITE_SANCTIONS',
  'WRITE_MESSAGES',
  'WRITE_TICKETS',
  'WRITE_COMMUNITY',
  'WRITE_MEMBERS',
  'READ_WORKFLOWS',
  'WRITE_WORKFLOWS',
  'READ_SITE',
  'WRITE_SITE',
];

export function createMcpKeysRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId';

  // Une clé agit avec les droits de ses permissions : seuls un administrateur
  // ou un rôle à qui le Centre de gestion a donné « Configurer » sur la
  // fonctionnalité des clés MCP peuvent la gérer.
  const adminOnly = createMiddleware(async (c, next) => {
    if (!(await canManageMcpKeys(client, c.req.param('guildId')!, c.var.effectiveAccess, c.var.dashboardUser.userId))) {
      return send(c, { error: 'Réservé aux administrateurs du dashboard ou aux rôles autorisés.' }, 403);
    }
    await next();
  });
  const gate = [...guildRoute(client), adminOnly] as const;

  router.get(`${base}/mcp-logs`, ...gate, (c) => send(c, { logs: getMcpConnectionLogs(c.req.param('guildId')) }));

  router.get(`${base}/mcp-tone`, ...gate, async (c) => {
    const guild = await prisma.guild.findUnique({ where: { id: c.req.param('guildId') }, select: { mcpTone: true } });
    return send(c, { tone: guild?.mcpTone ?? '', max: MCP_TONE_MAX });
  });

  router.put(`${base}/mcp-tone`, ...gate, async (c) => {
    try {
      const body = await readBody<{ tone?: string }>(c);
      if (typeof body?.tone !== 'string' || body.tone.length > MCP_TONE_MAX) {
        return send(c, { error: `Texte requis (${MCP_TONE_MAX} caractères au plus).` }, 400);
      }
      const tone = body.tone.trim();
      await prisma.guild.update({ where: { id: c.req.param('guildId') }, data: { mcpTone: tone || null } });
      return send(c, { tone, max: MCP_TONE_MAX });
    } catch (error) {
      return fail(c, error, "Erreur lors de l'enregistrement du ton", 'MCPKeyRoutes');
    }
  });

  router.get(`${base}/mcp-keys`, ...gate, async (c) => {
    try {
      return send(c, await getMcpKeys(c.req.param('guildId')));
    } catch (error) {
      logger.error('MCPKeyRoutes', 'Error fetching MCP keys:', error);
      return fail(c, error, 'Erreur lors de la récupération des clés MCP', 'MCPKeyRoutes');
    }
  });

  router.post(`${base}/mcp-keys`, ...gate, async (c) => {
    try {
      const body = await readBody<{ name?: string; permissions?: string[] }>(c);
      if (!body?.name || typeof body.name !== 'string' || !body.name.trim()) {
        return send(c, { error: 'Le champ "name" est requis.' }, 400);
      }

      if (body.permissions !== undefined && !Array.isArray(body.permissions)) {
        return send(c, { error: 'Permissions invalides' }, 400);
      }

      const permissions: McpKeyPermission[] = (body.permissions ?? ['READ_STATS', 'READ_MEMBERS', 'READ_SANCTIONS'])
        .filter((p): p is McpKeyPermission => VALID_PERMISSIONS.includes(p as McpKeyPermission));

      // La cle agit au nom de qui la cree : c'est ce rattachement qui permet
      // de la couper quand ce compte perd ses droits sur le serveur.
      const created = await createMcpKey(c.req.param('guildId'), body.name.trim(), permissions, c.var.dashboardUser.userId);
      return send(c, {
        id: created.id,
        name: created.name,
        displayKey: created.displayKey,
        permissions: created.permissions,
        isActive: created.isActive,
        createdAt: created.createdAt,
        fullKey: created.fullKey,
      }, 201);
    } catch (error) {
      logger.error('MCPKeyRoutes', 'Error creating MCP key:', error);
      return fail(c, error, 'Erreur lors de la création de la clé MCP', 'MCPKeyRoutes');
    }
  });

  router.get(`${base}/mcp-keys/:keyId/direct-url`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const key = await findActiveMcpKeyById(c.req.param('keyId'), guildId);
      if (!key) return send(c, { error: 'Clé MCP introuvable ou inactive' }, 404);
      // L'URL agit avec les droits du propriétaire de la clé : hors administrateur, chacun n'obtient que la sienne.
      if (key.ownerId !== c.var.dashboardUser.userId && !c.var.effectiveAccess.canManageSettings) {
        return send(c, { error: "Seul un administrateur peut obtenir l'URL directe de la clé de quelqu'un d'autre." }, 403);
      }
      return send(c, makeMcpDirectUrl({ headers: c.req.header() }, new URL(c.req.url), guildId, key.id));
    } catch (error) {
      logger.error('MCPKeyRoutes', 'Error creating MCP direct URL:', error);
      return fail(c, error, 'Erreur lors de la génération de l URL MCP directe', 'MCPKeyRoutes');
    }
  });

  router.delete(`${base}/mcp-keys/:keyId`, ...gate, async (c) => {
    try {
      await deactivateMcpKey(c.req.param('guildId'), c.req.param('keyId'));
      return send(c, { ok: true });
    } catch (error) {
      logger.error('MCPKeyRoutes', 'Error deactivating MCP key:', error);
      return fail(c, error, 'Erreur lors de la suppression de la clé MCP', 'MCPKeyRoutes');
    }
  });

  return router;
}
