/**
 * Renvoi de tout l'historique d'un serveur à AegisAI pour son entraînement.
 *
 * Lancé à la main depuis la console admin, et seulement pour les serveurs qui
 * ont accepté le partage (`trainingConsent`). Chaque salon, fil et post de
 * forum que le bot peut lire est relu depuis le premier message ; chaque
 * message envoyé suit les mêmes règles que le direct (`buildMessageJob`), mais
 * part en `trainingOnly` : rien n'est supprimé, sanctionné ni compté.
 *
 * La file AegisAI sert de tampon. Le parcours n'y ajoute rien tant qu'elle
 * dépasse `QUEUE_LOW_WATER` (le direct garde sa place) ni tant que l'API est
 * suspendue. Reprise : les salons sont parcourus par id croissant et l'état
 * (dernier salon terminé, dernier message lu du salon en cours) est écrit en
 * base ; un renvoi interrompu repart de là au lieu de tout relire.
 *
 * Le consentement est relu pendant le parcours : retiré, le renvoi s'arrête.
 */
import {
  ChannelType,
  PermissionFlagsBits,
  type Client,
  type ForumChannel,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type GuildTextBasedChannel,
  type MediaChannel,
  type NewsChannel,
  type TextChannel,
} from 'discord.js';
import type { Prisma } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { publicErrorMessage } from '../../../utils/publicError.js';
import { UserFacingError } from '../../../utils/userFacingError.js';
import { buildMessageJob, isHumanGuildMessage } from '../../../modules/aegis.module.js';
import { getAegisClient } from './aegisClient.js';
import { getAegisSendConfig, invalidateAegisConfig, type AegisRuntimeConfig } from './aegisConfig.js';
import { aegisQueueDepth, enqueueAegisJob, getAegisQueueStats } from './aegisQueue.js';
import { prepareText } from './aegisText.js';

/** Sous ce nombre de jobs en attente, le parcours reprend. */
export const QUEUE_LOW_WATER = 1000;
const PAGE_SIZE = 100;
const PAGE_DELAY_MS = 250;
const PERSIST_EVERY_MS = 5000;
const CONSENT_RECHECK_MS = 20_000;
const ENQUEUE_RETRIES = 30;
/** Un renvoi dont l'état n'a pas bougé depuis ce délai est tenu pour interrompu. */
export const HEARTBEAT_STALE_MS = 2 * 60_000;

/** La ligne du serveur lui-même : un `guildId` simple viserait celle du principal de son réseau. */
export const ownRow = (guildId: string) => ({ guildId: { in: [guildId] } });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type TrainingSyncStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export type TrainingSyncState = {
  status: TrainingSyncStatus;
  startedAt: string;
  heartbeatAt: string;
  completedAt?: string;
  error?: string;
  /** Salons, fils et posts parcourus par id croissant : tous ceux ≤ cet id sont faits. */
  doneThrough: string | null;
  /** Salon en cours et dernier message lu (le parcours remonte le temps). */
  current: { channelId: string; name: string; before: string | null } | null;
  channelsTotal: number;
  channelsDone: number;
  channelsSkipped: number;
  /** Messages lus. */
  scanned: number;
  /** Messages mis en file pour AegisAI. */
  queued: number;
};

/** État lu en base, ou null s'il est absent ou illisible. */
export function readTrainingSync(raw: unknown): TrainingSyncState | null {
  if (!raw || typeof raw !== 'object') return null;
  const state = raw as Partial<TrainingSyncState>;
  if (typeof state.status !== 'string' || typeof state.startedAt !== 'string' || typeof state.heartbeatAt !== 'string') return null;
  return {
    status: state.status,
    startedAt: state.startedAt,
    heartbeatAt: state.heartbeatAt,
    completedAt: state.completedAt,
    error: state.error,
    doneThrough: typeof state.doneThrough === 'string' ? state.doneThrough : null,
    current: state.current && typeof state.current.channelId === 'string' ? state.current : null,
    channelsTotal: Number(state.channelsTotal) || 0,
    channelsDone: Number(state.channelsDone) || 0,
    channelsSkipped: Number(state.channelsSkipped) || 0,
    scanned: Number(state.scanned) || 0,
    queued: Number(state.queued) || 0,
  };
}

/** Un renvoi « en cours » dont plus rien n'écrit n'est en réalité interrompu. */
export function isStale(state: Pick<TrainingSyncState, 'status' | 'heartbeatAt'>, now = Date.now()): boolean {
  if (state.status !== 'IN_PROGRESS' && state.status !== 'PENDING') return false;
  return now - new Date(state.heartbeatAt).getTime() > HEARTBEAT_STALE_MS;
}

/** Ordre des identifiants Discord : le plus petit est le plus ancien. */
export function compareSnowflakes(a: string, b: string): number {
  const left = BigInt(a);
  const right = BigInt(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

function freshState(): TrainingSyncState {
  const now = new Date().toISOString();
  return { status: 'PENDING', startedAt: now, heartbeatAt: now, doneThrough: null, current: null, channelsTotal: 0, channelsDone: 0, channelsSkipped: 0, scanned: 0, queued: 0 };
}

/** Terminé ou annulé : un nouveau lancement relit tout. Sinon il reprend là où il s'est arrêté. */
export function nextState(previous: TrainingSyncState | null): TrainingSyncState {
  if (!previous || previous.status === 'COMPLETED' || previous.status === 'CANCELLED') return freshState();
  return { ...previous, status: 'PENDING', error: undefined, completedAt: undefined, heartbeatAt: new Date().toISOString() };
}

// ── Salons à parcourir ──────────────────────────────────────────────────────

const READ = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ReadMessageHistory;
type ThreadParent = TextChannel | NewsChannel | ForumChannel | MediaChannel;

const isThreadParent = (channel: GuildBasedChannel): channel is ThreadParent =>
  channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement
  || channel.type === ChannelType.GuildForum || channel.type === ChannelType.GuildMedia;

/** Tout ce qui peut porter des messages et que le bot peut lire : salons, vocaux, fils actifs et archivés publics, posts de forum. */
export async function collectTargets(guild: Guild, me: GuildMember): Promise<Map<string, GuildTextBasedChannel>> {
  const targets = new Map<string, GuildTextBasedChannel>();
  const readable = (channel: GuildBasedChannel) => channel.permissionsFor(me)?.has(READ) === true;

  for (const channel of (await guild.channels.fetch()).values()) {
    if (!channel || !readable(channel)) continue;
    if (channel.isTextBased()) targets.set(channel.id, channel);
    if (!isThreadParent(channel)) continue;

    // Fils archivés : Discord les rend par pages, du plus récent au plus ancien.
    let before: string | undefined;
    for (;;) {
      const page = await channel.threads
        .fetchArchived({ type: 'public', limit: PAGE_SIZE, before })
        .catch(() => null);
      if (!page || page.threads.size === 0) break;
      for (const thread of page.threads.values()) targets.set(thread.id, thread);
      if (!page.hasMore) break;
      before = page.threads.last()!.id;
      await sleep(PAGE_DELAY_MS);
    }
  }

  const active = await guild.channels.fetchActiveThreads().catch(() => null);
  for (const thread of active?.threads.values() ?? []) if (readable(thread)) targets.set(thread.id, thread);
  return targets;
}

// ── Parcours ────────────────────────────────────────────────────────────────

/** Les salons qu'on ne peut plus lire ne font pas échouer le renvoi : on les saute. */
const UNREADABLE_CODES = new Set([10003, 50001, 50013]);

const running = new Set<string>();

async function runGuild(client: Client, guildId: string, initial: TrainingSyncState): Promise<void> {
  running.add(guildId);
  const state: TrainingSyncState = { ...initial, status: 'IN_PROGRESS' };
  let lastSave = 0;
  const persist = async (force = false) => {
    if (!force && Date.now() - lastSave < PERSIST_EVERY_MS) return;
    lastSave = Date.now();
    state.heartbeatAt = new Date().toISOString();
    await prisma.aegisConfig
      .updateMany({ where: ownRow(guildId), data: { trainingSync: state as unknown as Prisma.InputJsonValue } })
      .catch((error) => logger.warn('AegisTraining', `État non enregistré (${guildId}) :`, error));
  };

  let config: AegisRuntimeConfig | null = null;
  let lastConsentCheck = 0;
  const stillConsenting = async (): Promise<boolean> => {
    if (config && Date.now() - lastConsentCheck < CONSENT_RECHECK_MS) return true;
    lastConsentCheck = Date.now();
    await invalidateAegisConfig(guildId);
    config = await getAegisSendConfig(guildId);
    return config?.trainingConsent === true;
  };

  /** Attend de la place dans la file et une API joignable. Faux si le consentement a été retiré. */
  const waitForRoom = async (): Promise<boolean> => {
    while (aegisQueueDepth() >= QUEUE_LOW_WATER || !getAegisClient().available) {
      await sleep(1000);
      await persist();
      if (!(await stillConsenting())) return false;
    }
    return stillConsenting();
  };

  try {
    await persist(true);
    const guild = client.guilds.cache.get(guildId);
    if (!guild) throw new Error('Le bot n’est plus sur ce serveur.');
    const me = guild.members.me ?? (await guild.members.fetchMe());
    if (!(await stillConsenting())) {
      state.status = 'CANCELLED';
      return;
    }

    const targets = await collectTargets(guild, me);
    const ordered = [...targets.keys()].sort(compareSnowflakes);
    state.channelsTotal = ordered.length;
    logger.info('AegisTraining', `${guild.name} (${guildId}) : ${ordered.length} salon(s), fil(s) et post(s) à relire.`);

    for (const [index, channelId] of ordered.entries()) {
      if (state.doneThrough && compareSnowflakes(channelId, state.doneThrough) <= 0) continue;
      const channel = targets.get(channelId)!;
      let before = state.current?.channelId === channelId ? state.current.before : null;
      state.channelsDone = index;
      state.current = { channelId, name: channel.name, before };

      try {
        for (;;) {
          if (!(await waitForRoom())) {
            state.status = 'CANCELLED';
            return;
          }
          const page = await channel.messages.fetch({ limit: PAGE_SIZE, ...(before ? { before } : {}) });
          if (page.size === 0) break;

          for (const message of page.values()) {
            state.scanned += 1;
            if (!isHumanGuildMessage(message) || !prepareText(message.content)) continue;
            // Exemptés jamais envoyés : il faut leurs rôles, absents de l'historique.
            if (!config!.analyzeExempt && !message.member) await guild.members.fetch(message.author.id).catch(() => null);
            const job = await buildMessageJob(message, config!);
            if (!job) continue;
            job.trainingOnly = true;
            job.countStats = false;
            let outcome = await enqueueAegisJob(job);
            // File pleine : elle se vide, on attend plutôt que d'abandonner le message.
            for (let retry = 0; outcome === 'dropped' && retry < ENQUEUE_RETRIES; retry += 1) {
              await sleep(2000);
              outcome = await enqueueAegisJob(job);
            }
            if (outcome === 'dropped') throw new Error('La file AegisAI n’accepte plus de messages.');
            state.queued += 1;
          }

          before = page.last()!.id;
          state.current = { channelId, name: channel.name, before };
          await persist();
          if (page.size < PAGE_SIZE) break;
          await sleep(PAGE_DELAY_MS);
        }
      } catch (error) {
        const code = (error as { code?: number })?.code;
        if (typeof code !== 'number' || !UNREADABLE_CODES.has(code)) throw error;
        state.channelsSkipped += 1;
        logger.warn('AegisTraining', `#${channel.name} (${channelId}) illisible, ignoré.`);
      }

      state.doneThrough = channelId;
      state.current = null;
      state.channelsDone = index + 1;
      await persist(true);
    }

    state.status = 'COMPLETED';
    state.completedAt = new Date().toISOString();
    logger.success('AegisTraining', `${guild.name} (${guildId}) : ${state.scanned} message(s) lus, ${state.queued} envoyé(s) en file.`);
  } catch (error) {
    // Les curseurs restent : relancer reprend là où le renvoi s'est arrêté.
    state.status = 'FAILED';
    state.error = publicErrorMessage(error).slice(0, 500);
    logger.error('AegisTraining', `Renvoi en échec (${guildId}) :`, error);
  } finally {
    if (state.status === 'CANCELLED') state.completedAt = new Date().toISOString();
    await persist(true);
    running.delete(guildId);
  }
}

export type StartOutcome = {
  /** Serveurs de ce processus dont le renvoi vient de démarrer ou de reprendre. */
  started: string[];
  /** Serveurs de ce processus dont un renvoi tourne déjà. */
  alreadyRunning: string[];
};

/**
 * Lance le renvoi pour un serveur, ou pour tous ceux de ce processus qui ont
 * accepté l'entraînement. Rend la main tout de suite ; les serveurs sont
 * traités l'un après l'autre en arrière-plan.
 */
export async function startAegisTrainingSync(client: Client, guildId?: string): Promise<StartOutcome> {
  if (!getAegisClient().configured) throw new UserFacingError('La clé AegisAI est absente : rien ne peut être envoyé.');
  if ((await getAegisQueueStats()).backend === 'stopped') throw new UserFacingError('La file AegisAI est arrêtée.');

  const rows = await prisma.aegisConfig.findMany({
    where: { trainingConsent: true, ...(guildId ? ownRow(guildId) : {}) },
    select: { guildId: true, trainingSync: true },
  });
  const outcome: StartOutcome = { started: [], alreadyRunning: [] };
  const queue: { guildId: string; state: TrainingSyncState }[] = [];

  for (const row of rows) {
    if (!client.guilds.cache.has(row.guildId)) continue;
    const previous = readTrainingSync(row.trainingSync);
    // Un renvoi qui écrit encore, ici ou dans un autre processus, ne se double pas.
    const alive = previous && (previous.status === 'IN_PROGRESS' || previous.status === 'PENDING') && !isStale(previous);
    if (running.has(row.guildId) || alive) {
      outcome.alreadyRunning.push(row.guildId);
      continue;
    }
    const state = nextState(previous);
    await prisma.aegisConfig.updateMany({ where: ownRow(row.guildId), data: { trainingSync: state as unknown as Prisma.InputJsonValue } });
    // Réservé dès maintenant : un second clic pendant l'attente de son tour ne le double pas.
    running.add(row.guildId);
    queue.push({ guildId: row.guildId, state });
    outcome.started.push(row.guildId);
  }

  if (queue.length > 0) {
    // Les serveurs en attente de leur tour gardent un état « récent » : sans
    // cela ils passeraient pour interrompus et un nouveau clic les relancerait.
    const waiting = new Set(queue);
    const touch = setInterval(() => {
      for (const item of waiting) {
        item.state.heartbeatAt = new Date().toISOString();
        void prisma.aegisConfig
          .updateMany({ where: ownRow(item.guildId), data: { trainingSync: item.state as unknown as Prisma.InputJsonValue } })
          .catch(() => undefined);
      }
    }, HEARTBEAT_STALE_MS / 4);
    touch.unref?.();

    void (async () => {
      for (const item of queue) {
        waiting.delete(item);
        await runGuild(client, item.guildId, item.state);
      }
    })()
      .catch((error) => logger.error('AegisTraining', 'Renvoi interrompu :', error))
      .finally(() => {
        clearInterval(touch);
        for (const item of queue) running.delete(item.guildId);
      });
  }
  return outcome;
}

export const isAegisTrainingSyncRunning = (guildId: string): boolean => running.has(guildId);
