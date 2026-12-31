/**
 * massPingStatsService.ts
 *
 * Ce qui se passe après une mention de masse (@everyone, @here, rôle) : les
 * messages, les membres actifs et les départs de l'heure qui suit, comparés à
 * ceux de l'heure précédente. Aucun contenu n'est gardé.
 *
 * L'heure d'avant vient de compteurs par minute tenus en mémoire ; l'heure
 * d'après est comptée au fil de l'eau, puis la ligne est écrite.
 */

import type { Client } from 'discord.js';
import prisma, { prismaRead } from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { classifyFailure } from '../../utils/failureKind.js';
import { guildsWithoutAnalytics } from './analyticsConsent.js';
import { fillForgottenNames } from './channelRegistryService.js';
import type { AnalyticsScope, DateRange } from './contentAnalyticsService.js';

const HOUR_MS = 3600 * 1000;
const MINUTE_MS = 60 * 1000;

export type PingKind = 'everyone' | 'here' | 'role';

export interface Ping {
  guildId: string;
  channelId: string;
  authorId: string;
  kind: PingKind;
  at: number;
}

export interface MeasuredPing {
  guildId: string;
  channelId: string;
  authorId: string;
  kind: PingKind;
  sentAt: Date;
  messagesBefore: number | null;
  messagesAfter: number;
  activeBefore: number | null;
  activeAfter: number;
  leavesBefore: number | null;
  leavesAfter: number;
}

interface Minute { messages: number; leaves: number; authors: Set<string> }

interface PendingPing {
  ping: Ping;
  before: { messages: number; active: number; leaves: number } | null;
  messages: number;
  leaves: number;
  authors: Set<string>;
}

type SavedPing = Omit<PendingPing, 'authors'> & { authors: string[] };

/**
 * shortcut: les mentions en cours de mesure survivent à un arrêt propre
 * (`openStatsState.ts`), pas à un plantage. À écrire en base si ça arrive trop.
 */
export class MassPingTracker {
  private minutes = new Map<string, Map<number, Minute>>();
  private pending: PendingPing[] = [];
  private unseenAt = new Map<string, number>();

  constructor(private readonly startedAt = Date.now()) {}

  private minute(guildId: string, at: number): Minute {
    let guild = this.minutes.get(guildId);
    if (!guild) this.minutes.set(guildId, (guild = new Map()));
    const key = Math.floor(at / MINUTE_MS);
    let minute = guild.get(key);
    if (!minute) guild.set(key, (minute = { messages: 0, leaves: 0, authors: new Set() }));
    return minute;
  }

  private openFor(guildId: string, at: number): PendingPing[] {
    return this.pending.filter((p) => p.ping.guildId === guildId && at >= p.ping.at && at - p.ping.at <= HOUR_MS);
  }

  /** Serveur non suivi à cet instant (tout juste rejoint, collecte coupée) : l'heure qui suit n'a pas de « avant » complet. */
  markUnseen(guildId: string, at: number): void {
    this.unseenAt.set(guildId, at);
  }

  onMessage(guildId: string, authorId: string, at: number): void {
    const minute = this.minute(guildId, at);
    minute.messages += 1;
    minute.authors.add(authorId);
    for (const p of this.openFor(guildId, at)) {
      p.messages += 1;
      p.authors.add(authorId);
    }
  }

  onLeave(guildId: string, at: number): void {
    this.minute(guildId, at).leaves += 1;
    for (const p of this.openFor(guildId, at)) p.leaves += 1;
  }

  /** À appeler après `onMessage` : le message qui mentionne ne compte pas. */
  onPing(ping: Ping): void {
    let before: PendingPing['before'] = null;
    if (ping.at - Math.max(this.startedAt, this.unseenAt.get(ping.guildId) ?? 0) >= HOUR_MS) {
      const now = Math.floor(ping.at / MINUTE_MS);
      const authors = new Set<string>();
      let messages = 0;
      let leaves = 0;
      for (const [key, minute] of this.minutes.get(ping.guildId) ?? []) {
        if (key < now - 60 || key >= now) continue;
        messages += minute.messages;
        leaves += minute.leaves;
        for (const id of minute.authors) authors.add(id);
      }
      before = { messages, active: authors.size, leaves };
    }
    this.pending.push({ ping, before, messages: 0, leaves: 0, authors: new Set() });
  }

  /** Rend les mentions dont l'heure est écoulée et oublie les minutes périmées. */
  sweep(now: number): MeasuredPing[] {
    const done: MeasuredPing[] = [];
    this.pending = this.pending.filter((p) => {
      if (now - p.ping.at <= HOUR_MS) return true;
      const { at, ...ping } = p.ping;
      done.push({
        ...ping,
        sentAt: new Date(at),
        messagesBefore: p.before?.messages ?? null,
        messagesAfter: p.messages,
        activeBefore: p.before?.active ?? null,
        activeAfter: p.authors.size,
        leavesBefore: p.before?.leaves ?? null,
        leavesAfter: p.leaves,
      });
      return false;
    });
    const oldest = Math.floor(now / MINUTE_MS) - 60;
    for (const [guildId, guild] of this.minutes) {
      for (const key of guild.keys()) if (key < oldest) guild.delete(key);
      if (guild.size === 0) this.minutes.delete(guildId);
    }
    for (const [guildId, at] of this.unseenAt) if (now - at > HOUR_MS) this.unseenAt.delete(guildId);
    return done;
  }

  /** Mentions en cours de mesure, à garder pendant un redémarrage. */
  snapshot(): SavedPing[] {
    return this.pending.map((p) => ({ ...p, authors: [...p.authors] }));
  }

  restore(pings: SavedPing[]): void {
    this.pending.push(...pings.map((p) => ({ ...p, authors: new Set(p.authors) })));
  }

  forget(guildId: string): void {
    this.minutes.delete(guildId);
    this.pending = this.pending.filter((p) => p.ping.guildId !== guildId);
  }
}

export const massPingTracker = new MassPingTracker();

let timer: ReturnType<typeof setInterval> | null = null;

const MAX_UNWRITTEN_PINGS = 5000;
/** Mesures refusées parce que la base était injoignable, réécrites à la minute suivante. */
let unwritten: MeasuredPing[] = [];

async function flushMassPings(): Promise<void> {
  const due = [...unwritten, ...massPingTracker.sweep(Date.now())];
  if (due.length === 0) return;
  unwritten = [];
  try {
    // La collecte a pu être coupée pendant l'heure de mesure.
    const refused = await guildsWithoutAnalytics(due.map((p) => p.guildId));
    const data = due.filter((p) => !refused.has(p.guildId));
    if (data.length > 0) await prisma.massPingStat.createMany({ data });
  } catch (err) {
    logger.error('MassPingStats', 'Écriture impossible :', err);
    if (classifyFailure(err).code === 'database_unavailable') unwritten = [...unwritten, ...due].slice(-MAX_UNWRITTEN_PINGS);
  }
}

export function startMassPingFlusher(): void {
  if (timer) return;
  timer = setInterval(() => void flushMassPings(), MINUTE_MS);
  timer.unref?.();
}

type Row = Omit<MeasuredPing, 'guildId' | 'authorId' | 'kind'> & { kind: string };

export function summarizePings(rows: Row[]) {
  const compared = rows.filter((r) => r.messagesBefore !== null);
  const sum = (pick: (r: Row) => number | null) => compared.reduce((total, r) => total + (pick(r) ?? 0), 0);
  const average = (pick: (r: Row) => number | null) => (compared.length ? sum(pick) / compared.length : null);
  return {
    pings: rows.length,
    compared: compared.length,
    messagesBefore: average((r) => r.messagesBefore),
    messagesAfter: average((r) => r.messagesAfter),
    activeBefore: average((r) => r.activeBefore),
    activeAfter: average((r) => r.activeAfter),
    leavesBefore: sum((r) => r.leavesBefore),
    leavesAfter: sum((r) => r.leavesAfter),
  };
}

export async function getMentionImpact(client: Client, guildId: string, range: DateRange, scope: AnalyticsScope) {
  // shortcut: 5000 mentions au plus par période, agréger en SQL au-delà.
  const rows = await prismaRead.massPingStat.findMany({
    where: {
      guildId,
      sentAt: { gte: new Date(`${range.start}T00:00:00.000Z`), lte: new Date(`${range.end}T23:59:59.999Z`) },
      ...(scope.channelIds ? { channelId: { in: scope.channelIds } } : {}),
    },
    orderBy: { sentAt: 'desc' },
    take: 5000,
  });
  const guild = client.guilds.cache.get(guildId) ?? null;
  return {
    total: summarizePings(rows),
    byKind: (['everyone', 'here', 'role'] as const)
      .map((kind) => ({ kind, ...summarizePings(rows.filter((r) => r.kind === kind)) }))
      .filter((k) => k.pings > 0),
    recent: await fillForgottenNames(
      guildId,
      rows.slice(0, 30).map(({ guildId: _g, authorId: _a, sentAt, channelId, ...r }) => ({
        ...r,
        sentAt: sentAt.toISOString(),
        channelId,
        name: guild?.channels.cache.get(channelId)?.name ?? null,
      })),
    ).then((list) => list.map(({ name, ...r }) => ({ ...r, channelName: name }))),
  };
}
