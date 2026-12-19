/** Tout ce qui est arrivé à un serveur, toutes sources confondues, du plus récent au plus ancien. */
import prisma from '../../utils/db.js';

export interface TimelineEntry {
  id: string;
  kind: 'admin' | 'staff' | 'error' | 'billing' | 'feedback';
  at: string;
  title: string;
  detail: string;
  failed: boolean;
}

// Chaque source est plafonnée : une rafale d'erreurs ne doit pas chasser le reste.
const PER_SOURCE = 25;

export function mergeTimeline(...sources: (Omit<TimelineEntry, 'at'> & { at: Date })[][]): TimelineEntry[] {
  return sources
    .flat()
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map((entry) => ({ ...entry, at: entry.at.toISOString() }));
}

export async function loadGuildTimeline(guildId: string): Promise<TimelineEntry[]> {
  const [admin, staff, errors, billing, feedback] = await Promise.all([
    prisma.adminAuditLog.findMany({ where: { targetId: guildId }, orderBy: { createdAt: 'desc' }, take: PER_SOURCE }),
    // Les entrées « Discord » sont les journaux du serveur, pas des changements faits sur Kotbo.
    prisma.dashboardAuditLog.findMany({ where: { guildId, eventType: { not: 'Discord' } }, orderBy: { dateIso: 'desc' }, take: PER_SOURCE }),
    prisma.botErrorLog.findMany({ where: { guildId }, orderBy: { createdAt: 'desc' }, take: PER_SOURCE }),
    prisma.billingEvent.findMany({ where: { guildId }, orderBy: { receivedAt: 'desc' }, take: PER_SOURCE, select: { id: true, type: true, error: true, receivedAt: true } }),
    prisma.feedback.findMany({ where: { guildId }, orderBy: { createdAt: 'desc' }, take: PER_SOURCE }),
  ]);

  return mergeTimeline(
    admin.map((row) => ({ id: `admin:${row.id}`, kind: 'admin' as const, at: row.createdAt, title: row.summary, detail: row.actorName ?? row.actorId, failed: row.outcome !== 'OK' })),
    staff.map((row) => ({ id: `staff:${row.id}`, kind: 'staff' as const, at: row.dateIso, title: `${row.action} · ${row.details}`.slice(0, 300), detail: `${row.user} · ${row.module}`, failed: false })),
    errors.map((row) => ({ id: `error:${row.id}`, kind: 'error' as const, at: row.createdAt, title: row.message.slice(0, 300), detail: row.source ?? 'source inconnue', failed: true })),
    billing.map((row) => ({ id: `billing:${row.id}`, kind: 'billing' as const, at: row.receivedAt, title: row.type, detail: row.error ? `échec : ${row.error.slice(0, 200)}` : 'Stripe', failed: Boolean(row.error) })),
    feedback.map((row) => ({ id: `feedback:${row.id}`, kind: 'feedback' as const, at: row.createdAt, title: row.message.slice(0, 300), detail: `${row.username} · ${row.status}`, failed: false })),
  );
}
