/**
 * Webhooks sortants des tickets par l'API REST. Une clé de tickets ne voit et
 * ne modifie que les webhooks abonnés à des événements de tickets seuls : les
 * autres (sanctions, membres…) restent au dashboard.
 */
import type { Hono } from 'hono';
import prisma from '../../utils/db.js';
import { sealSecret } from '../../utils/secretBox.js';
import { auditApi, fail, readBody, type TicketsApiEnv } from './ticketsRestApi.js';
import { OUTGOING_EVENTS, PING_EVENT } from '../../services/integrations/outgoingWebhookEvents.js';
import { assertWebhookUrlShape, generateWebhookSecret } from '../../services/integrations/outgoingWebhookSecurity.js';
import { invalidateWebhookCache, MAX_WEBHOOKS_PER_GUILD, redeliver, sendPing } from '../../services/integrations/outgoingWebhookService.js';

export const TICKET_EVENT_TYPES = OUTGOING_EVENTS.filter((e) => e.category === 'tickets').map((e) => e.type);

const SELECT = {
  id: true, name: true, url: true, events: true, enabled: true, disabledReason: true,
  consecutiveFailures: true, lastDeliveryAt: true, lastStatusCode: true, createdAt: true,
} as const;

/** Marque les webhooks posés par une clé, coupés avec elle (`deactivateMcpKey`). */
export const apiKeyCreator = (keyId: string) => `apikey:${keyId}`;

const isTicketOnly = (events: string[]) => events.length > 0 && events.every((e) => TICKET_EVENT_TYPES.includes(e));
const ticketEvents = (input: unknown): string[] | null =>
  (Array.isArray(input) && isTicketOnly(input as string[]) ? [...new Set(input as string[])] : null);
const webhookName = (input: unknown) => (typeof input === 'string' ? input.trim().slice(0, 60) : '');

export function registerTicketWebhookRoutes(router: Hono<TicketsApiEnv>): void {
  const base = '/api/v1/:guildId/ticket-webhooks';
  const EVENTS_HELP = `events : une liste parmi ${TICKET_EVENT_TYPES.join(', ')}.`;

  const findOwned = async (guildId: string, id: string) => {
    const hook = await prisma.outgoingWebhook.findFirst({ where: { id, guildId }, select: SELECT });
    return hook && isTicketOnly(hook.events) ? hook : null;
  };

  router.get(base, async (c) => {
    const hooks = await prisma.outgoingWebhook.findMany({ where: { guildId: c.var.guildId }, orderBy: { createdAt: 'asc' }, select: SELECT });
    return c.json({ data: hooks.filter((h) => isTicketOnly(h.events)), events: TICKET_EVENT_TYPES });
  });

  router.post(base, async (c) => {
    const input = await readBody(c);
    const { guildId, apiKey } = c.var;
    const name = webhookName(input.name);
    const events = ticketEvents(input.events);
    if (!name) return fail(c, 400, 'invalid_params', 'name requis.');
    if (!events) return fail(c, 400, 'invalid_params', EVENTS_HELP);
    const url = assertWebhookUrlShape(input.url);
    if (await prisma.outgoingWebhook.count({ where: { guildId } }) >= MAX_WEBHOOKS_PER_GUILD) {
      return fail(c, 409, 'conflict', `Limite atteinte : ${MAX_WEBHOOKS_PER_GUILD} webhooks par serveur.`);
    }
    const secret = generateWebhookSecret();
    const hook = await prisma.outgoingWebhook.create({
      data: { guildId, name, url, events, secret: sealSecret(secret), createdById: apiKeyCreator(apiKey.id) },
      select: SELECT,
    });
    await invalidateWebhookCache(guildId);
    await auditApi(c, 'Webhook créé par API', `${name} vers ${new URL(url).host}`);
    // Le secret de signature n'est rendu qu'ici.
    return c.json({ data: hook, secret }, 201);
  });

  router.patch(`${base}/:webhookId`, async (c) => {
    const { guildId, apiKey } = c.var;
    const existing = await findOwned(guildId, c.req.param('webhookId'));
    if (!existing) return fail(c, 404, 'not_found', 'Webhook introuvable.');
    const input = await readBody(c);
    const data: Record<string, unknown> = {};
    if (input.name !== undefined) {
      if (!webhookName(input.name)) return fail(c, 400, 'invalid_params', 'name vide.');
      data.name = webhookName(input.name);
    }
    if (input.events !== undefined) {
      const events = ticketEvents(input.events);
      if (!events) return fail(c, 400, 'invalid_params', EVENTS_HELP);
      data.events = events;
    }
    // Qui change la destination en répond : la révocation de la clé coupera le webhook.
    if (input.url !== undefined) Object.assign(data, { url: assertWebhookUrlShape(input.url), createdById: apiKeyCreator(apiKey.id) });
    if (typeof input.enabled === 'boolean') {
      Object.assign(data, { enabled: input.enabled }, input.enabled ? { consecutiveFailures: 0, disabledReason: null } : {});
    }
    const hook = await prisma.outgoingWebhook.update({ where: { id: existing.id }, data, select: SELECT });
    await invalidateWebhookCache(guildId);
    await auditApi(c, 'Webhook modifié par API', hook.name);
    return c.json({ data: hook });
  });

  router.delete(`${base}/:webhookId`, async (c) => {
    const { guildId } = c.var;
    const existing = await findOwned(guildId, c.req.param('webhookId'));
    if (!existing) return fail(c, 404, 'not_found', 'Webhook introuvable.');
    await prisma.outgoingWebhook.delete({ where: { id: existing.id } });
    await invalidateWebhookCache(guildId);
    await auditApi(c, 'Webhook supprimé par API', existing.name);
    return c.body(null, 204);
  });

  router.post(`${base}/:webhookId/test`, async (c) => {
    const existing = await findOwned(c.var.guildId, c.req.param('webhookId'));
    if (!existing) return fail(c, 404, 'not_found', 'Webhook introuvable.');
    return c.json({ data: await sendPing(existing.id, c.var.guildId) });
  });

  // Seuls les envois de tickets : l'historique peut dater d'un abonnement plus large.
  const visibleEvents = [...TICKET_EVENT_TYPES, PING_EVENT];

  router.get(`${base}/:webhookId/deliveries`, async (c) => {
    const existing = await findOwned(c.var.guildId, c.req.param('webhookId'));
    if (!existing) return fail(c, 404, 'not_found', 'Webhook introuvable.');
    const cursor = c.req.query('cursor');
    const rows = await prisma.outgoingWebhookDelivery.findMany({
      where: { webhookId: existing.id, event: { in: visibleEvents } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 51,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, event: true, status: true, attempts: true, responseStatus: true, createdAt: true, deliveredAt: true },
    });
    const page = rows.slice(0, 50);
    const hasMore = rows.length > 50;
    return c.json({ data: page, pagination: { limit: 50, hasMore, nextCursor: hasMore ? page[page.length - 1].id : null } });
  });

  router.post(`${base}/:webhookId/deliveries/:deliveryId/redeliver`, async (c) => {
    const { guildId } = c.var;
    const existing = await findOwned(guildId, c.req.param('webhookId'));
    const delivery = existing && await prisma.outgoingWebhookDelivery.findFirst({
      where: { id: c.req.param('deliveryId'), webhookId: existing.id, guildId, event: { in: visibleEvents } },
      select: { id: true },
    });
    if (!delivery) return fail(c, 404, 'not_found', 'Envoi introuvable.');
    return c.json({ data: await redeliver(delivery.id, guildId) }, 201);
  });
}
