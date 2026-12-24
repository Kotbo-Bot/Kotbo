import { Hono } from 'hono';
import type { Client } from 'discord.js';
import { logger } from '../../../../utils/logger.js';
import { fail, guildRoute, readBody, send } from '../../../hono/dashboard/kit.js';
import prisma from '../../../../utils/db.js';

const MAX_CELL = 7 * 24;

export function createStaffAvailabilityRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/staff-availability';
  const gate = guildRoute(client);

  // Le garde-fou laisse passer tout rôle du dashboard : ici, il faut être membre du staff.
  const staffOnly = async (guildId: string, userId: string) =>
    Boolean(await prisma.staffMember.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { id: true } }));

  router.get(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      if (!(await staffOnly(guildId, c.var.dashboardUser.userId))) return send(c, { error: 'Réservé au staff.' }, 403);
      return send(c, { availabilities: await prisma.staffAvailability.findMany({ where: { guildId }, select: { userId: true, cells: true } }) });
    } catch (err) {
      logger.error('StaffAvailabilityAPI', err);
      return fail(c, err, 'Erreur lors de la récupération des disponibilités', 'StaffAvailabilityAPI');
    }
  });

  // Chacun ne modifie que ses propres disponibilités.
  router.put(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const userId = c.var.dashboardUser.userId;
    try {
      if (!(await staffOnly(guildId, userId))) return send(c, { error: 'Réservé au staff.' }, 403);
      const body = ((await readBody<{ cells?: unknown }>(c)) ?? {}) as { cells?: unknown };
      if (!Array.isArray(body.cells)) return send(c, { error: 'Disponibilités invalides.' }, 400);
      const cells = [...new Set(body.cells.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < MAX_CELL))].sort((a, b) => a - b);
      await prisma.staffAvailability.upsert({
        where: { guildId_userId: { guildId, userId } },
        create: { guildId, userId, cells },
        update: { cells },
      });
      return send(c, { ok: true });
    } catch (err) {
      logger.error('StaffAvailabilityAPI', err);
      return fail(c, err, 'Erreur lors de l’enregistrement des disponibilités', 'StaffAvailabilityAPI');
    }
  });

  return router;
}
