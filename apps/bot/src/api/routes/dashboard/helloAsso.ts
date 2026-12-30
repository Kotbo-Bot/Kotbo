import crypto from 'node:crypto';
import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { SecretBoxUnavailableError, openSecret, sealSecret } from '../../../utils/secretBox.js';
import { getApiUrl, getGuildName, pushAudit } from '../../shared.js';
import { auditUserOf, fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
import { HelloAssoApiError, fetchAccessToken, hasListeningWorkflow, linkPayment, unlinkPayment } from '../../../services/integrations/helloAssoService.js';
import { MAX_RULES, parseFeatures, paymentKind } from '../../../services/integrations/helloAssoFeatures.js';
import { refreshGoals } from '../../../services/integrations/helloAssoActions.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import { isAutoGrantableRole } from '../../../utils/adminLockPermissions.js';

const LOG = 'HelloAssoAPI';
const SLUG = /^[a-z0-9-]{1,100}$/;
const MAX_AMOUNT_CENTS = 10_000_000;
// shortcut: les 500 derniers paiements, à paginer si une association en reçoit davantage.
const JOURNAL_SIZE = 500;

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
        features: parseFeatures(connection.features),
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

  router.put(`${path}/features`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const body = await readBody<Record<string, { rules?: unknown[]; tiers?: unknown[] }>>(c);
    const features = parseFeatures(body);
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return send(c, { error: 'Serveur introuvable.' }, 404);

    // Une règle écartée à la lecture serait perdue sans un mot : tout est refusé.
    const sent = Object.values(body ?? {}).reduce((sum, part) => sum + (part?.rules?.length ?? part?.tiers?.length ?? 0), 0);
    const read = [features.member.rules, features.donor.tiers, features.announce.rules, features.goals.rules, features.tickets.rules, features.reminders.rules];
    if (read.some((rules) => rules.length > MAX_RULES) || read.reduce((sum, rules) => sum + rules.length, 0) !== sent) {
      return send(c, { error: 'Champs invalides.', code: 'bad-fields' }, 400);
    }
    const roleIds = [...features.member.rules, ...features.donor.tiers, ...features.tickets.rules].map((rule) => rule.roleId);
    if (roleIds.some((roleId) => {
      const role = guild.roles.cache.get(roleId);
      return !role || role.managed || !role.editable || !isAutoGrantableRole(role);
    })) {
      return send(c, { error: 'Ce rôle ne peut pas être donné par Kotbo.', code: 'bad-role' }, 400);
    }
    const channelIds = [...features.announce.rules, ...features.goals.rules].map((rule) => rule.channelId);
    if (channelIds.some((channelId) => !guild.channels.cache.get(channelId)?.isSendable())) {
      return send(c, { error: 'Kotbo ne peut pas écrire dans ce salon.', code: 'bad-channel' }, 400);
    }

    const existing = await prisma.helloAssoConnection.findUnique({ where: { guildId } });
    if (!existing) return send(c, { error: 'HelloAsso n’est pas connecté.' }, 404);
    // Les messages de jauge déjà postés sont repris, pas reçus du navigateur.
    const posted = parseFeatures(existing.features).goals.rules;
    for (const rule of features.goals.rules) {
      rule.messageId = posted.find((old) => old.formSlug === rule.formSlug && old.channelId === rule.channelId)?.messageId ?? null;
    }
    await refreshGoals(guild, features);
    await prisma.helloAssoConnection.update({ where: { guildId }, data: { features: features as object } });
    await audit(guildId, auditUserOf(c), 'Fonctionnalités HelloAsso', `${roleIds.length} règle(s) de rôle, ${channelIds.length} message(s) en salon.`);
    return send(c, await view(guildId));
  });

  router.get(`${path}/payments`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const rows = await prisma.helloAssoPayment.findMany({ where: { guildId }, orderBy: { createdAt: 'desc' }, take: JOURNAL_SIZE });
    const identities = await getMemberIdentities(client, guildId, rows.flatMap((row) => row.userId ?? []));
    return send(c, {
      payments: rows.map((row) => {
        const identity = row.userId ? identities.get(row.userId) : undefined;
        return {
          id: row.id,
          orderId: row.orderId,
          amount: row.amountCents / 100,
          campaign: row.formName ?? row.formSlug,
          type: paymentKind(row),
          formSlug: row.formSlug,
          expiresAt: row.expiresAt,
          createdAt: row.createdAt,
          payerName: row.payerName,
          payerEmail: row.payerEmail,
          roleIds: row.grantedRoleIds,
          member: row.userId
            ? {
                userId: row.userId,
                name: identity?.displayName ?? row.userId,
                username: identity?.username ?? null,
                avatarUrl: identity?.avatarUrl ?? null,
              }
            : null,
        };
      }),
    });
  });

  router.put(`${path}/payments/:paymentId/member`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const body = await readBody<{ userId?: unknown }>(c);
    const userId = typeof body?.userId === 'string' && /^\d{17,20}$/.test(body.userId) ? body.userId : '';
    const guild = client.guilds.cache.get(guildId);
    if (!userId || !guild) return send(c, { error: 'Champs invalides.', code: 'bad-fields' }, 400);
    const outcome = await linkPayment(guild, c.req.param('paymentId'), userId);
    if (outcome !== 'attached') return send(c, { error: 'Liaison impossible.', code: outcome }, outcome === 'already-claimed' ? 409 : 404);
    await audit(guildId, auditUserOf(c), 'Paiement HelloAsso relié', `Membre ${userId}.`);
    return send(c, { ok: true });
  });

  router.delete(`${path}/payments/:paymentId/member`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const guild = client.guilds.cache.get(guildId);
    if (!guild || !(await unlinkPayment(guild, c.req.param('paymentId')))) return send(c, { error: 'Paiement introuvable.' }, 404);
    await audit(guildId, auditUserOf(c), 'Paiement HelloAsso détaché', 'Membre dissocié, rôles repris.');
    return send(c, { ok: true });
  });

  router.delete(path, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const { count } = await prisma.helloAssoConnection.deleteMany({ where: { guildId } });
    await prisma.helloAssoPayment.updateMany({ where: { guildId }, data: { payerName: null, payerEmail: null } });
    if (count) await audit(guildId, auditUserOf(c), 'Déconnexion HelloAsso', 'Clés et URL de notification supprimées.');
    return send(c, await view(guildId));
  });

  return router;
}
