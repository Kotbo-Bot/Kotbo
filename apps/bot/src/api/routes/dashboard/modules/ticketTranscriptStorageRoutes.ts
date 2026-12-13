/**
 * Stockage S3 des transcriptions de tickets : réglage, test de connexion.
 *
 * Réservé aux administrateurs du dashboard, lecture comprise : l'adresse, le
 * bucket et l'identifiant de clé disent où partent les archives du serveur. La
 * clé secrète ne ressort jamais, seulement le fait qu'elle existe.
 */
import type { Context, Hono } from 'hono';
import type { ticketsGate } from './tickets.js';
import prisma from '../../../../utils/db.js';
import { errorMessage } from '../../../../utils/errors.js';
import { logger } from '../../../../utils/logger.js';
import { SecretBoxUnavailableError } from '../../../../utils/secretBox.js';
import { parseStorageInput, testStorage } from '../../../../services/features/ticketTranscriptStorageService.js';
import { getGuildPlan } from '../../../../services/system/planService.js';
import { getGuildName, pushAudit } from '../../../shared.js';
import { checkRateLimit } from '../../../shared/rateLimit.js';
import { auditUserOf, readBody, send } from '../../../hono/dashboard/kit.js';
import type { Client } from 'discord.js';

const testLimiter = new Map<string, number[]>();

export function registerTranscriptStorageRoutes(
  router: Hono,
  base: string,
  gate: ReturnType<typeof ticketsGate>,
  client: Client,
) {
  const adminOnly = (c: Context) =>
    c.var.effectiveAccess.level === 'admin' ? null : send(c, { error: 'Réservé aux administrateurs du dashboard.' }, 403);
  const path = `${base}/tickets/transcript-storage`;

  const view = async (guildId: string) => {
    const row = await prisma.ticketTranscriptStorage.findUnique({ where: { guildId } });
    return {
      planOk: (await getGuildPlan(guildId)) !== 'FREE',
      configured: !!row,
      enabled: row?.enabled ?? false,
      endpoint: row?.endpoint ?? '',
      region: row?.region ?? 'auto',
      bucket: row?.bucket ?? '',
      prefix: row?.prefix ?? '',
      accessKeyId: row?.accessKeyId ?? '',
      hasSecret: !!row,
      archivedCount: row?.archivedCount ?? 0,
      lastOkAt: row?.lastOkAt ?? null,
      lastError: row?.lastError ?? null,
      lastErrorAt: row?.lastErrorAt ?? null,
    };
  };

  const audit = (c: Context, action: string, details: string) =>
    pushAudit(c.req.param('guildId')!, {
      user: auditUserOf(c),
      action,
      context: getGuildName(client, c.req.param('guildId')!),
      module: 'Tickets',
      eventType: 'Settings',
      details,
      channelId: null,
    }).catch((err) => logger.warn('TicketsAPI', `Journal non écrit : ${errorMessage(err)}`));

  router.get(path, ...gate, async (c) => adminOnly(c) ?? send(c, await view(c.req.param('guildId')!)));

  router.put(path, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    if ((await getGuildPlan(guildId)) === 'FREE') {
      return send(c, { error: "L'archivage fait partie de l'offre complète." }, 402);
    }
    try {
      const existing = await prisma.ticketTranscriptStorage.findUnique({ where: { guildId } });
      const parsed = parseStorageInput((await readBody<Record<string, unknown>>(c)) ?? {}, existing);
      if ('error' in parsed) return send(c, { error: parsed.error }, 400);
      await prisma.ticketTranscriptStorage.upsert({
        where: { guildId },
        create: { guildId, ...parsed.data },
        update: parsed.data,
      });
      await audit(c, 'Stockage des transcriptions modifié', `Bucket ${parsed.data.bucket} sur ${new URL(parsed.data.endpoint).host}, ${parsed.data.enabled ? 'actif' : 'inactif'}.`);
      return send(c, await view(guildId));
    } catch (err) {
      if (err instanceof SecretBoxUnavailableError) return send(c, { error: 'Le chiffrement des secrets n’est pas configuré sur cette instance.' }, 503);
      logger.error('TicketsAPI', `Stockage des transcriptions : ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de l’enregistrement.' }, 500);
    }
  });

  router.delete(path, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const { count } = await prisma.ticketTranscriptStorage.deleteMany({ where: { guildId: c.req.param('guildId')! } });
    if (count > 0) await audit(c, 'Stockage des transcriptions supprimé', '');
    return send(c, { success: true });
  });

  router.post(`${path}/test`, ...gate, async (c) => {
    const denied = adminOnly(c);
    if (denied) return denied;
    const guildId = c.req.param('guildId')!;
    if (!checkRateLimit(testLimiter, guildId, 10, 60_000)) return send(c, { error: 'Trop d’essais : réessaie dans une minute.' }, 429);
    const row = await prisma.ticketTranscriptStorage.findUnique({ where: { guildId } });
    if (!row) return send(c, { error: 'Enregistre d’abord la configuration.' }, 400);
    const result = await testStorage(row);
    await prisma.ticketTranscriptStorage.update({
      where: { guildId },
      data: result.ok ? { lastOkAt: new Date(), lastError: null, lastErrorAt: null } : { lastError: result.error, lastErrorAt: new Date() },
    });
    return send(c, result);
  });

}
