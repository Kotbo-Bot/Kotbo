/**
 * Atelier de transcriptions : création depuis les logs, copie éditable,
 * resynchronisation, lecture et partage. Valable pour les trois sortes de
 * transcription (`messages`, `ticket`, `logs`), dans la même table.
 *
 * Les originaux sont immuables. Une copie garde sa racine (`sourceId`) et son
 * état d'édition (`notes.edits`, `notes.window`) : chaque modification re-dérive
 * `data` depuis la racine, ce qui permet aussi de démasquer.
 */
import type { APIMessage } from 'discord-api-types/v10';
import type { Prisma, Transcript } from '@prisma/client';
import {
  LOG_TRANSCRIPT_SOURCES,
  LOG_TRANSCRIPT_VERSION,
  type LogTranscriptDataV1,
  type LogTranscriptQuery,
  type LogTranscriptSource,
  type ShareExpiration,
  type TranscriptEdits,
  type TranscriptGap,
  type TranscriptKind,
  type TranscriptListItem,
  type TranscriptMeta,
  type TranscriptNotes,
  type TranscriptWindow,
} from '@kotbo/shared';
import prisma from '../../utils/db.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { readLogEntries } from './logTranscriptSources.js';
import {
  EMPTY_EDITS,
  applyConversationEdits,
  applyLogEdits,
  computeRetentionGaps,
  logTimed,
  messageTimed,
  normalizeEdits,
  selectWindow,
} from './transcriptEditor.js';
import { serializeDeletedLog, TRANSCRIPT_DATA_VERSION, type DiscordConversation, type TranscriptDataV1 } from './transcriptData.js';
import { STORED_TRANSCRIPT_SELECT, transcriptConversation, transcriptDataOf } from './transcriptReader.js';
import { newShareToken, shareExpiresAt, shareStatus, transcriptEtag } from './transcriptShare.js';

/** Erreur HTTP prévue : le message est rédigé pour l'utilisateur. */
export class StudioError extends UserFacingError {
  constructor(readonly status: 400 | 403 | 404 | 409, message: string) {
    super(message);
  }
}

const MAX_SPAN_MS = 366 * 86_400_000;
const MAX_ENTRIES = 10_000;
const MESSAGE_LOG_LIMIT = 2000;
/** Marge relue autour de la capture quand une ancre demande plus de contexte qu'elle n'en contient. */
const ANCHOR_EXTENSION_MS = 30 * 86_400_000;

export type CopyInput = TranscriptWindow & {
  title?: string;
  includeDeleted?: boolean;
  removeEntryIds?: string[];
  masks?: TranscriptEdits['masks'];
  pseudonymize?: string[];
};

export type CreateLogsInput = {
  title?: string;
  sources: LogTranscriptSource[];
  from: string;
  to: string;
  filters?: LogTranscriptQuery['filters'];
  includeDeleted: boolean;
};

export type PatchInput = {
  title?: string;
  notes?: string | { globalNote?: string; entryNotes?: Record<string, string> };
  removedEntryIds?: string[];
  masks?: TranscriptEdits['masks'];
  pseudonymize?: string[];
};

const notesOf = (row: Pick<Transcript, 'notes'>): TranscriptNotes => (row.notes && typeof row.notes === 'object' ? (row.notes as TranscriptNotes) : {});

export const kindOf = (row: Pick<Transcript, 'kind' | 'format'>): TranscriptKind =>
  row.kind === 'logs' || row.format === 'logs' ? 'logs' : row.kind === 'ticket' ? 'ticket' : 'messages';

export function toListItem(row: Omit<Transcript, 'html' | 'data'>, now = new Date()): TranscriptListItem {
  return {
    id: row.id,
    kind: kindOf(row),
    title: row.title,
    sourceId: row.sourceId,
    channelName: row.channelName,
    messageCount: row.messageCount,
    startTime: row.startTime?.toISOString() ?? null,
    endTime: row.endTime?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    shared: shareStatus(row, now) === 'active',
  };
}

export function toMeta(row: Omit<Transcript, 'html' | 'data'>, dashboardBase = '', now = new Date()): TranscriptMeta {
  const notes = notesOf(row);
  const sharing = shareStatus(row, now) === 'none' ? null : row.shareToken;
  return {
    ...toListItem(row, now),
    notes: notes.globalNote ?? '',
    revision: row.revision,
    isCopy: !!row.sourceId,
    copyOfId: row.sourceId,
    removedEntryIds: notes.edits?.removedEntryIds ?? [],
    masks: notes.edits?.masks ?? [],
    pseudonymize: notes.edits?.pseudonymize ?? [],
    gaps: notes.gaps ?? [],
    includeDeleted: notes.includeDeleted ?? false,
    window: notes.window ?? null,
    share: sharing ? { token: sharing, url: `${dashboardBase}/t/${sharing}`, expiresAt: row.shareExpiresAt?.toISOString() ?? null, requireLogin: row.shareRequireLogin } : null,
  };
}

async function loadRow(guildId: string, id: string): Promise<Transcript> {
  const row = await prisma.transcript.findFirst({ where: { id, guildId } });
  if (!row) throw new StudioError(404, 'Transcription introuvable');
  return row;
}

/** Racine de la chaîne de copies ; une copie orpheline devient sa propre base. */
async function rootOf(row: Transcript): Promise<Transcript> {
  if (!row.sourceId) return row;
  return (await prisma.transcript.findFirst({ where: { id: row.sourceId, guildId: row.guildId } })) ?? row;
}

// ── Lecture ──────────────────────────────────────────────────────────────────

/** Données d'une transcription de messages/ticket, historiques HTML comprises, au format JSON v1. */
function messageDataOf(row: Transcript): TranscriptDataV1 {
  const stored = transcriptDataOf(row);
  if (stored) return stored;
  const conversation = transcriptConversation(row, (row.endTime ?? row.createdAt).toISOString());
  return {
    version: TRANSCRIPT_DATA_VERSION,
    guildId: row.guildId,
    channel: { id: row.channelId, name: row.channelName, topic: null },
    generatedAt: row.createdAt.toISOString(),
    ...conversation,
  };
}

const logDataOf = (row: Transcript): LogTranscriptDataV1 => row.data as unknown as LogTranscriptDataV1;

/**
 * Lecture staff : une copie remet à l'écran ses entrées retirées, marquées
 * `removed`, pour pouvoir les rétablir. Elles viennent de la racine telle que
 * capturée ; jamais servies au public ni à l'export.
 */
async function withRemoved(row: Transcript, data: TranscriptDataV1 | LogTranscriptDataV1): Promise<TranscriptDataV1 | LogTranscriptDataV1> {
  const removed = new Set(notesOf(row).edits?.removedEntryIds ?? []);
  if (!row.sourceId || removed.size === 0) return data;
  const root = await rootOf(row);
  if (root.id === row.id) return data;
  if ('entries' in data) {
    const back = logDataOf(root).entries.filter((entry) => removed.has(entry.id)).map((entry) => ({ ...entry, removed: true }));
    return { ...data, entries: [...data.entries, ...back].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)) };
  }
  const back = messageDataOf(root).messages.filter((message) => removed.has(message.id)).map((message) => ({ ...message, removed: true }) as APIMessage);
  return { ...data, messages: [...data.messages, ...back].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)) };
}

export async function getTranscript(guildId: string, id: string, dashboardBase = ''): Promise<{ meta: TranscriptMeta; data: TranscriptDataV1 | LogTranscriptDataV1; row: Transcript }> {
  const row = await loadRow(guildId, id);
  const data = kindOf(row) === 'logs' ? logDataOf(row) : messageDataOf(row);
  return { meta: toMeta(row, dashboardBase), data: await withRemoved(row, data), row };
}

export type ListFilter = { kind?: TranscriptKind; q?: string; from?: Date; to?: Date; limit: number; offset: number };

export async function listTranscripts(guildId: string, allowedKinds: TranscriptKind[], filter: ListFilter): Promise<{ items: TranscriptListItem[]; total: number }> {
  const kinds = filter.kind ? allowedKinds.filter((kind) => kind === filter.kind) : allowedKinds;
  if (kinds.length === 0) return { items: [], total: 0 };
  const where: Prisma.TranscriptWhereInput = {
    guildId,
    // Les lignes historiques ont `kind` = « messages » par défaut : un ticket y est reconnu par son lien.
    OR: kinds.map((kind) => kindClause(kind)),
    ...(filter.q ? { AND: [{ OR: [{ title: { contains: filter.q, mode: 'insensitive' } }, { channelName: { contains: filter.q, mode: 'insensitive' } }] }] } : {}),
    ...(filter.from || filter.to ? { createdAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.transcript.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: filter.offset,
      take: filter.limit,
      select: {
        id: true, guildId: true, channelId: true, channelName: true, format: true, messageCount: true, startMessageId: true, endMessageId: true,
        startTime: true, endTime: true, createdAt: true, kind: true, sourceId: true, title: true, notes: true, createdById: true, updatedAt: true,
        revision: true, shareToken: true, shareExpiresAt: true, shareRequireLogin: true,
      },
    }),
    prisma.transcript.count({ where }),
  ]);
  return { items: rows.map((row) => toListItem(row)), total };
}

function kindClause(kind: TranscriptKind): Prisma.TranscriptWhereInput {
  if (kind === 'logs') return { kind: 'logs' };
  return { kind };
}

// ── Dérivation ───────────────────────────────────────────────────────────────

type Window = { from?: string; to?: string; anchorEntryId?: string; contextBefore?: number; contextAfter?: number };

function cleanWindow(input: Window): TranscriptWindow {
  const out: TranscriptWindow = {};
  for (const key of ['from', 'to', 'anchorEntryId'] as const) if (typeof input[key] === 'string' && input[key]) out[key] = input[key];
  for (const key of ['contextBefore', 'contextAfter'] as const) {
    const value = input[key];
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = Math.min(Math.max(Math.trunc(value), 0), 1000);
  }
  for (const key of ['from', 'to'] as const) if (out[key] && Number.isNaN(Date.parse(out[key]!))) throw new StudioError(400, 'Date invalide');
  return out;
}

const dedupGaps = (gaps: TranscriptGap[]): TranscriptGap[] => [...new Map(gaps.map((gap) => [`${gap.source}|${gap.reason}|${gap.before}`, gap])).values()];

type Derived<D> = { data: D; count: number; start: Date | null; end: Date | null; gaps: TranscriptGap[] };

type DeriveParams = { window: TranscriptWindow; includeDeleted: boolean; edits: TranscriptEdits; entryNotes: Record<string, string>; forceLive: boolean };

/**
 * Fenêtre à relire chez les sources. Sans ancre : la fenêtre demandée, dès
 * qu'elle déborde la capture (ou à la resynchronisation). Avec une ancre : la
 * capture élargie de 30 jours, seulement quand on force ou qu'il manque du contexte.
 */
function liveRange(window: TranscriptWindow, captured: { from: number; to: number }, forceLive: boolean): { from: Date; to: Date } | null {
  const from = window.from ? Date.parse(window.from) : captured.from;
  const to = window.to ? Date.parse(window.to) : captured.to;
  if (window.anchorEntryId) {
    return forceLive ? { from: new Date(captured.from - ANCHOR_EXTENSION_MS), to: new Date(captured.to + ANCHOR_EXTENSION_MS) } : null;
  }
  return from < captured.from || to > captured.to || forceLive ? { from: new Date(from), to: new Date(to) } : null;
}

async function deriveLogs(root: Transcript, p: DeriveParams): Promise<Derived<LogTranscriptDataV1>> {
  const rootData = logDataOf(root);
  const rootNotes = notesOf(root);
  const query = rootNotes.query;
  if (!query) throw new StudioError(409, 'Cette transcription ne peut pas être relue depuis ses sources');
  const captured = { from: Date.parse(rootData.window.from), to: Date.parse(rootData.window.to) };
  // Un interrupteur « messages supprimés » plus large que la capture oblige aussi à relire.
  const needsDeleted = p.includeDeleted && !rootData.includeDeleted;
  const range = liveRange(p.window, captured, p.forceLive || needsDeleted);

  let entries = rootData.entries;
  let gaps = rootNotes.gaps ?? [];
  const merge = async (from: Date, to: Date) => {
    const live = await readLogEntries(root.guildId, query, { from, to }, p.includeDeleted);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    for (const entry of live.entries) byId.set(entry.id, entry);
    entries = [...byId.values()];
    gaps = dedupGaps([...gaps, ...live.gaps]);
  };
  if (range) await merge(range.from, range.to);

  let picked = selectWindow(entries, logTimed, p.window, p.includeDeleted);
  const wanted = (p.window.contextBefore ?? 0) + (p.window.contextAfter ?? 0) + 1;
  if (p.window.anchorEntryId && !range && picked.length < wanted) {
    // Pas assez de contexte dans la capture : on relit autour d'elle.
    await merge(new Date(captured.from - ANCHOR_EXTENSION_MS), new Date(captured.to + ANCHOR_EXTENSION_MS));
    picked = selectWindow(entries, logTimed, p.window, p.includeDeleted);
  }
  if (picked.length > MAX_ENTRIES) {
    gaps = dedupGaps([...gaps, { before: picked[MAX_ENTRIES - 1].at, reason: 'truncated' }]);
    picked = picked.slice(0, MAX_ENTRIES);
  }
  const edited = applyLogEdits(picked, p.edits, p.entryNotes);
  const from = p.window.from ?? (p.window.anchorEntryId && picked[0] ? picked[0].at : rootData.window.from);
  const to = p.window.to ?? (p.window.anchorEntryId && picked.length ? picked[picked.length - 1].at : rootData.window.to);
  const data: LogTranscriptDataV1 = {
    version: LOG_TRANSCRIPT_VERSION,
    kind: 'logs',
    guildId: root.guildId,
    generatedAt: new Date().toISOString(),
    window: { from, to },
    includeDeleted: p.includeDeleted,
    entries: edited.entries,
    pseudonyms: edited.pseudonyms,
  };
  const times = edited.entries.map((entry) => Date.parse(entry.at));
  return {
    data,
    count: edited.entries.length,
    start: times.length ? new Date(Math.min(...times)) : null,
    end: times.length ? new Date(Math.max(...times)) : null,
    gaps,
  };
}

async function deriveMessages(root: Transcript, p: DeriveParams): Promise<Derived<TranscriptDataV1>> {
  const base = messageDataOf(root);
  const baseDeleted = new Set(base.deletedMessageIds ?? []);
  const times = base.messages.map((message) => Date.parse(message.timestamp));
  const captured = {
    from: root.startTime?.getTime() ?? (times.length ? Math.min(...times) : root.createdAt.getTime()),
    to: root.endTime?.getTime() ?? (times.length ? Math.max(...times) : root.createdAt.getTime()),
  };
  const range = liveRange(p.window, captured, p.forceLive || p.includeDeleted);

  let messages: APIMessage[] = base.messages;
  const deletedIds = new Set(baseDeleted);
  let gaps: TranscriptGap[] = [];
  if (range && root.format !== 'html') {
    const beyond = range.from.getTime() < captured.from || range.to.getTime() > captured.to || p.forceLive;
    const rows = await prisma.messageLog.findMany({
      where: {
        guildId: root.guildId,
        channelId: root.channelId,
        createdAt: { gte: range.from, lte: range.to },
        // Dans la capture, seuls les messages supprimés manquent ; au-delà, tout manque.
        ...(beyond ? {} : { deletedAt: { not: null } }),
      },
      orderBy: { createdAt: 'asc' },
      take: MESSAGE_LOG_LIMIT,
    });
    const known = new Set(messages.map((message) => message.id));
    const extra = rows.filter((row) => !known.has(row.messageId) && (p.includeDeleted || !row.deletedAt));
    messages = [...messages, ...extra.map((row) => serializeDeletedLog(row))];
    const authors = { ...base.authors };
    for (const row of extra) {
      authors[row.authorId] ??= { displayName: row.authorName, avatarUrl: row.authorAvatar ?? '', bot: row.isBot, verified: false };
      if (row.deletedAt) deletedIds.add(row.messageId);
    }
    base.authors = authors;
    if (rows.length >= MESSAGE_LOG_LIMIT) gaps.push({ before: rows[rows.length - 1].createdAt.toISOString(), reason: 'truncated', source: 'server' });
    const guild = await prisma.guild.findUnique({ where: { id: root.guildId }, select: { messageLoggingEnabled: true, messageLoggingRetentionDays: true } });
    if (guild && beyond) {
      gaps = [...gaps, ...computeRetentionGaps(new Date(), { from: range.from.toISOString(), to: range.to.toISOString() }, [
        { source: 'server', disabled: !guild.messageLoggingEnabled, retentionDays: guild.messageLoggingRetentionDays ?? 90 },
      ])];
    }
  }

  const picked = selectWindow(messages, messageTimed(deletedIds), p.window, p.includeDeleted);
  const conversation: DiscordConversation = { messages: picked, entities: base.entities, authors: base.authors };
  const edited = applyConversationEdits(conversation, p.edits);
  const keptDeleted = edited.messages.map((message) => message.id).filter((id) => deletedIds.has(id));
  const data: TranscriptDataV1 = {
    version: TRANSCRIPT_DATA_VERSION,
    guildId: root.guildId,
    channel: base.channel,
    generatedAt: new Date().toISOString(),
    messages: edited.messages,
    entities: edited.entities,
    authors: edited.authors,
    ...(keptDeleted.length ? { deletedMessageIds: keptDeleted } : {}),
  };
  const stamps = edited.messages.map((message) => Date.parse(message.timestamp));
  return {
    data,
    count: edited.messages.length,
    start: stamps.length ? new Date(Math.min(...stamps)) : null,
    end: stamps.length ? new Date(Math.max(...stamps)) : null,
    gaps: dedupGaps(gaps),
  };
}

// ── Création et copie ────────────────────────────────────────────────────────

export function parseLogsInput(input: CreateLogsInput): { from: Date; to: Date; sources: LogTranscriptSource[] } {
  const from = new Date(input.from);
  const to = new Date(input.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new StudioError(400, 'Date invalide');
  if (from >= to) throw new StudioError(400, 'Le début de la fenêtre doit précéder sa fin');
  if (to.getTime() - from.getTime() > MAX_SPAN_MS) throw new StudioError(400, 'La fenêtre ne peut pas dépasser un an');
  const sources = [...new Set(input.sources)].filter((s): s is LogTranscriptSource => (LOG_TRANSCRIPT_SOURCES as readonly string[]).includes(s));
  if (sources.length === 0) throw new StudioError(400, 'Choisissez au moins une source');
  return { from, to, sources };
}

export async function createLogTranscript(guildId: string, userId: string, input: CreateLogsInput, defaultTitle: string): Promise<string> {
  const { from, to, sources } = parseLogsInput(input);
  const query: LogTranscriptQuery = { sources, filters: input.filters ?? {} };
  const result = await readLogEntries(guildId, query, { from, to }, input.includeDeleted);
  const entries = result.entries.slice(0, MAX_ENTRIES);
  const gaps = result.entries.length > MAX_ENTRIES ? dedupGaps([...result.gaps, { before: entries[MAX_ENTRIES - 1].at, reason: 'truncated' }]) : result.gaps;
  const title = input.title?.trim().slice(0, 120) || defaultTitle;
  const data: LogTranscriptDataV1 = {
    version: LOG_TRANSCRIPT_VERSION,
    kind: 'logs',
    guildId,
    generatedAt: new Date().toISOString(),
    window: { from: from.toISOString(), to: to.toISOString() },
    includeDeleted: input.includeDeleted,
    entries,
    pseudonyms: {},
  };
  const notes: TranscriptNotes = { query, includeDeleted: input.includeDeleted, window: data.window, gaps };
  const stamps = entries.map((entry) => Date.parse(entry.at));
  const row = await prisma.transcript.create({
    data: {
      guildId,
      channelId: 'logs',
      channelName: title,
      format: 'logs',
      kind: 'logs',
      title,
      data: data as unknown as Prisma.InputJsonValue,
      notes: notes as unknown as Prisma.InputJsonValue,
      messageCount: entries.length,
      startTime: stamps.length ? new Date(Math.min(...stamps)) : from,
      endTime: stamps.length ? new Date(Math.max(...stamps)) : to,
      createdById: userId,
    },
    select: { id: true },
  });
  return row.id;
}

const union = (a: string[], b: string[] | undefined): string[] => [...new Set([...a, ...(b ?? [])])];

function windowOf(input: Window, inherited: TranscriptWindow | undefined): TranscriptWindow {
  const given = cleanWindow(input);
  // Une nouvelle ancre ou de nouvelles bornes redéfinissent la fenêtre ; sans rien, on garde celle de la copie.
  return Object.keys(given).length > 0 ? given : (inherited ?? {});
}

/** Crée une copie éditable de n'importe quelle transcription (original ou copie). */
export async function copyTranscript(guildId: string, userId: string, id: string, input: CopyInput): Promise<string> {
  const row = await loadRow(guildId, id);
  const root = await rootOf(row);
  const kind = kindOf(row);
  const parentNotes = notesOf(row);
  const parentEdits = parentNotes.edits ?? EMPTY_EDITS;
  const edits = normalizeEdits({
    removedEntryIds: union(parentEdits.removedEntryIds, input.removeEntryIds),
    masks: [...parentEdits.masks, ...(input.masks ?? [])],
    pseudonymize: union(parentEdits.pseudonymize, input.pseudonymize),
  }, kind === 'logs' ? 'logs' : 'messages');
  const window = windowOf(input, parentNotes.window);
  const includeDeleted = input.includeDeleted ?? parentNotes.includeDeleted ?? (kind === 'logs' ? logDataOf(root).includeDeleted : false);
  const params: DeriveParams = { window, includeDeleted, edits, entryNotes: parentNotes.entryNotes ?? {}, forceLive: false };

  const derived = kind === 'logs' ? await deriveLogs(root, params) : await deriveMessages(root, params);
  const title = input.title?.trim().slice(0, 120) || `${row.title ?? row.channelName} (copie)`.slice(0, 120);
  const notes: TranscriptNotes = {
    globalNote: parentNotes.globalNote,
    entryNotes: parentNotes.entryNotes,
    edits,
    window,
    includeDeleted,
    gaps: derived.gaps,
    ...(kind === 'logs' ? { query: notesOf(root).query } : {}),
  };
  const created = await prisma.transcript.create({
    data: {
      guildId,
      channelId: root.channelId,
      channelName: root.channelName,
      format: kind === 'logs' ? 'logs' : 'json',
      kind,
      title,
      sourceId: root.id,
      data: derived.data as unknown as Prisma.InputJsonValue,
      notes: JSON.parse(JSON.stringify(notes)) as Prisma.InputJsonValue,
      messageCount: derived.count,
      startTime: derived.start,
      endTime: derived.end,
      startMessageId: kind === 'logs' ? null : ((derived.data as TranscriptDataV1).messages[0]?.id ?? null),
      endMessageId: kind === 'logs' ? null : ((derived.data as TranscriptDataV1).messages.at(-1)?.id ?? null),
      createdById: userId,
    },
    select: { id: true },
  });
  return created.id;
}

/** Re-dérive une copie depuis sa racine avec l'état d'édition donné. */
async function rederive(row: Transcript, notes: TranscriptNotes, forceLive: boolean): Promise<Prisma.TranscriptUpdateInput> {
  const root = await rootOf(row);
  const kind = kindOf(row);
  const params: DeriveParams = {
    window: notes.window ?? {},
    includeDeleted: notes.includeDeleted ?? false,
    edits: notes.edits ?? EMPTY_EDITS,
    entryNotes: notes.entryNotes ?? {},
    forceLive,
  };
  const derived = kind === 'logs' ? await deriveLogs(root, params) : await deriveMessages(root, params);
  const nextNotes: TranscriptNotes = { ...notes, gaps: derived.gaps, ...(kind === 'logs' ? { query: notesOf(root).query } : {}) };
  return {
    data: derived.data as unknown as Prisma.InputJsonValue,
    notes: JSON.parse(JSON.stringify(nextNotes)) as Prisma.InputJsonValue,
    messageCount: derived.count,
    startTime: derived.start,
    endTime: derived.end,
    revision: { increment: 1 },
  };
}

export async function patchTranscript(guildId: string, id: string, input: PatchInput, dashboardBase = ''): Promise<TranscriptMeta> {
  const row = await loadRow(guildId, id);
  if (!row.sourceId) throw new StudioError(409, 'Un original ne se modifie pas : créez-en une copie');
  const kind = kindOf(row);
  const notes = notesOf(row);
  const edits = normalizeEdits({
    removedEntryIds: input.removedEntryIds ?? notes.edits?.removedEntryIds,
    masks: input.masks ?? notes.edits?.masks,
    pseudonymize: input.pseudonymize ?? notes.edits?.pseudonymize,
  }, kind === 'logs' ? 'logs' : 'messages');
  const noteInput = typeof input.notes === 'string' ? { globalNote: input.notes } : input.notes;
  const entryNotes = { ...(notes.entryNotes ?? {}), ...(noteInput?.entryNotes ?? {}) };
  for (const key of Object.keys(entryNotes)) if (!entryNotes[key]?.trim()) delete entryNotes[key];
  const clip = (text: string, max: number) => text.trim().slice(0, max);
  for (const key of Object.keys(entryNotes)) entryNotes[key] = clip(entryNotes[key], 2000);
  const nextNotes: TranscriptNotes = {
    ...notes,
    edits,
    entryNotes,
    globalNote: noteInput?.globalNote !== undefined ? clip(noteInput.globalNote, 4000) || undefined : notes.globalNote,
  };
  const update = await rederive(row, nextNotes, false);
  const saved = await prisma.transcript.update({
    where: { id },
    data: { ...update, ...(input.title !== undefined ? { title: clip(input.title, 120) || row.title } : {}) },
  });
  return toMeta(saved, dashboardBase);
}

export async function resyncTranscript(guildId: string, id: string, dashboardBase = ''): Promise<TranscriptMeta> {
  const row = await loadRow(guildId, id);
  if (!row.sourceId) throw new StudioError(409, 'Un original ne se resynchronise pas : créez-en une copie');
  const update = await rederive(row, notesOf(row), true);
  return toMeta(await prisma.transcript.update({ where: { id }, data: update }), dashboardBase);
}

// ── Partage ──────────────────────────────────────────────────────────────────

export async function shareTranscript(guildId: string, id: string, expiresIn: ShareExpiration, requireLogin: boolean): Promise<{ token: string; expiresAt: Date | null }> {
  await loadRow(guildId, id);
  const token = newShareToken();
  const expiresAt = shareExpiresAt(expiresIn);
  // Un nouveau lien remplace l'ancien : le jeton précédent cesse de fonctionner.
  await prisma.transcript.update({
    where: { id },
    data: { shareToken: token, shareExpiresAt: expiresAt, shareRequireLogin: requireLogin, revision: { increment: 1 } },
  });
  return { token, expiresAt };
}

export async function revokeShare(guildId: string, id: string): Promise<void> {
  await loadRow(guildId, id);
  await prisma.transcript.update({
    where: { id },
    data: { shareToken: null, shareExpiresAt: null, shareRequireLogin: false, revision: { increment: 1 } },
  });
}

/** Les copies portent leurs propres données : supprimer l'original ne les vide pas. */
export async function deleteTranscript(guildId: string, id: string): Promise<void> {
  await prisma.transcript.deleteMany({ where: { id, guildId } });
}

export { STORED_TRANSCRIPT_SELECT };

// ── Lecture publique ─────────────────────────────────────────────────────────

export type PublicTranscript = {
  etag: string;
  requireLogin: boolean;
  body: { meta: Pick<TranscriptMeta, 'kind' | 'title' | 'channelName' | 'startTime' | 'endTime' | 'messageCount' | 'gaps' | 'notes'> & { expiresAt: string | null }; data: TranscriptDataV1 | LogTranscriptDataV1 };
};

/** Résultat de la recherche d'un jeton : introuvable (ou révoqué), expiré, ou contenu. */
export async function findPublicTranscript(token: string, now = new Date()): Promise<{ status: 'missing' } | { status: 'expired' } | { status: 'ok'; transcript: PublicTranscript }> {
  const row = await prisma.transcript.findUnique({ where: { shareToken: token } });
  if (!row) return { status: 'missing' };
  if (shareStatus(row, now) !== 'active') return { status: 'expired' };
  const meta = toMeta(row);
  const data = kindOf(row) === 'logs' ? logDataOf(row) : messageDataOf(row);
  return {
    status: 'ok',
    transcript: {
      etag: transcriptEtag(row.id, 'public', row.revision),
      requireLogin: row.shareRequireLogin,
      body: {
        meta: { kind: meta.kind, title: meta.title, channelName: meta.channelName, startTime: meta.startTime, endTime: meta.endTime, messageCount: meta.messageCount, gaps: meta.gaps, notes: meta.notes, expiresAt: row.shareExpiresAt?.toISOString() ?? null },
        data,
      },
    },
  };
}
