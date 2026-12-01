/**
 * Renvoi de l'historique à AegisAI pour son entraînement
 * (`/api/admin/aegis/training*`). Réservé aux serveurs qui ont accepté le
 * partage. L'accès administrateur est vérifié en amont par `handleAdminRoutes`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client } from 'discord.js';
import type { Context } from 'hono';
import { fail, readBody, requestIp, send } from '../../hono/dashboard/kit.js';
import { type AuthClaims } from '../../shared.js';
import prisma from '../../../utils/db.js';
import { getAegisClient } from '../../../services/moderation/aegis/aegisClient.js';
import { getAegisQueueStats } from '../../../services/moderation/aegis/aegisQueue.js';
import {
  isStale,
  readTrainingSync,
  startAegisTrainingSync,
  type StartOutcome,
  type TrainingSyncState,
  type TrainingSyncStatus,
} from '../../../services/moderation/aegis/aegisTrainingSync.js';
import { collectGuildLabels } from '../../../services/analytics/adminInsightsService.js';
import { recordAdminAudit } from '../../../services/system/adminAuditService.js';

// Chemin absolu pour `broadcastEval` : le code s'exécute dans le shard, qui ne partage pas nos imports.
const servicePathOf = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../services/moderation/aegis/aegisTrainingSync.js');

const reply = (c: Context, status: number, data: unknown) => send(c, data, status);
const SNOWFLAKE = /^\d{17,20}$/;

export type TrainingGuildRow = {
  guildId: string;
  name: string | null;
  consentAt: string | null;
  /** `INTERRUPTED` : en cours d'après la base, mais plus rien n'écrit. */
  status: TrainingSyncStatus | 'INTERRUPTED' | 'NEVER';
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  channelsDone: number;
  channelsTotal: number;
  channelsSkipped: number;
  currentChannel: string | null;
  scanned: number;
  queued: number;
};

function rowOf(config: { guildId: string; trainingConsentAt: Date | null; trainingSync: unknown }, name: string | null): TrainingGuildRow {
  const state: TrainingSyncState | null = readTrainingSync(config.trainingSync);
  return {
    guildId: config.guildId,
    name,
    consentAt: config.trainingConsentAt?.toISOString() ?? null,
    status: !state ? 'NEVER' : isStale(state) ? 'INTERRUPTED' : state.status,
    startedAt: state?.startedAt ?? null,
    completedAt: state?.completedAt ?? null,
    error: state?.error ?? null,
    channelsDone: state?.channelsDone ?? 0,
    channelsTotal: state?.channelsTotal ?? 0,
    channelsSkipped: state?.channelsSkipped ?? 0,
    currentChannel: state?.current?.name ?? null,
    scanned: state?.scanned ?? 0,
    queued: state?.queued ?? 0,
  };
}

async function overview(client: Client) {
  const configs = await prisma.aegisConfig.findMany({
    where: { trainingConsent: true },
    select: { guildId: true, trainingConsentAt: true, trainingSync: true },
  });
  const labels = await collectGuildLabels(client, configs.map((config) => config.guildId));
  const guilds = configs
    .map((config) => rowOf(config, labels.get(config.guildId)?.name ?? null))
    .sort((a, b) => (a.name ?? a.guildId).localeCompare(b.name ?? b.guildId));
  return {
    configured: getAegisClient().configured,
    queue: await getAegisQueueStats(),
    guilds,
  };
}

/** Lance le renvoi sur chaque shard : chacun traite les serveurs qu'il porte. */
async function startEverywhere(client: Client, guildId: string | undefined): Promise<StartOutcome> {
  if (!client.shard) return startAegisTrainingSync(client, guildId);

  const results = await client.shard.broadcastEval<
    StartOutcome | { error: string },
    { guildId: string | undefined; servicePath: string }
  >(async (shardClient, context) => {
    try {
      const { startAegisTrainingSync: start } = await import(context.servicePath);
      return await start(shardClient, context.guildId);
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, { context: { guildId, servicePath: servicePathOf } });

  const failed = results.find((result): result is { error: string } => 'error' in result);
  if (failed) throw new Error(failed.error);
  const outcomes = results as StartOutcome[];
  return {
    started: outcomes.flatMap((outcome) => outcome.started),
    alreadyRunning: outcomes.flatMap((outcome) => outcome.alreadyRunning),
  };
}

export async function handleAdminAegisTrainingRoutes(
  c: Context,
  parts: string[],
  client: Client,
  user: AuthClaims,
): Promise<Response | null> {
  if (parts[3] !== 'training') return null;
  const method = c.req.method;

  try {
    // GET /api/admin/aegis/training : serveurs qui ont accepté l'entraînement, et où en est leur renvoi.
    if (parts.length === 4 && method === 'GET') {
      return reply(c, 200, await overview(client));
    }

    // POST /api/admin/aegis/training/sync { guildId? } : sans guildId, tous les serveurs consentants.
    if (parts.length === 5 && parts[4] === 'sync' && method === 'POST') {
      const body = await readBody<{ guildId?: unknown }>(c);
      const guildId = typeof body?.guildId === 'string' ? body.guildId : undefined;
      if (body?.guildId !== undefined && (guildId === undefined || !SNOWFLAKE.test(guildId))) {
        return reply(c, 400, { error: 'Identifiant de serveur invalide.' });
      }
      if (guildId) {
        const consent = await prisma.aegisConfig.findUnique({ where: { guildId }, select: { trainingConsent: true } });
        if (consent?.trainingConsent !== true) {
          return reply(c, 409, { error: 'Ce serveur n’a pas accepté l’entraînement d’AegisAI.' });
        }
      }

      const outcome = await startEverywhere(client, guildId);
      await recordAdminAudit({
        actorId: user.userId,
        actorName: user.username,
        action: 'aegis.training_sync',
        targetType: guildId ? 'guild' : 'global',
        targetId: guildId ?? 'all',
        summary: guildId
          ? `Renvoi de l'historique à AegisAI demandé (${outcome.started.length ? 'lancé' : 'déjà en cours'})`
          : `Renvoi de l'historique à AegisAI demandé pour ${outcome.started.length} serveur(s)`,
        metadata: { started: outcome.started, alreadyRunning: outcome.alreadyRunning },
        ip: requestIp(c),
      });
      return reply(c, 202, { ok: true, ...outcome });
    }
  } catch (error) {
    return fail(c, error, 'Impossible de gérer le renvoi pour l’entraînement. Réessaie.', 'AdminAegisTrainingAPI');
  }

  return null;
}
