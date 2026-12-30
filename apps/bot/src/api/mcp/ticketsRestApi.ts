/**
 * API REST des tickets, avec les clés `mcp_…` du dashboard : `READ_TICKETS`
 * pour lire, `WRITE_TICKETS` pour agir. Référence : `docs/api-tickets.md`.
 * Montée avant `restApi.ts`, dont `/api/v1/:guildId/:outil` la masquerait.
 */
import { Hono, type Context } from 'hono';
import { PermissionFlagsBits, type Client } from 'discord.js';
import { TicketStatus, type Prisma, type Ticket } from '@prisma/client';
import prisma from '../../utils/db.js';
import { authenticateApiKey, type ApiKey } from './restApi.js';
import { CONFIG_RESOURCES, registerTicketConfigRoutes } from './ticketsConfigRestApi.js';
import { openApiDocument } from './ticketsOpenApi.js';
import { registerTicketWebhookRoutes } from './ticketsWebhooksRestApi.js';
import { WebhookUrlError } from '../../services/integrations/outgoingWebhookSecurity.js';
import { SecretBoxUnavailableError } from '../../utils/secretBox.js';
import { closedModuleMessage } from './toolModules.js';
import { isModuleEnabled } from '../../services/core/moduleGate.js';
import { canManageTicket, closeTicket, publishTicketUpdated } from '../../services/features/ticketService.js';
import { claimTicket, openTicketForUser, reopenTicket, type TicketActor } from '../../services/features/ticketActionsService.js';
import { pauseTicket, requestTicketClose, resumeTicket, setStaffNote } from '../../services/features/ticketCloseRequestService.js';
import { normalizePriority, normalizeTags } from '../../services/features/ticketHelpdesk.js';
import { logger } from '../../utils/logger.js';
import { GENERIC_ERROR_MESSAGE, publicErrorMessage } from '../../utils/publicError.js';
import { UserFacingError } from '../../utils/userFacingError.js';

export type TicketsApiEnv = { Variables: { apiKey: ApiKey; guildId: string; ticket: Ticket } };
type Env = TicketsApiEnv;

export const SNOWFLAKE = /^\d{17,20}$/;

/** Liste blanche : `webAccessToken` et l'e-mail ne sortent pas, ni l'identité d'un ticket anonyme. */
export function serializeTicket(t: Ticket) {
  return {
    id: t.id,
    status: t.status,
    priority: t.priority,
    tags: t.tags,
    typeId: t.ticketTypeId,
    typeLabel: t.ticketTypeLabel,
    subject: t.reason,
    description: t.description,
    source: t.source,
    channelId: t.channelId,
    threadId: t.threadId,
    anonymous: t.isAnonymous,
    userId: t.isAnonymous ? null : t.userId,
    username: t.isAnonymous ? null : t.username,
    claimedById: t.claimedById,
    closedById: t.closedById,
    createdAt: t.createdAt,
    closedAt: t.closedAt,
    firstResponseAt: t.firstResponseAt,
    paused: t.paused,
    pausedUntil: t.pausedUntil,
    closeRequestedAt: t.closeRequestedAt,
    staffNote: t.staffNote,
    transcriptId: t.transcriptId,
  };
}

export function ticketListWhere(guildId: string, q: Record<string, string | undefined>): Prisma.TicketWhereInput {
  const date = (value: string | undefined) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value) : undefined);
  const after = date(q.createdAfter);
  const before = date(q.createdBefore);
  const priority = normalizePriority(q.priority);
  return {
    guildId,
    ...(q.status && Object.hasOwn(TicketStatus, q.status) ? { status: q.status as TicketStatus } : {}),
    ...(priority ? { priority } : {}),
    // Filtrer par auteur ne doit pas révéler qui a ouvert un ticket anonyme.
    ...(q.userId ? { userId: q.userId, isAnonymous: false } : {}),
    ...(q.claimedById ? { claimedById: q.claimedById } : {}),
    ...(q.typeId ? { ticketTypeId: q.typeId } : {}),
    ...(after || before ? { createdAt: { ...(after ? { gte: after } : {}), ...(before ? { lte: before } : {}) } } : {}),
  };
}

export const fail = (c: Context, status: number, error: string, description: string) =>
  c.json({ error, error_description: description }, status as 400);

export const readBody = async (c: Context): Promise<Record<string, unknown>> => {
  const parsed: unknown = await c.req.json().catch(() => null);
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
};

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

export const auditApi = (c: Context<TicketsApiEnv>, action: string, context: string) =>
  prisma.dashboardAuditLog
    .create({
      data: { guildId: c.var.guildId, user: `API[${c.var.apiKey.name}]`, action, context, module: 'Tickets', eventType: 'Action', details: '', dateIso: new Date() },
    })
    .catch(() => undefined);

export function createTicketsRestRouter(client: Client) {
  const router = new Hono<Env>();
  const base = '/api/v1/:guildId/tickets';

  // Déclarée avant les gardes : la description de l'API se lit sans clé.
  router.get('/api/v1/openapi.json', (c) => c.json(openApiDocument()));

  for (const resource of ['tickets', ...CONFIG_RESOURCES, 'ticket-webhooks']) {
    router.use(`/api/v1/:guildId/${resource}/*`, async (c, next) => {
      const auth = await authenticateApiKey(c, client, c.req.param('guildId') ?? '');
      if (auth instanceof Response) return auth;
      const { key, guildId } = auth;

      const method = c.req.method;
      // Les webhooks disent où partent les données : les lire demande déjà l'écriture.
      const read = method === 'GET' && resource !== 'ticket-webhooks';
      const permission = read ? 'READ_TICKETS' : 'WRITE_TICKETS';
      if (!key.permissions.includes(permission)) {
        return fail(c, 403, 'insufficient_scope', `Cette clé n'a pas la permission ${permission}.`);
      }
      // Mêmes gardes que les outils MCP : module éteint, puis droits par module de la clé.
      if (!(await isModuleEnabled(guildId, 'tickets'))) return fail(c, 403, 'module_disabled', closedModuleMessage('tickets'));
      const right = read ? 'canView' : method === 'DELETE' ? 'canDelete' : resource === 'tickets' ? 'canModerate' : 'canConfigure';
      const rules = await prisma.mcpKeyFeatureAccess.findMany({ where: { keyId: key.id } });
      if (rules.length > 0 && !rules.find((r) => r.featureKey === 'tickets')?.[right]) {
        return fail(c, 403, 'insufficient_scope', "Les règles de cette clé n'ouvrent pas cette action sur les tickets.");
      }
      c.set('apiKey', key);
      c.set('guildId', guildId);
      await next();
    });
  }

  router.onError((err, c) => {
    if (err instanceof WebhookUrlError) return fail(c, 400, 'invalid_params', err.message);
    if (err instanceof SecretBoxUnavailableError) return fail(c, 503, 'unavailable', 'Le chiffrement des secrets n’est pas configuré sur cette instance.');
    if (err instanceof UserFacingError) return fail(c, 409, 'conflict', err.message);
    logger.error('TicketsRestApi', `${c.req.method} ${c.req.path} :`, err);
    return fail(c, 500, 'internal_error', publicErrorMessage(err, GENERIC_ERROR_MESSAGE, 'TicketsRestApi'));
  });

  /**
   * Au nom de qui agit la clé : `staffId` du corps, sinon le propriétaire de la
   * clé. `staffId` doit désigner un membre autorisé à gérer ce ticket.
   */
  async function resolveActor(c: Context<Env>, ticket: Ticket, staffId: unknown): Promise<{ actor: TicketActor; isAdmin: boolean } | null> {
    const id = typeof staffId === 'string' && SNOWFLAKE.test(staffId) ? staffId : staffId === undefined ? c.var.apiKey.ownerId : null;
    if (!id) return null;
    const guild = client.guilds.cache.get(c.var.guildId);
    const member = await guild?.members.fetch(id).catch(() => null);
    if (!member) return null;
    const isAdmin = member.permissions.has(PermissionFlagsBits.Administrator);
    if (id !== c.var.apiKey.ownerId) {
      const config = await prisma.guild.findUnique({ where: { id: c.var.guildId } });
      if (!config || !canManageTicket(member, config, ticket)) return null;
    }
    return { actor: { id, username: member.user.username }, isAdmin };
  }

  const reload = async (c: Context<Env>) => {
    const ticket = await prisma.ticket.findUnique({ where: { id: c.var.ticket.id } });
    return c.json({ data: ticket && serializeTicket(ticket) });
  };

  router.get(base, async (c) => {
    const query = c.req.query();
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const rows = await prisma.ticket.findMany({
      where: ticketListWhere(c.var.guildId, query),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });
    const page = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    return c.json({ data: page.map(serializeTicket), pagination: { limit, hasMore, nextCursor: hasMore ? page[page.length - 1].id : null } });
  });

  router.post(base, async (c) => {
    const input = await readBody(c);
    const userId = text(input.userId, 20);
    const subject = text(input.subject, 100);
    const description = text(input.description, 2000);
    if (!SNOWFLAKE.test(userId) || !subject || !description) {
      return fail(c, 400, 'invalid_params', 'Champs requis : userId, subject, description.');
    }
    const guild = client.guilds.cache.get(c.var.guildId);
    const member = await guild?.members.fetch(userId).catch(() => null);
    if (!guild || !member) return fail(c, 404, 'not_found', 'Membre introuvable sur ce serveur.');

    const result = await openTicketForUser(client, guild, { id: userId, username: member.user.username }, { typeId: text(input.typeId, 100) || null, subject, description });
    if (!result.ok) return fail(c, result.error === 'failed' ? 400 : 409, result.error, result.detail ?? 'Ouverture refusée.');
    await auditApi(c, 'Ticket ouvert par API', result.ticketId);
    const ticket = await prisma.ticket.findUnique({ where: { id: result.ticketId } });
    return c.json({ data: ticket && serializeTicket(ticket) }, 201);
  });

  // Tout ce qui suit porte sur un ticket du serveur de la clé.
  router.use(`${base}/:ticketId/*`, async (c, next) => {
    const ticket = await prisma.ticket.findFirst({ where: { id: c.req.param('ticketId'), guildId: c.var.guildId } });
    if (!ticket) return fail(c, 404, 'not_found', 'Ticket introuvable.');
    c.set('ticket', ticket);
    await next();
  });

  router.get(`${base}/:ticketId`, async (c) => c.json({ data: serializeTicket(c.var.ticket) }));

  router.patch(`${base}/:ticketId`, async (c) => {
    const input = await readBody(c);
    const { ticket, apiKey } = c.var;
    const priority = input.priority === undefined ? undefined : normalizePriority(input.priority);
    if (priority === null) return fail(c, 400, 'invalid_params', 'priority : LOW, NORMAL, HIGH ou URGENT.');
    const data = { ...(priority ? { priority } : {}), ...(input.tags === undefined ? {} : { tags: normalizeTags(input.tags) }) };
    if (Object.keys(data).length > 0) {
      await prisma.ticket.update({ where: { id: ticket.id }, data });
      await publishTicketUpdated(ticket.id, apiKey.ownerId ?? client.user?.id ?? 'api');
    }
    if (typeof input.staffNote === 'string') await setStaffNote(ticket.id, input.staffNote, apiKey.ownerId ?? client.user?.id ?? 'api');
    await auditApi(c, 'Ticket modifié par API', ticket.id);
    return reload(c);
  });

  router.get(`${base}/:ticketId/messages`, async (c) => {
    const { ticket } = c.var;
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit')) || 50));
    const before = c.req.query('before');
    const channelId = ticket.channelId ?? ticket.threadId;
    if (!channelId) {
      // Comme pour un salon : les plus récents, ou ceux qui précèdent `before`, rendus dans l'ordre.
      const rows = await prisma.ticketWebMessage.findMany({
        where: { ticketId: ticket.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      });
      return c.json({ data: rows.reverse().map((r) => ({ id: r.id, authorId: r.authorId, authorName: r.authorName, isStaff: r.isStaff, content: r.content, createdAt: r.createdAt })) });
    }
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel?.isTextBased()) return fail(c, 404, 'not_found', 'Salon du ticket introuvable.');
    const messages = await channel.messages.fetch({ limit, ...(before && SNOWFLAKE.test(before) ? { before } : {}) });
    return c.json({
      data: [...messages.values()].reverse().map((msg) => {
        const hidden = ticket.isAnonymous && msg.author.id === ticket.userId;
        return {
          id: msg.id,
          authorId: hidden ? null : msg.author.id,
          authorName: hidden ? null : msg.author.username,
          bot: msg.author.bot,
          content: msg.content,
          attachments: msg.attachments.map((a) => a.url),
          createdAt: msg.createdAt,
        };
      }),
    });
  });

  router.post(`${base}/:ticketId/messages`, async (c) => {
    const { ticket, apiKey } = c.var;
    const content = text((await readBody(c)).content, 2000);
    if (!content) return fail(c, 400, 'invalid_params', 'content requis (2000 caractères maximum).');
    if (ticket.status !== 'OPEN' && ticket.status !== 'CLAIMED') return fail(c, 409, 'conflict', "Ce ticket n'est pas ouvert.");

    const channelId = ticket.channelId ?? ticket.threadId;
    let messageId: string;
    if (!channelId) {
      const saved = await prisma.ticketWebMessage.create({
        data: { ticketId: ticket.id, authorId: apiKey.ownerId ?? 'api', authorName: apiKey.name, isStaff: true, source: 'DASHBOARD', content },
      });
      messageId = saved.id;
    } else {
      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!channel?.isSendable()) return fail(c, 404, 'not_found', 'Salon du ticket introuvable.');
      // En mode MP, le relais ignore les messages du bot : on écrit aussi au membre.
      if (ticket.mode === 'DM') {
        const dm = await client.users.fetch(ticket.userId).then((u) => u.send({ content, allowedMentions: { parse: [] } })).catch(() => null);
        if (!dm) return fail(c, 409, 'conflict', "Les messages privés de l'auteur sont fermés.");
      }
      // Aucune mention : un texte venu de l'extérieur ne pingue personne.
      messageId = (await channel.send({ content, allowedMentions: { parse: [] } })).id;
    }
    const now = new Date();
    await prisma.ticket.update({
      where: { id: ticket.id },
      data: { lastStaffMessageAt: now, ...(ticket.firstResponseAt ? {} : { firstResponseAt: now, firstResponderId: apiKey.ownerId }) },
    });
    await auditApi(c, 'Réponse de ticket par API', ticket.id);
    return c.json({ data: { id: messageId } }, 201);
  });

  router.get(`${base}/:ticketId/transcript`, async (c) => {
    const { ticket, guildId } = c.var;
    const transcript = ticket.transcriptId
      ? await prisma.transcript.findFirst({ where: { id: ticket.transcriptId, guildId } })
      : null;
    if (!transcript) return fail(c, 404, 'not_found', "Ce ticket n'a pas encore de transcription.");
    return c.json({ data: transcript });
  });

  router.post(`${base}/:ticketId/:action{claim|close|reopen|pause|resume|close-request}`, async (c) => {
    const { ticket } = c.var;
    const action = c.req.param('action') as 'claim' | 'close' | 'reopen' | 'pause' | 'resume' | 'close-request';
    const input = await readBody(c);
    const resolved = await resolveActor(c, ticket, input.staffId);
    // La prise en charge désigne un membre du staff ; les autres actions peuvent venir du bot.
    if (!resolved && (action === 'claim' || input.staffId !== undefined)) {
      return fail(c, 400, 'invalid_staff', "staffId doit désigner un membre du staff autorisé sur ce ticket.");
    }
    const actor = resolved?.actor ?? { id: client.user?.id ?? 'api', username: `API[${c.var.apiKey.name}]` };

    if (action === 'claim') {
      await claimTicket(client, ticket, actor, resolved!.isAdmin);
    } else if (action === 'close') {
      if (ticket.status === 'CLOSED') return fail(c, 409, 'conflict', 'Ce ticket est déjà fermé.');
      await closeTicket(client, ticket.id, actor.id, actor.username);
    } else if (action === 'reopen') {
      await reopenTicket(client, ticket, actor);
    } else if (action === 'pause') {
      await pauseTicket(ticket.id, text(input.duration, 20) || 'indefinite', actor.id);
    } else if (action === 'resume') {
      await resumeTicket(ticket.id);
    } else {
      await requestTicketClose(client, ticket, actor, { reason: text(input.reason, 400) || null, autoHours: Number(input.autoCloseHours) || null });
    }
    await auditApi(c, `Ticket ${action} par API`, ticket.id);
    return reload(c);
  });

  registerTicketConfigRoutes(router, client);
  registerTicketWebhookRoutes(router);
  return router;
}
