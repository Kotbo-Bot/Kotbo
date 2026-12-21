/**
 * Lecture des sources de logs pour une transcription : modération (sanctions),
 * serveur (journal d'audit et messages supprimés), staff (actions du dashboard
 * et tickets) et custom (exécutions de workflows).
 *
 * Chaque lecture est bornée : au-delà de `PER_SOURCE_LIMIT` lignes, la source
 * est tronquée et la transcription l'annonce par un trou `truncated`.
 */
import type { LogEntry, LogEntryField, LogTranscriptQuery, LogTranscriptSource, TranscriptGap } from '@kotbo/shared';
import prisma from '../../utils/db.js';
import { WORKFLOW_EXECUTION_RETENTION_DAYS } from './workflow/workflowService.js';
import { computeRetentionGaps, type SourceRetention } from './transcriptEditor.js';

export const PER_SOURCE_LIMIT = 2000;
const FIELD_VALUE_MAX = 1000;

const clip = (text: string, max = FIELD_VALUE_MAX): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const join = (parts: Array<string | null | undefined>): string => parts.filter(Boolean).join(' · ');

export type ReadWindow = { from: Date; to: Date };

export type ReadResult = { entries: LogEntry[]; gaps: TranscriptGap[] };

type Filters = LogTranscriptQuery['filters'];

const wantsType = (filters: Filters, type: string): boolean =>
  !filters.eventTypes?.length || filters.eventTypes.some((t) => t.toLowerCase() === type.toLowerCase());

/** Source qui ne sait pas filtrer sur un critère : elle est écartée plutôt que d'ignorer le critère. */
const cannotFilter = (filters: Filters, supports: { channel?: boolean; member?: boolean }): boolean =>
  (!!filters.channelId && !supports.channel) || (!!filters.memberId && !supports.member);

function truncationGap(entries: LogEntry[], source: LogTranscriptSource, limitHit: boolean): TranscriptGap[] {
  if (!limitHit || entries.length === 0) return [];
  return [{ before: entries[entries.length - 1].at, reason: 'truncated', source }];
}

async function readModeration(guildId: string, win: ReadWindow, filters: Filters): Promise<ReadResult> {
  if (cannotFilter(filters, { member: true })) return { entries: [], gaps: [] };
  const rows = await prisma.sanction.findMany({
    where: {
      guildId,
      createdAt: { gte: win.from, lte: win.to },
      ...(filters.memberId ? { OR: [{ targetUserId: filters.memberId }, { moderatorUserId: filters.memberId }] } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: PER_SOURCE_LIMIT,
  });
  const entries = rows
    .map((row): LogEntry => {
      const target = row.targetTag ?? row.targetUserId;
      const actor = row.moderatorTag ?? row.moderatorUserId;
      return {
        id: `moderation:${row.id}`,
        at: row.createdAt.toISOString(),
        type: `sanction_${String(row.type).toLowerCase()}`,
        source: 'moderation',
        actor: { id: row.moderatorUserId, name: actor },
        target: { id: row.targetUserId, name: target },
        channelId: null,
        channelName: null,
        summary: join([String(row.type), target, actor]),
        content: row.reason || null,
        fields: [
          { name: 'status', value: String(row.status) },
          ...(row.durationSeconds ? [{ name: 'durationSeconds', value: String(row.durationSeconds) }] : []),
          ...(row.resolutionNote ? [{ name: 'resolutionNote', value: clip(row.resolutionNote) }] : []),
        ],
      };
    })
    .filter((entry) => wantsType(filters, entry.type));
  return { entries, gaps: truncationGap(entries, 'moderation', rows.length >= PER_SOURCE_LIMIT) };
}

type StoredChange = { field?: string; label?: string; kind?: string; before?: unknown; after?: unknown };

const display = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value) ?? '');

function changeFields(changes: unknown): LogEntryField[] {
  if (!Array.isArray(changes)) return [];
  return (changes as StoredChange[]).slice(0, 30).map((change) => ({
    name: String(change.label ?? change.field ?? change.kind ?? 'change').slice(0, 80),
    value: clip(`${display(change.before)} → ${display(change.after)}`),
  }));
}

async function readServer(guildId: string, win: ReadWindow, filters: Filters, includeDeleted: boolean): Promise<ReadResult> {
  const entries: LogEntry[] = [];
  const gaps: TranscriptGap[] = [];

  const events = await prisma.auditEvent.findMany({
    where: {
      guildId,
      createdAt: { gte: win.from, lte: win.to },
      ...(filters.channelId ? { channelId: filters.channelId } : {}),
      ...(filters.memberId ? { OR: [{ executorId: filters.memberId }, { targetId: filters.memberId }] } : {}),
      ...(filters.eventTypes?.length ? { eventType: { in: filters.eventTypes } } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: PER_SOURCE_LIMIT,
  });
  for (const row of events) {
    entries.push({
      id: `server:${row.id}`,
      at: row.createdAt.toISOString(),
      type: row.eventType,
      source: 'server',
      actor: row.executorName || row.executorId ? { id: row.executorId, name: row.executorName ?? row.executorId ?? '' } : null,
      target: { id: row.targetId, name: row.targetName ?? row.targetId },
      channelId: row.channelId,
      channelName: row.channelName,
      summary: join([row.eventType, row.targetName ?? row.targetId, row.channelName ? `#${row.channelName}` : null]),
      content: row.reason ?? null,
      fields: changeFields(row.changes),
    });
  }
  if (events.length >= PER_SOURCE_LIMIT) gaps.push(...truncationGap(entries, 'server', true));

  if (includeDeleted && wantsType(filters, 'message_delete')) {
    const deleted = await prisma.messageLog.findMany({
      where: {
        guildId,
        deletedAt: { gte: win.from, lte: win.to },
        ...(filters.channelId ? { channelId: filters.channelId } : {}),
        ...(filters.memberId ? { authorId: filters.memberId } : {}),
      },
      orderBy: { deletedAt: 'asc' },
      take: PER_SOURCE_LIMIT,
    });
    for (const row of deleted) {
      entries.push({
        id: `server:msg:${row.messageId}`,
        at: (row.deletedAt ?? row.createdAt).toISOString(),
        type: 'message_delete',
        source: 'server',
        actor: null,
        target: { id: row.authorId, name: row.authorName },
        channelId: row.channelId,
        channelName: row.channelName,
        summary: join(['message_delete', row.authorName, `#${row.channelName}`]),
        content: row.content || null,
        fields: [{ name: 'sentAt', value: row.createdAt.toISOString() }],
        deleted: true,
      });
    }
    if (deleted.length >= PER_SOURCE_LIMIT) gaps.push({ before: entries[entries.length - 1].at, reason: 'truncated', source: 'server' });
  }
  entries.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { entries, gaps };
}

/** « nom (id) » écrit par `pushAudit` : on en tire l'identifiant. */
const ACTOR_WITH_ID = /^(.*) \((\d{17,20})\)$/;

async function readStaff(guildId: string, win: ReadWindow, filters: Filters): Promise<ReadResult> {
  const entries: LogEntry[] = [];
  const gaps: TranscriptGap[] = [];

  {
    const rows = await prisma.dashboardAuditLog.findMany({
      where: {
        guildId,
        dateIso: { gte: win.from, lte: win.to },
        ...(filters.channelId ? { channelId: filters.channelId } : {}),
        ...(filters.memberId ? { user: { contains: filters.memberId } } : {}),
      },
      orderBy: { dateIso: 'asc' },
      take: PER_SOURCE_LIMIT,
    });
    for (const row of rows) {
      const match = ACTOR_WITH_ID.exec(row.user);
      entries.push({
        id: `staff:audit:${row.id}`,
        at: row.dateIso.toISOString(),
        type: 'dashboard_action',
        source: 'staff',
        actor: { id: match?.[2] ?? null, name: match?.[1] ?? row.user },
        target: null,
        channelId: row.channelId,
        channelName: null,
        summary: join([row.module, row.action]),
        content: row.details || null,
        fields: [
          { name: 'eventType', value: row.eventType },
          ...(row.context ? [{ name: 'context', value: clip(row.context) }] : []),
        ],
      });
    }
    if (rows.length >= PER_SOURCE_LIMIT) gaps.push(...truncationGap(entries, 'staff', true));
  }

  const tickets = await prisma.ticket.findMany({
    where: {
      guildId,
      OR: [{ createdAt: { gte: win.from, lte: win.to } }, { closedAt: { gte: win.from, lte: win.to } }],
      ...(filters.channelId ? { channelId: filters.channelId } : {}),
      ...(filters.memberId ? { AND: [{ OR: [{ userId: filters.memberId }, { claimedById: filters.memberId }, { closedById: filters.memberId }] }] } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: PER_SOURCE_LIMIT,
  });
  const inWindow = (date: Date | null): date is Date => !!date && date >= win.from && date <= win.to;
  for (const ticket of tickets) {
    const label = ticket.ticketTypeLabel ?? 'ticket';
    if (inWindow(ticket.createdAt)) {
      entries.push({
        id: `staff:ticket:${ticket.id}:open`,
        at: ticket.createdAt.toISOString(),
        type: 'ticket_open',
        source: 'staff',
        actor: { id: ticket.userId, name: ticket.username },
        target: null,
        channelId: ticket.channelId,
        channelName: null,
        summary: join(['ticket_open', label, ticket.username]),
        content: ticket.reason || null,
        fields: [{ name: 'priority', value: ticket.priority }],
      });
    }
    if (inWindow(ticket.closedAt)) {
      entries.push({
        id: `staff:ticket:${ticket.id}:close`,
        at: ticket.closedAt.toISOString(),
        type: 'ticket_close',
        source: 'staff',
        actor: ticket.closedById ? { id: ticket.closedById, name: ticket.closedByName ?? ticket.closedById } : null,
        target: { id: ticket.userId, name: ticket.username },
        channelId: ticket.channelId,
        channelName: null,
        summary: join(['ticket_close', label, ticket.username]),
        content: null,
        fields: [],
      });
    }
  }
  const typed = entries.filter((entry) => wantsType(filters, entry.type));
  typed.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return { entries: typed, gaps };
}

async function readCustom(guildId: string, win: ReadWindow, filters: Filters): Promise<ReadResult> {
  if (cannotFilter(filters, {})) return { entries: [], gaps: [] };
  const rows = await prisma.workflowExecution.findMany({
    where: { guildId, startedAt: { gte: win.from, lte: win.to } },
    orderBy: { startedAt: 'asc' },
    take: PER_SOURCE_LIMIT,
    select: { id: true, status: true, startedAt: true, completedAt: true, error: true, nodeVisits: true, workflow: { select: { name: true } } },
  });
  const entries = rows
    .map((row): LogEntry => ({
      id: `custom:${row.id}`,
      at: row.startedAt.toISOString(),
      type: 'workflow_execution',
      source: 'custom',
      actor: null,
      target: null,
      channelId: null,
      channelName: null,
      summary: join([row.workflow.name, row.status]),
      content: row.error ?? null,
      fields: [
        { name: 'status', value: row.status },
        { name: 'nodeVisits', value: String(row.nodeVisits) },
        ...(row.completedAt ? [{ name: 'durationMs', value: String(row.completedAt.getTime() - row.startedAt.getTime()) }] : []),
      ],
    }))
    .filter((entry) => wantsType(filters, entry.type));
  return { entries, gaps: truncationGap(entries, 'custom', rows.length >= PER_SOURCE_LIMIT) };
}

/** Rétention connue de chaque source demandée, pour annoncer ce qui a été purgé. */
async function sourceRetentions(guildId: string, sources: LogTranscriptSource[], includeDeleted: boolean): Promise<SourceRetention[]> {
  const out: SourceRetention[] = [];
  if (sources.includes('server')) {
    const [config, guild] = await Promise.all([
      prisma.auditLoggerConfig.findUnique({ where: { guildId }, select: { enabled: true, retentionDays: true } }),
      includeDeleted
        ? prisma.guild.findUnique({ where: { id: guildId }, select: { messageLoggingEnabled: true, messageLoggingRetentionDays: true } })
        : Promise.resolve(null),
    ]);
    out.push({ source: 'server', disabled: !config?.enabled, retentionDays: config?.enabled && config.retentionDays > 0 ? config.retentionDays : null });
    if (includeDeleted && guild) out.push({ source: 'server', disabled: !guild.messageLoggingEnabled, retentionDays: guild.messageLoggingRetentionDays ?? 90 });
  }
  if (sources.includes('custom')) out.push({ source: 'custom', retentionDays: WORKFLOW_EXECUTION_RETENTION_DAYS });
  return out;
}

/** Relit les sources demandées sur la fenêtre, triées par date. */
export async function readLogEntries(
  guildId: string,
  query: LogTranscriptQuery,
  window: ReadWindow,
  includeDeleted: boolean,
  now = new Date(),
): Promise<ReadResult> {
  const sources = [...new Set(query.sources)];
  const results = await Promise.all(sources.map((source) => {
    switch (source) {
      case 'moderation': return readModeration(guildId, window, query.filters);
      case 'server': return readServer(guildId, window, query.filters, includeDeleted);
      case 'staff': return readStaff(guildId, window, query.filters);
      case 'custom': return readCustom(guildId, window, query.filters);
      default: return Promise.resolve<ReadResult>({ entries: [], gaps: [] });
    }
  }));
  const retentions = await sourceRetentions(guildId, sources, includeDeleted);
  const gaps = [
    ...results.flatMap((result) => result.gaps),
    ...computeRetentionGaps(now, { from: window.from.toISOString(), to: window.to.toISOString() }, retentions),
  ];
  return {
    entries: results.flatMap((result) => result.entries).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    gaps,
  };
}
