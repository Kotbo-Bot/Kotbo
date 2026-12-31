import prisma from './db.js';
import { logger } from './logger.js';
import { writeSkippingGoneGuilds } from './writeSkippingGoneGuilds.js';
import { broadcastDashboardStateChange } from '../api/shared/sharding.js';

export interface AuditLogInput {
  guildId: string;
  channelId?: string | null;
  user: string;
  action: string;
  context: string;
  module: string;
  eventType: string;
  details: string;
  dateIso?: Date;
}

type QueuedAuditLog = AuditLogInput & { dateIso: Date };

const MAX_QUEUED = 5_000;

let auditLogQueue: QueuedAuditLog[] = [];
let flushTimeout: NodeJS.Timeout | null = null;

export function queueAuditLog(log: AuditLogInput): void {
  // Datée ici : une ligne retentée plus tard garde l'heure de l'événement.
  auditLogQueue.push({ ...log, dateIso: log.dateIso ?? new Date() });
  if (auditLogQueue.length >= 50 && !retrying) {
    void flushAuditLogs();
  } else {
    scheduleFlush();
  }
}

/** Dernière écriture ratée : on attend le minuteur au lieu de retenter à chaque ligne. */
let retrying = false;

function scheduleFlush(): void {
  flushTimeout ??= setTimeout(() => {
    void flushAuditLogs();
  }, 5000);
}

export async function flushAuditLogs(): Promise<void> {
  if (flushTimeout) {
    clearTimeout(flushTimeout);
    flushTimeout = null;
  }

  const logsToInsert = [...auditLogQueue];
  auditLogQueue = [];

  if (logsToInsert.length === 0) return;

  try {
    const { failed, error } = await writeSkippingGoneGuilds(logsToInsert, (rows) => prisma.dashboardAuditLog.createMany({
      data: rows.map(log => ({
        guildId: log.guildId,
        channelId: log.channelId ?? null,
        user: log.user,
        action: log.action,
        context: log.context,
        module: log.module,
        eventType: log.eventType,
        details: log.details,
        dateIso: log.dateIso,
      })),
    }));
    retrying = failed.length > 0;
    if (retrying) {
      auditLogQueue = [...failed, ...auditLogQueue].slice(-MAX_QUEUED);
      scheduleFlush();
      logger.error('AuditLogger', `Écriture de ${failed.length} log(s) d'audit impossible, nouvel essai dans 5 s`, error);
    }

    const affectedGuilds = new Set(logsToInsert.map(log => log.guildId).filter(Boolean));
    for (const guildId of affectedGuilds) {
      broadcastDashboardStateChange(guildId, 'audit_logs_updated');
    }
  } catch (error) {
    logger.error('AuditLogger', "Erreur lors du flush des logs d'audit en BDD", error);
  }
}

process.on('beforeExit', () => {
  void flushAuditLogs();
});
