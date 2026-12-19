import { OpenAPIHono } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { Client } from 'discord.js';
import { z } from 'zod';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { requireAuth } from '../middleware/auth.js';
import { resolveDashboardAccess, resolveMemberFeatureAccess } from '../../shared.js';
import { recordAdminAudit } from '../../../services/system/adminAuditService.js';
import { computeActivityRole, isSafeActivityRole, MAX_ACTIVITY_ROLES } from '../../../services/progression/activityRoleService.js';

// Rôles d'activité, affichés sur la page « Rôles par réaction » : mêmes droits.

const SNOWFLAKE = /^\d{17,20}$/;
const ruleSchema = z.object({
  roleId: z.string().regex(SNOWFLAKE),
  metric: z.enum(['messages', 'voice']),
  threshold: z.number().int().min(1).max(1_000_000),
  periodDays: z.number().int().min(1).max(90),
  removeInactive: z.boolean(),
});

export function createActivityRolesRouter(client: Client): OpenAPIHono {
  const app = new OpenAPIHono();
  const base = '/api/activity-roles/:guildId';

  const gate = async (c: Context, next: () => Promise<void>) => {
    const guildId = c.req.param('guildId') ?? '';
    if (!SNOWFLAKE.test(guildId)) return c.json({ error: 'invalid_guild' }, 400);
    const userId = c.var.auth.userId;
    const access = await resolveDashboardAccess(client, guildId, userId);
    if (!access.canViewDashboard) return c.json({ error: 'forbidden' }, 403);
    const features = access.canManageSettings ? {} : await resolveMemberFeatureAccess(client, guildId, access, userId);
    if (!access.canManageSettings && !features.reaction_roles?.canConfigure) return c.json({ error: 'forbidden' }, 403);
    if (access.viaGlobalAdmin && c.req.method !== 'GET') {
      void recordAdminAudit({
        actorId: userId,
        actorName: c.var.auth.username ?? null,
        action: 'dashboard.global_admin_write',
        targetType: 'guild',
        targetId: guildId,
        summary: `${c.req.method} ${c.req.path} sur ${client.guilds.cache.get(guildId)?.name ?? guildId}`,
        metadata: { method: c.req.method, route: c.req.path },
      });
    }
    await next();
  };
  for (const path of [base, `${base}/*`]) {
    app.use(path, requireAuth);
    app.use(path, gate);
  }

  /** Règle validée et rôle vérifié, ou la réponse d'erreur à renvoyer. */
  async function readRule(c: Context) {
    const parsed = ruleSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return { error: c.json({ error: 'invalid_rule' }, 400) };
    const guild = client.guilds.cache.get(c.req.param('guildId') ?? '');
    const role = guild?.roles.cache.get(parsed.data.roleId);
    if (!guild || !role || !isSafeActivityRole(role)) return { error: c.json({ error: 'unsafe_role' }, 400) };
    return { guild, rule: parsed.data };
  }

  app.get(base, async (c) => {
    const guildId = c.req.param('guildId');
    return c.json({ rules: await prisma.activityRole.findMany({ where: { guildId }, orderBy: { createdAt: 'asc' } }) });
  });

  app.post(`${base}/preview`, async (c) => {
    const { error, guild, rule } = await readRule(c);
    if (error) return error;
    try {
      const { add, remove } = await computeActivityRole(guild, rule);
      return c.json({ add: add.length, remove: remove.length });
    } catch (err) {
      logger.error('ActivityRoles', 'Aperçu en échec :', err);
      return c.json({ error: 'internal' }, 500);
    }
  });

  app.put(base, async (c) => {
    const { error, guild, rule } = await readRule(c);
    if (error) return error;
    const where = { guildId_roleId: { guildId: guild.id, roleId: rule.roleId } };
    const [existing, count] = await Promise.all([
      prisma.activityRole.findUnique({ where }),
      prisma.activityRole.count({ where: { guildId: guild.id } }),
    ]);
    if (!existing && count >= MAX_ACTIVITY_ROLES) return c.json({ error: 'too_many_rules' }, 400);
    return c.json({ rule: await prisma.activityRole.upsert({ where, create: { ...rule, guildId: guild.id }, update: rule }) });
  });

  app.delete(`${base}/:id`, async (c) => {
    await prisma.activityRole.deleteMany({ where: { id: c.req.param('id'), guildId: c.req.param('guildId') } });
    return c.json({ ok: true });
  });

  return app;
}
