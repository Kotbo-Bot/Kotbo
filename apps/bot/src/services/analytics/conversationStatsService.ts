/**
 * conversationStatsService.ts
 *
 * Collecte des stats de conversation, vidée en base avec le même flush groupé
 * que les autres analytics :
 *   - interactions : qui répond à qui (réponse Discord) et qui mentionne qui,
 *     un compteur par paire et par jour (member_interaction_daily_stats) ;
 *   - temps de réponse par salon (channel_response_daily_stats).
 *
 * Un « tour » commence quand un membre prend la parole dans un salon. Il est
 * répondu dès qu'un autre membre écrit dans le même salon (ou fil) dans les
 * 6 heures ; sinon il compte comme resté sans réponse. Les messages qu'un
 * membre enchaîne seul prolongent son tour, ils n'en ouvrent pas un nouveau.
 *
 * Aucun contenu n'est gardé : seulement des identifiants et des compteurs.
 * La collecte suit `Guild.analyticsEnabled` (vérifié par l'appelant).
 */

import { logger } from '../../utils/logger.js';
import { guildsWithoutAnalytics } from './analyticsConsent.js';
import { buildBulkRow, flushBulk, writeBulk, type BulkRow, type BulkTarget } from './analyticsBulkFlush.js';

export const RESPONSE_WINDOW_MS = 6 * 3600 * 1000;

export type ResponseBucket = 'under1m' | 'under5m' | 'under15m' | 'under1h' | 'under6h';

export function delayBucket(seconds: number): ResponseBucket {
  if (seconds < 60) return 'under1m';
  if (seconds < 300) return 'under5m';
  if (seconds < 900) return 'under15m';
  if (seconds < 3600) return 'under1h';
  return 'under6h';
}

export type TurnEvent =
  | { kind: 'answered'; guildId: string; statsChannelId: string; dateKey: string; delaySec: number }
  | { kind: 'unanswered'; guildId: string; statsChannelId: string; dateKey: string };

interface PendingTurn {
  guildId: string;
  statsChannelId: string;
  authorId: string;
  at: number;
}

/**
 * Tours de parole en attente, un par salon. Sans état partagé ni base : les
 * événements rendus sont déposés dans les tampons par l'appelant.
 */
export class ResponseTracker {
  private pending = new Map<string, PendingTurn>();

  onMessage(guildId: string, channelId: string, statsChannelId: string, authorId: string, at: number): TurnEvent[] {
    const events: TurnEvent[] = [];
    const turn = this.pending.get(channelId);
    if (turn && turn.authorId === authorId && at - turn.at <= RESPONSE_WINDOW_MS) return events;
    if (turn) {
      const dateKey = new Date(turn.at).toISOString().slice(0, 10);
      const delay = at - turn.at;
      events.push(
        delay <= RESPONSE_WINDOW_MS
          ? { kind: 'answered', guildId, statsChannelId: turn.statsChannelId, dateKey, delaySec: Math.max(0, Math.round(delay / 1000)) }
          : { kind: 'unanswered', guildId, statsChannelId: turn.statsChannelId, dateKey },
      );
    }
    this.pending.set(channelId, { guildId, statsChannelId, authorId, at });
    return events;
  }

  /** Clôt les tours restés sans réponse plus de 6 heures. */
  sweep(now: number): TurnEvent[] {
    const events: TurnEvent[] = [];
    for (const [channelId, turn] of this.pending) {
      if (now - turn.at <= RESPONSE_WINDOW_MS) continue;
      events.push({ kind: 'unanswered', guildId: turn.guildId, statsChannelId: turn.statsChannelId, dateKey: new Date(turn.at).toISOString().slice(0, 10) });
      this.pending.delete(channelId);
    }
    return events;
  }

  /** Un salon supprimé ou un serveur quitté n'a plus de tour à suivre. */
  forget(predicate: (turn: PendingTurn) => boolean): void {
    for (const [channelId, turn] of this.pending) if (predicate(turn)) this.pending.delete(channelId);
  }

  get size(): number {
    return this.pending.size;
  }

  /** Tours ouverts, à garder pendant un redémarrage. */
  snapshot(): Array<[string, PendingTurn]> {
    return [...this.pending];
  }

  /** Un tour ouvert depuis le démarrage l'emporte sur celui d'avant l'arrêt. */
  restore(turns: Array<[string, PendingTurn]>): void {
    for (const [channelId, turn] of turns) if (!this.pending.has(channelId)) this.pending.set(channelId, turn);
  }
}

// ── Tampons ────────────────────────────────────────────────────────────────

const SEP = '\u0001';
const MAX_BUFFERED_KEYS = 50_000;
const FLUSH_INTERVAL_MS = Number.parseInt(process.env.ANALYTICS_FLUSH_INTERVAL_MS ?? '60000', 10) || 60000;
const SWEEP_INTERVAL_MS = 5 * 60 * 1000;

const RESPONSE_COLUMNS = ['answered', 'unanswered', 'delaySumSec', 'under1m', 'under5m', 'under15m', 'under1h', 'under6h'] as const;
const INTERACTION_COLUMNS = ['replies', 'mentions'] as const;

type ResponseCounters = Partial<Record<(typeof RESPONSE_COLUMNS)[number], number>>;
type InteractionCounters = Partial<Record<(typeof INTERACTION_COLUMNS)[number], number>>;

interface ConversationBuffers {
  responses: Map<string, ResponseCounters>;
  interactions: Map<string, InteractionCounters>;
}

/** Tampon à part, pour un rattrapage qui écrit lui-même ses compteurs (`writeConversationBuffers`). */
export function newConversationBuffers(): ConversationBuffers {
  return { responses: new Map(), interactions: new Map() };
}

const live = newConversationBuffers();
export const responseTracker = new ResponseTracker();

function add<T extends Record<string, number | undefined>>(buffer: Map<string, T>, key: string, counters: T): void {
  const current = (buffer.get(key) ?? {}) as Record<string, number>;
  for (const [col, value] of Object.entries(counters)) {
    if (value) current[col] = (current[col] ?? 0) + value;
  }
  buffer.set(key, current as T);
}

function maybeFlushEarly(): void {
  if (live.responses.size + live.interactions.size >= MAX_BUFFERED_KEYS) void flushConversationStats();
}

export function queueTurnEvents(events: TurnEvent[], into: ConversationBuffers = live): void {
  for (const e of events) {
    const key = [e.guildId, e.dateKey, e.statsChannelId].join(SEP);
    if (e.kind === 'answered') add(into.responses, key, { answered: 1, delaySumSec: e.delaySec, [delayBucket(e.delaySec)]: 1 });
    else add(into.responses, key, { unanswered: 1 });
  }
  if (into === live) maybeFlushEarly();
}

export function queueInteraction(
  guildId: string,
  dateKey: string,
  userId: string,
  targetUserId: string,
  counters: InteractionCounters,
  into: ConversationBuffers = live,
): void {
  if (userId === targetUserId) return;
  add(into.interactions, [guildId, dateKey, userId, targetUserId].join(SEP), counters);
  if (into === live) maybeFlushEarly();
}

const RESPONSE_TARGET: BulkTarget = {
  label: 'ChannelResponseDailyStats',
  table: 'channel_response_daily_stats',
  keys: [
    { name: 'guildId', type: 'text' },
    { name: 'dateKey', type: 'text' },
    { name: 'channelId', type: 'text' },
  ],
  counterColumns: RESPONSE_COLUMNS,
};

const INTERACTION_TARGET: BulkTarget = {
  label: 'MemberInteractionDailyStats',
  table: 'member_interaction_daily_stats',
  keys: [
    { name: 'guildId', type: 'text' },
    { name: 'dateKey', type: 'text' },
    { name: 'userId', type: 'text' },
    { name: 'targetUserId', type: 'text' },
  ],
  counterColumns: INTERACTION_COLUMNS,
};

/** Vide les tampons et rend leurs lignes. */
function drain(buffers: ConversationBuffers): { responseRows: BulkRow[]; interactionRows: BulkRow[] } {
  const responseRows: BulkRow[] = [];
  for (const [key, data] of buffers.responses) {
    const row = buildBulkRow(key.split(SEP), RESPONSE_COLUMNS, data);
    if (row) responseRows.push(row);
  }
  const interactionRows: BulkRow[] = [];
  for (const [key, data] of buffers.interactions) {
    const row = buildBulkRow(key.split(SEP), INTERACTION_COLUMNS, data);
    if (row) interactionRows.push(row);
  }
  buffers.responses.clear();
  buffers.interactions.clear();
  return { responseRows, interactionRows };
}

/** Écrit tout ou lève, dans la transaction de l'appelant. */
export async function writeConversationBuffers(db: Parameters<typeof writeBulk>[0], buffers: ConversationBuffers): Promise<void> {
  const { responseRows, interactionRows } = drain(buffers);
  await writeBulk(db, RESPONSE_TARGET, responseRows);
  await writeBulk(db, INTERACTION_TARGET, interactionRows);
}

async function runFlush(): Promise<void> {
  const { responseRows, interactionRows } = drain(live);
  await flushBulk(RESPONSE_TARGET, responseRows);
  await flushBulk(INTERACTION_TARGET, interactionRows);
}

let flushInFlight: Promise<void> | null = null;

export async function flushConversationStats(): Promise<void> {
  if (flushInFlight) return flushInFlight;
  flushInFlight = runFlush()
    .catch((error) => logger.error('ConversationStats', 'Flush des stats de conversation impossible :', error))
    .finally(() => {
      flushInFlight = null;
    });
  return flushInFlight;
}

/** Clôt les tours échus, sauf ceux d'un serveur qui a coupé la collecte entre-temps. */
async function sweepTurns(): Promise<void> {
  const now = Date.now();
  const due = responseTracker.snapshot().filter(([, turn]) => now - turn.at > RESPONSE_WINDOW_MS);
  if (due.length === 0) return;
  const refused = await guildsWithoutAnalytics(due.map(([, turn]) => turn.guildId));
  responseTracker.forget((turn) => refused.has(turn.guildId));
  queueTurnEvents(responseTracker.sweep(now));
}

let timers: Array<ReturnType<typeof setInterval>> = [];

export function startConversationStatsFlusher(): void {
  if (timers.length > 0) return;
  timers = [
    setInterval(() => setTimeout(() => void flushConversationStats(), 20_000), FLUSH_INTERVAL_MS),
    setInterval(() => {
      // Accord illisible : les tours restent ouverts jusqu'au passage suivant.
      void sweepTurns().catch((err) => logger.warn('ConversationStats', 'Clôture des tours reportée :', err));
    }, SWEEP_INTERVAL_MS),
  ];
  for (const timer of timers) if (typeof timer.unref === 'function') timer.unref();
  process.on('beforeExit', () => void flushConversationStats());
}

/** Taille des tampons, pour les tests. */
export function conversationBufferSizes(): { responses: number; interactions: number } {
  return { responses: live.responses.size, interactions: live.interactions.size };
}
