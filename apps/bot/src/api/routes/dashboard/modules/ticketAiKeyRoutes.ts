/**
 * Clé API d'IA du serveur : les demandes d'IA des tickets sont alors facturées
 * chez lui et non chez Kotbo. Réservé aux administrateurs du dashboard. La clé
 * est vérifiée auprès du fournisseur avant d'être enregistrée, chiffrée ; elle
 * ne ressort jamais, seul le fait qu'elle existe.
 */
import Anthropic from '@anthropic-ai/sdk';
import type { Client } from 'discord.js';
import type { Context, Hono } from 'hono';
import prisma from '../../../../utils/db.js';
import { errorMessage } from '../../../../utils/errors.js';
import { logger } from '../../../../utils/logger.js';
import { SecretBoxUnavailableError, sealSecret } from '../../../../utils/secretBox.js';
import { getGuildPlan } from '../../../../services/system/planService.js';
import { getGuildName, pushAudit } from '../../../shared.js';
import { checkRateLimit } from '../../../shared/rateLimit.js';
import { auditUserOf, readBody, send } from '../../../hono/dashboard/kit.js';
import type { ticketsGate } from './tickets.js';

const limiter = new Map<string, number[]>();

/** Forme d'une clé de l'API Messages. Une clé d'administration d'organisation ne peut pas écrire de message : refusée d'emblée. */
export function isAnthropicKeyShape(key: string): boolean {
  return /^sk-ant-[\w-]{20,300}$/.test(key) && !key.startsWith('sk-ant-admin');
}

export function registerAiKeyRoutes(router: Hono, base: string, gate: ReturnType<typeof ticketsGate>, client: Client) {
  const path = `${base}/tickets/ai-key`;
  const adminOnly = (c: Context) =>
    c.var.effectiveAccess.level === 'admin' ? null : send(c, { error: 'Réservé aux administrateurs du dashboard.' }, 403);

  const view = async (guildId: string) => {
    const row = await prisma.guild.findUnique({ where: { id: guildId }, select: { ticketAiApiKeyEnc: true } });
    return { hasKey: !!row?.ticketAiApiKeyEnc, planOk: (await getGuildPlan(guildId)) !== 'FREE' };
  };

  const audit = (c: Context, action: string) =>
    pushAudit(c.req.param('guildId')!, {
      user: auditUserOf(c),
      action,
      context: getGuildName(client, c.req.param('guildId')!),
      module: 'Tickets',
      eventType: 'Settings',
      details: '',
      channelId: null,
    }).catch((err) => logger.warn('TicketsAPI', `Journal non écrit : ${errorMessage(err)}`));

  router.get(path, ...gate, async (c) => adminOnly(c) ?? send(c, await view(c.req.param('guildId')!)));

  router.put(path, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    if ((await getGuildPlan(guildId)) === 'FREE') return send(c, { error: "L'assistance IA fait partie de l'offre complète." }, 402);
    if (!checkRateLimit(limiter, guildId, 10, 60_000)) return send(c, { error: 'Trop d’essais : réessaie dans une minute.' }, 429);

    const key = String(((await readBody<{ apiKey?: unknown }>(c)) ?? {}).apiKey ?? '').trim();
    if (!isAnthropicKeyShape(key)) return send(c, { error: 'Cette clé n’a pas la forme d’une clé API Anthropic (sk-ant-…).' }, 400);

    try {
      // Une lecture de la liste des modèles ne coûte rien et prouve que la clé est valable.
      await new Anthropic({ apiKey: key, maxRetries: 0, timeout: 10_000 }).models.list({ limit: 1 });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        return send(c, { error: 'Le fournisseur refuse cette clé.' }, 400);
      }
      logger.warn('TicketsAPI', `Vérification de la clé d'IA impossible : ${errorMessage(err)}`);
      return send(c, { error: 'Impossible de vérifier la clé pour le moment. Réessaie plus tard.' }, 502);
    }

    try {
      await prisma.guild.update({ where: { id: guildId }, data: { ticketAiApiKeyEnc: sealSecret(key) } });
    } catch (err) {
      if (err instanceof SecretBoxUnavailableError) return send(c, { error: 'Le chiffrement des secrets n’est pas configuré sur cette instance.' }, 503);
      throw err;
    }
    await audit(c, 'Clé API d’IA des tickets enregistrée');
    return send(c, await view(guildId));
  });

  router.delete(path, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    // Sans clé du serveur, la réponse automatique n'a plus le droit de tourner : elle s'éteint avec elle.
    await prisma.guild.update({ where: { id: guildId }, data: { ticketAiApiKeyEnc: null, ticketAiAutoReplyEnabled: false } });
    await audit(c, 'Clé API d’IA des tickets supprimée');
    return send(c, await view(guildId));
  });
}
