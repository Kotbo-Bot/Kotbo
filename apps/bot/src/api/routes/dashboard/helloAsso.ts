import crypto from 'node:crypto';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { SecretBoxUnavailableError, openSecret, sealSecret } from '../../../utils/secretBox.js';
import { getApiUrl, getGuildName, pushAudit } from '../../shared.js';
import { auditUserOf, fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
import { HelloAssoApiError, fetchAccessToken, hasListeningWorkflow } from '../../../services/integrations/helloAssoService.js';

const LOG = 'HelloAssoAPI';
const SLUG = /^[a-z0-9-]{1,100}$/;
const MAX_AMOUNT_CENTS = 10_000_000;

/** Connexion HelloAsso du serveur. Les clés ne ressortent jamais : seul leur état est rendu. */
export function createHelloAssoRouter(client: Client) {
  const router = new Hono();
  const path = '/api/dashboard/guilds/:guildId/helloasso';
  const adminOnly = createMiddleware(async (c, next) => {
    if (!c.var.effectiveAccess.canManageSettings) {
      return send(c, { error: 'Réservé aux administrateurs du dashboard.' }, 403);
    }
    await next();
  });
  const gate = [...guildRoute(client), adminOnly] as const;

  const view = async (guildId: string) => {
    const connection = await prisma.helloAssoConnection.findUnique({ where: { guildId } });
    return {
      connection: connection && {
        organizationSlug: connection.organizationSlug,
        clientId: connection.clientId,
        formSlug: connection.formSlug,
        minAmount: connection.minAmountCents === null ? null : connection.minAmountCents / 100,
        acceptMemberships: connection.acceptMemberships,
        webhookUrl: `${getApiUrl().replace(/\/$/, '')}/api/helloasso/webhook/${connection.urlToken}`,
        lastNotificationAt: connection.lastNotificationAt,
      },
      workflowReady: await hasListeningWorkflow(guildId),
    };
  };

  const audit = (guildId: string, user: ReturnType<typeof auditUserOf>, action: string, details: string) =>
    pushAudit(guildId, {
      user,
      action,
      context: getGuildName(client, guildId),
      module: 'HelloAsso',
      eventType: 'Settings',
      details,
      channelId: null,
    }).catch((err) => logger.warn(LOG, 'Journal non écrit :', err));

  router.onError((err, c) => {
    if (err instanceof HelloAssoApiError) return send(c, { error: err.message, code: 'bad-keys' }, 400);
    if (err instanceof SecretBoxUnavailableError) {
      return send(c, { error: 'Le chiffrement des secrets n’est pas configuré sur cette instance.' }, 503);
    }
    logger.error(LOG, `Erreur sur ${c.req.method} ${c.req.path} :`, err);
    return fail(c, err, 'Erreur sur HelloAsso', LOG);
  });

  router.get(path, ...gate, async (c) => send(c, await view(c.req.param('guildId'))));

  router.put(path, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const body = await readBody<Record<string, unknown>>(c);
    const str = (key: string) => (typeof body?.[key] === 'string' ? (body[key] as string).trim() : '');
    const existing = await prisma.helloAssoConnection.findUnique({ where: { guildId } });

    const organizationSlug = str('organizationSlug').toLowerCase();
    const formSlug = str('formSlug').toLowerCase();
    const clientId = str('clientId');
    const clientSecret = str('clientSecret') || (existing ? openSecret(existing.clientSecret) ?? '' : '');
    const minAmountCents = typeof body?.minAmount === 'number' ? Math.round(body.minAmount * 100) : null;
    const acceptMemberships = body?.acceptMemberships === true;

    if (
      !SLUG.test(organizationSlug) || (formSlug && !SLUG.test(formSlug))
      || !clientId || clientId.length > 200 || !clientSecret || clientSecret.length > 200
      || (minAmountCents !== null && !(minAmountCents >= 0 && minAmountCents <= MAX_AMOUNT_CENTS))
      // Sans aucune règle, aucune commande ne passerait.
      || (minAmountCents === null && !acceptMemberships)
    ) {
      return send(c, { error: 'Champs invalides.', code: 'bad-fields' }, 400);
    }
    await fetchAccessToken({ clientId, clientSecret });

    const data = { organizationSlug, clientId, clientSecret: sealSecret(clientSecret), formSlug: formSlug || null, minAmountCents, acceptMemberships };
    await prisma.helloAssoConnection.upsert({
      where: { guildId },
      create: { guildId, urlToken: crypto.randomBytes(24).toString('hex'), ...data },
      update: data,
    });
    await audit(guildId, auditUserOf(c), 'Connexion HelloAsso', `Association « ${organizationSlug} », seuil ${minAmountCents === null ? 'aucun' : `${minAmountCents / 100} €`}, adhésions ${acceptMemberships ? 'acceptées' : 'ignorées'}.`);
    return send(c, await view(guildId));
  });

  router.delete(path, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const { count } = await prisma.helloAssoConnection.deleteMany({ where: { guildId } });
    if (count) await audit(guildId, auditUserOf(c), 'Déconnexion HelloAsso', 'Clés et URL de notification supprimées.');
    return send(c, await view(guildId));
  });

  return router;
}
