/**
 * Modifications du serveur et AutoMod de Discord, mis au format de la chronologie :
 * les deux ont leur propre API, le reste (filtres, cases, pages) se calcule dans `logsData.ts`.
 */
import { diffLines } from '@kotbo/shared';
import { fetchAuditEvents, type AuditChange, type AuditEvent } from '../api/auditEvents';
import { fetchDiscordAutomodEvents, type DiscordAutomodEvent } from '../api/discordAutomod';
import { authStore } from '../stores/auth.svelte';
import { m } from '../i18n';
import type { LogChange, LogEntry, LogFeedSource, LogTarget } from './types';

export type LogRecordSource = Extract<LogFeedSource, 'audit' | 'automod'>;

export const isRecordSource = (source: LogFeedSource): source is LogRecordSource => source === 'audit' || source === 'automod';

// shortcut: 2000 entrées lues au plus (période + précédente), filtrer côté API au-delà.
const CAP = 2000;
const PAGE = 100;
const TTL_MS = 30_000;

const AUDIT_TYPES: Record<AuditEvent['eventType'], { verb: () => string; module: () => string }> = {
  MESSAGE_UPDATE: { verb: () => m.audit_type_message_update(), module: () => m.lgj_preset_messages() },
  MEMBER_UPDATE: { verb: () => m.audit_type_member_update(), module: () => m.lgj_preset_members() },
  ROLE_UPDATE: { verb: () => m.audit_type_role_update(), module: () => m.lgj_preset_roles() },
  CHANNEL_UPDATE: { verb: () => m.audit_type_channel_update(), module: () => m.lgj_preset_channels() },
  CHANNEL_PERMISSIONS_UPDATE: { verb: () => m.audit_type_channel_permissions_update(), module: () => m.lgj_preset_channels() },
};

function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return m.audit_empty_value();
  if (typeof value === 'boolean') return value ? m.common_yes() : m.common_no();
  return String(value);
}

function toChange(c: AuditChange): LogChange {
  if (c.field === 'content') return { key: c.label, before: '', after: '', lines: diffLines(String(c.before ?? ''), String(c.after ?? '')) };
  if (c.added?.length || c.removed?.length || c.reset?.length) {
    const after = [...(c.added ?? []).map((x) => `+ ${x}`), ...(c.reset ?? []).map((x) => `± ${x}`)];
    return { key: c.label, before: c.removed?.map((x) => `− ${x}`).join(', ') || '—', after: after.join(', ') || '—' };
  }
  return { key: c.label, before: show(c.before), after: show(c.after) };
}

const blank = { rawDetails: '', sensitive: false, undone: false, undoable: false, changes: [] as LogChange[] };

export function fromAudit(e: AuditEvent): LogEntry {
  const kind: LogTarget['kind'] = e.targetType === 'MEMBER' ? 'member' : e.targetType === 'ROLE' ? 'role' : e.targetType === 'CHANNEL' ? 'channel' : 'other';
  const changes = e.changes.map(toChange);
  if (e.reason) changes.push({ key: m.audit_reason(), before: '', after: '', lines: [{ type: 'same', content: e.reason }] });
  return {
    ...blank,
    id: e.id,
    source: 'audit',
    at: e.createdAt,
    actor: { userId: e.executorId, name: e.executorName || m.audit_unknown_executor() },
    verb: AUDIT_TYPES[e.eventType].verb(),
    target: { kind, id: e.targetId, label: e.targetName || e.targetId },
    detail: [...e.changes.map((c) => c.label), e.reason].filter(Boolean).join(' · '),
    module: AUDIT_TYPES[e.eventType].module(),
    channelId: e.channelId,
    changes,
    eventType: e.eventType,
  };
}

export function fromAutomod(e: DiscordAutomodEvent): LogEntry {
  const verb = e.action === 'BLOCK' ? m.dam_action_block() : e.action === 'TIMEOUT' ? m.dam_action_timeout() : m.dam_action_alert();
  return {
    ...blank,
    id: e.id,
    source: 'automod',
    at: e.createdAt,
    actor: { userId: e.user.userId, name: e.user.name },
    verb,
    target: null,
    detail: e.keyword ?? e.content ?? '',
    rawDetails: e.content ?? e.keyword ?? '',
    module: e.ruleName,
    channelId: e.channelId,
    eventType: e.action,
  };
}

async function readAudit(from: Date, to: Date): Promise<LogEntry[]> {
  const out: LogEntry[] = [];
  for (let page = 1; out.length < CAP; page++) {
    const res = await fetchAuditEvents({ from: from.toISOString(), to: to.toISOString(), page, pageSize: PAGE });
    out.push(...res.events.map(fromAudit));
    if (res.events.length < PAGE) break;
  }
  return out;
}

async function readAutomod(from: Date, to: Date): Promise<LogEntry[]> {
  // L'API ne connaît qu'un nombre de jours avant maintenant, 90 au plus.
  const days = Math.min(90, Math.max(1, Math.ceil((Date.now() - from.getTime()) / 86_400_000)));
  const out: DiscordAutomodEvent[] = [];
  for (let offset = 0; offset < CAP; offset += PAGE) {
    const res = await fetchDiscordAutomodEvents({ days, limit: PAGE, offset });
    if (!res) break;
    out.push(...res.events);
    if (res.events.length < PAGE) break;
  }
  return out
    .filter((e) => new Date(e.createdAt) >= from && new Date(e.createdAt) < to)
    .map(fromAutomod);
}

// Activité et liste demandent les mêmes données : une seule lecture pour les deux.
const cache = new Map<string, { at: number; entries: Promise<LogEntry[]> }>();

export const clearRecords = () => cache.clear();

export function loadRecords(source: LogRecordSource, from: Date, to: Date): Promise<LogEntry[]> {
  const key = [authStore.selectedGuildId, source, from.getTime(), to.getTime()].join(':');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.entries;
  const entries = (source === 'audit' ? readAudit : readAutomod)(from, to);
  cache.set(key, { at: Date.now(), entries });
  entries.catch(() => cache.delete(key));
  return entries;
}
