import { Hono } from 'hono';
import type { Client } from 'discord.js';
import { logger } from '../../../../utils/logger.js';
import { fail, guildRoute, readBody, send } from '../../../hono/dashboard/kit.js';
import prisma from '../../../../utils/db.js';
import { closePoll, createPoll, deletePoll, listPolls, votePoll } from '../../../../services/staff/datePollService.js';

export function createDatePollsRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/date-polls';
  const gate = guildRoute(client);

  // Le garde-fou laisse passer tout rôle du dashboard : ici, il faut être membre du staff.
  const staffOnly = async (guildId: string, userId: string) =>
    Boolean(await prisma.staffMember.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { id: true } }));

  router.get(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      if (!(await staffOnly(guildId, c.var.dashboardUser.userId))) return send(c, { error: 'Réservé au staff.' }, 403);
      return send(c, { polls: await listPolls(guildId) });
    } catch (err) {
      logger.error('DatePollsAPI', err);
      return fail(c, err, 'Erreur lors de la récupération des sondages', 'DatePollsAPI');
    }
  });

  router.post(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const userId = c.var.dashboardUser.userId;
    try {
      if (!(await staffOnly(guildId, userId))) return send(c, { error: 'Réservé au staff.' }, 403);
      return send(c, { poll: await createPoll(guildId, userId, (await readBody(c)) as never) }, 201);
    } catch (err) {
      logger.error('DatePollsAPI', err);
      return fail(c, err, 'Erreur lors de la création du sondage', 'DatePollsAPI');
    }
  });

  router.post(`${base}/:pollId/vote`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const userId = c.var.dashboardUser.userId;
    try {
      if (!(await staffOnly(guildId, userId))) return send(c, { error: 'Réservé au staff.' }, 403);
      await votePoll(guildId, c.req.param('pollId'), userId, ((await readBody(c)) ?? {}) as never);
      return send(c, { ok: true });
    } catch (err) {
      logger.error('DatePollsAPI', err);
      return fail(c, err, 'Erreur lors du vote', 'DatePollsAPI');
    }
  });

  router.post(`${base}/:pollId/close`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const userId = c.var.dashboardUser.userId;
    try {
      if (!(await staffOnly(guildId, userId))) return send(c, { error: 'Réservé au staff.' }, 403);
      const body = (await readBody<{ slot?: string }>(c)) ?? {};
      return send(c, await closePoll(client, guildId, c.req.param('pollId'), userId, body.slot, c.var.effectiveAccess.canManageSettings));
    } catch (err) {
      logger.error('DatePollsAPI', err);
      return fail(c, err, 'Erreur lors de la clôture du sondage', 'DatePollsAPI');
    }
  });

  router.delete(`${base}/:pollId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const userId = c.var.dashboardUser.userId;
    try {
      if (!(await staffOnly(guildId, userId))) return send(c, { error: 'Réservé au staff.' }, 403);
      await deletePoll(guildId, c.req.param('pollId'), userId, c.var.effectiveAccess.canManageSettings);
      return send(c, { ok: true });
    } catch (err) {
      logger.error('DatePollsAPI', err);
      return fail(c, err, 'Erreur lors de la suppression du sondage', 'DatePollsAPI');
    }
  });

  return router;
}
