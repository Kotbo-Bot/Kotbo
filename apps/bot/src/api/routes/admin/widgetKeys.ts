/**
 * Clés du widget personnel (`/api/admin/widget-keys`).
 * L'accès administrateur bot est vérifié en amont par `handleAdminRoutes`.
 */
import type { Context } from 'hono';
import type { AuthClaims } from '../../shared.js';
import { readBody, requestIp, send } from '../../hono/dashboard/kit.js';
import { recordAdminAudit } from '../../../services/system/adminAuditService.js';
import { createWidgetKey, listWidgetKeys, revokeWidgetKey } from '../../../services/system/adminWidgetService.js';

const MAX_NAME = 60;

export async function handleAdminWidgetKeyRoutes(
  c: Context,
  parts: string[],
  user: AuthClaims,
): Promise<Response | null> {
  if (parts[2] !== 'widget-keys') return null;
  const method = c.req.method;
  const audit = (action: string, summary: string, targetId?: string) =>
    recordAdminAudit({ actorId: user.userId, ip: requestIp(c), action, targetType: 'widget_key', targetId, summary });

  // GET /api/admin/widget-keys
  if (parts.length === 3 && method === 'GET') {
    return send(c, { keys: await listWidgetKeys() }, 200);
  }

  // POST /api/admin/widget-keys { name } : la clé en clair n'est renvoyée qu'ici.
  if (parts.length === 3 && method === 'POST') {
    const body = await readBody<{ name?: unknown }>(c);
    const name = typeof body?.name === 'string' ? body.name.trim().slice(0, MAX_NAME) : '';
    if (!name) return send(c, { error: 'Nom requis' }, 400);
    const key = await createWidgetKey(name, user.userId);
    await audit('widget_key.create', `Clé de widget « ${name} » créée`, key.id);
    return send(c, key, 201);
  }

  // DELETE /api/admin/widget-keys/:id
  if (parts.length === 4 && method === 'DELETE') {
    const key = await revokeWidgetKey(parts[3]);
    if (!key) return send(c, { error: 'Clé introuvable' }, 404);
    await audit('widget_key.revoke', `Clé de widget « ${key.name} » révoquée`, key.id);
    return send(c, { ok: true }, 200);
  }

  return null;
}
