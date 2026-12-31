/**
 * Rattrapage automatique : les messages qu'AegisAI n'a pas vus (avant
 * l'activation, pendant un redémarrage ou une panne de l'API) sont relus et
 * notés. Statistiques et sujets seulement : rien n'est supprimé ni sanctionné.
 *
 * `analyzedUntil` avance chaque minute tant que l'API répond. Un trou devient
 * une plage à relire dans `historySync`, avec ses curseurs de reprise. Une
 * plage à la fois, un serveur à la fois, et la file reste presque vide pour le
 * direct.
 */
import { SnowflakeUtil, type Client, type Guild } from 'discord.js';
import type { Prisma } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { buildMessageJob, isHumanGuildMessage } from '../../../modules/aegis.module.js';
import { isAnalyticsCollectionEnabled } from '../../analytics/analyticsConsent.js';
import { getAegisClient } from './aegisClient.js';
import { getAegisConfig } from './aegisConfig.js';
import { aegisQueueDepth, enqueueAegisJob } from './aegisQueue.js';
import { prepareText } from './aegisText.js';
import { collectTargets, compareSnowflakes, ownRow } from './aegisTrainingSync.js';

const TICK_MS = 60_000;
/** En dessous, ce n'est pas un trou (tick en retard, redéploiement rapide). */
const MIN_GAP_MS = 3 * 60_000;
/** Les agrégats sont purgés au-delà : relire plus loin ne servirait à rien. */
const HORIZON_MS = 400 * 86_400_000;
const QUEUE_LOW_WATER = 50;
const PAGE_SIZE = 100;
const PAGE_DELAY_MS = 500;

export type HistoryState = {
  /** Plages [de, à] en millisecondes ; la première est en cours. */
  ranges: Array<[number, number]>;
  /** Salons parcourus par id croissant : tous ceux ≤ cet id sont faits. */
  doneThrough: string | null;
  /** Salon en cours et dernier message lu (on remonte le temps). */
  channelId: string | null;
  before: string | null;
};

const emptyState = (): HistoryState => ({ ranges: [], doneThrough: null, channelId: null, before: null });

export function readHistory(raw: unknown): HistoryState {
  const state = raw as Partial<HistoryState> | null;
  return state && Array.isArray(state.ranges) ? { ...emptyState(), ...state } : emptyState();
}

/**
 * La plage à relire, ou null. Au premier passage on s'arrête à la première
 * statistique existante : ce qui suit a déjà été compté en direct. Pur.
 */
export function planRange(analyzedUntil: number | null, firstStatAt: number | null, now: number): [number, number] | null {
  const from = Math.max(analyzedUntil ?? 0, now - HORIZON_MS);
  const to = analyzedUntil === null ? firstStatAt ?? now : now;
  return to - from > MIN_GAP_MS ? [from, to] : null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Attend une API qui répond et de la place. Faux si le module a été éteint. */
async function waitForRoom(guildId: string): Promise<boolean> {
  for (;;) {
    if (!(await getAegisConfig(guildId)) || !(await isAnalyticsCollectionEnabled(guildId))) return false;
    const api = getAegisClient();
    if (!api.healthy) {
      // Sans trafic en direct, seul un essai dit si l'API est revenue.
      await sleep(30_000);
      await api.scan('ok', false).catch(() => undefined);
      continue;
    }
    if (aegisQueueDepth() < QUEUE_LOW_WATER) return true;
    await sleep(1000);
  }
}

/** Relit la première plage de tous les salons. Faux si le module a été éteint en route. */
async function runRange(guild: Guild, state: HistoryState, save: () => Promise<unknown>): Promise<boolean> {
  const [from, to] = state.ranges[0]!;
  const me = guild.members.me ?? (await guild.members.fetchMe());
  const targets = await collectTargets(guild, me);
  for (const channelId of [...targets.keys()].sort(compareSnowflakes)) {
    if (state.doneThrough && compareSnowflakes(channelId, state.doneThrough) <= 0) continue;
    const channel = targets.get(channelId)!;
    let before = state.channelId === channelId && state.before ? state.before : SnowflakeUtil.generate({ timestamp: to }).toString();
    // Rien n'a été écrit ici depuis le début de la plage : pas d'appel.
    const quiet = channel.lastMessageId !== null && SnowflakeUtil.timestampFrom(channel.lastMessageId ?? '0') < from;
    while (!quiet) {
      if (!(await waitForRoom(guild.id))) return false;
      // shortcut: un salon devenu illisible est sauté, sans nouvel essai.
      const page = await channel.messages.fetch({ limit: PAGE_SIZE, before }).catch((error) => {
        logger.warn('AegisHistory', `#${channel.name} (${channelId}) illisible :`, error);
        return null;
      });
      if (!page || page.size === 0) break;
      const config = await getAegisConfig(guild.id);
      if (!config) return false;
      for (const message of page.values()) {
        if (message.createdTimestamp < from || !isHumanGuildMessage(message) || !prepareText(message.content)) continue;
        // Exemptés jamais envoyés : il faut leurs rôles, absents de l'historique.
        if (!config.analyzeExempt && !message.member) await guild.members.fetch(message.author.id).catch(() => null);
        const job = await buildMessageJob(message, config);
        if (!job) continue;
        job.history = true;
        job.enqueuedAt = message.createdTimestamp;
        await enqueueAegisJob(job);
      }
      const oldest = page.last()!;
      before = oldest.id;
      state.channelId = channelId;
      state.before = before;
      await save();
      if (page.size < PAGE_SIZE || oldest.createdTimestamp < from) break;
      await sleep(PAGE_DELAY_MS);
    }
    state.doneThrough = channelId;
    state.channelId = null;
    state.before = null;
  }
  return true;
}

let running = false;

async function tick(client: Client): Promise<void> {
  if (!getAegisClient().healthy) return;
  const rows = await prisma.aegisConfig.findMany({
    where: { enabled: true, guildId: { in: [...client.guilds.cache.keys()] } },
    select: { guildId: true, analyzedUntil: true, historySync: true },
  });
  const pending: string[] = [];
  for (const row of rows) {
    if (!(await isAnalyticsCollectionEnabled(row.guildId))) continue;
    const now = Date.now();
    const first = row.analyzedUntil
      ? null
      : await prisma.aegisHourlyStat.findFirst({ where: { guildId: row.guildId }, orderBy: [{ dateKey: 'asc' }, { hour: 'asc' }], select: { dateKey: true, hour: true } });
    const firstAt = first ? Date.parse(`${first.dateKey}T${String(first.hour).padStart(2, '0')}:00:00Z`) : null;
    const range = planRange(row.analyzedUntil?.getTime() ?? null, firstAt, now);
    const state = readHistory(row.historySync);
    if (range) state.ranges.push(range);
    if (state.ranges.length > 0) pending.push(row.guildId);
    await prisma.aegisConfig.updateMany({
      where: ownRow(row.guildId),
      // `historySync` n'est réécrit qu'avec une plage neuve : sinon on écraserait les curseurs en cours.
      data: { analyzedUntil: new Date(now), ...(range ? { historySync: state as unknown as Prisma.InputJsonValue } : {}) },
    });
  }
  if (!running && pending.length > 0) void drain(client, pending);
}

async function drain(client: Client, guildIds: string[]): Promise<void> {
  running = true;
  try {
    for (const guildId of guildIds) {
      const guild = client.guilds.cache.get(guildId);
      if (!guild) continue;
      const load = async () => readHistory((await prisma.aegisConfig.findFirst({ where: ownRow(guildId), select: { historySync: true } }))?.historySync);
      const state = await load();
      const range = state.ranges[0];
      if (!range) continue;
      // Une plage ajoutée par le tick pendant la lecture doit survivre à la sauvegarde.
      const save = async () => {
        const latest = await load();
        state.ranges = [state.ranges[0]!, ...latest.ranges.slice(1)];
        await prisma.aegisConfig.updateMany({ where: ownRow(guildId), data: { historySync: state as unknown as Prisma.InputJsonValue } });
      };
      logger.info('AegisHistory', `${guild.name} : rattrapage depuis le ${new Date(range[0]).toISOString()}.`);
      if (!(await runRange(guild, state, save))) continue;
      const latest = await load();
      const next: HistoryState = { ...emptyState(), ranges: latest.ranges.slice(1) };
      await prisma.aegisConfig.updateMany({ where: ownRow(guildId), data: { historySync: next as unknown as Prisma.InputJsonValue } });
      logger.success('AegisHistory', `${guild.name} : rattrapage terminé.`);
    }
  } catch (error) {
    // Les curseurs restent en base : le tick suivant reprend.
    logger.warn('AegisHistory', 'Rattrapage interrompu :', error);
  } finally {
    running = false;
  }
}

export function startAegisHistory(client: Client): void {
  const run = () => void tick(client).catch((error) => logger.warn('AegisHistory', 'Planification impossible :', error));
  setInterval(run, TICK_MS).unref?.();
}
