/**
 * wordStatsBackfillService.ts
 *
 * Reconstruit les stats de mots à partir des messages DÉJÀ journalisés
 * (message_logs), au lieu d'attendre que le tracker live accumule des données.
 *
 * Évite le double comptage : le backfill ne traite que les messages antérieurs
 * à son instant de départ (`cutoff`), le tracker live ne traite que ceux qui
 * arrivent après l'activation. Les deux ensembles sont disjoints, et comme les
 * compteurs sont incrémentaux, ils peuvent viser le même jour sans conflit.
 *
 * Reprise : compteurs et curseur sont écrits dans la même transaction. Un arrêt
 * reprend au dernier lot écrit, sans rien recompter ni sauter.
 *
 * Sur `force`, les stats existantes du serveur sont d'abord effacées pour
 * repartir d'une base propre plutôt que de s'additionner à elles-mêmes.
 */

import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { Client } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { writeBulk, type BulkRow } from './analyticsBulkFlush.js';
import { tokenize, WORD_TARGET } from './wordStatsService.js';
import { publicErrorMessage } from '../../utils/publicError.js';

const BATCH_SIZE = 2000;
/** Nombre de messages traités avant d'écrire les compteurs accumulés. */
const FLUSH_EVERY = 6000;
const RESUME_DELAY_MS = 2 * 60_000;

export interface WordStatsBackfillStatus {
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'SKIPPED';
  error?: string | null;
  processedMessages?: number;
  totalMessages?: number;
  indexedWords?: number;
  startedAt?: string;
  completedAt?: string;
  /** Frontière avec le suivi en direct, gardée d'une reprise à l'autre. */
  cutoff?: string;
  /** Dernier message dont les mots sont écrits. */
  cursor?: string | null;
  /** Une seule passe avance : celle qui a posé son identifiant en dernier. */
  runId?: string;
}

/** Indexations de ce processus. Un `IN_PROGRESS` en base sans entrée ici a été coupé par un arrêt. */
const running = new Set<string>();

async function setStatus(guildId: string, status: WordStatsBackfillStatus): Promise<void> {
  await prisma.guild.update({ where: { id: guildId }, data: { wordStatsBackfillStatus: status as unknown as Prisma.InputJsonValue } });
}

export async function getBackfillStatus(guildId: string): Promise<WordStatsBackfillStatus> {
  const guild = await prisma.guild.findUnique({
    where: { id: guildId },
    select: { wordStatsBackfillStatus: true },
  });
  return (guild?.wordStatsBackfillStatus as WordStatsBackfillStatus | null) ?? { status: 'NOT_STARTED' };
}

/**
 * Lance l'indexation en arrière-plan. Retourne immédiatement.
 * Ne fait rien si elle tourne déjà ou est terminée (sauf `force`) ; coupée ou
 * échouée, elle reprend où elle en était.
 */
export async function startWordStatsBackfill(guildId: string, force = false, cutoff = new Date()): Promise<void> {
  if (running.has(guildId)) return;
  running.add(guildId);
  let launched = false;
  try {
    const guild = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { analyticsEnabled: true, wordStatsEnabled: true, messageLoggingEnabled: true, wordStatsBackfillStatus: true },
    });

    if (!guild?.analyticsEnabled || !guild.wordStatsEnabled) return;

    const previous = guild.wordStatsBackfillStatus as WordStatsBackfillStatus | null;
    if (!force && previous?.status === 'COMPLETED') return;

    // Sans journalisation, il n'y a aucun historique à exploiter : le tracker live
    // alimentera les stats à partir de maintenant.
    if (!guild.messageLoggingEnabled) {
      await setStatus(guildId, {
        status: 'SKIPPED',
        error: "La journalisation des messages est désactivée : aucun historique à indexer.",
        completedAt: new Date().toISOString(),
      });
      return;
    }

    const interrupted = !force && (previous?.status === 'IN_PROGRESS' || previous?.status === 'FAILED') ? previous : null;
    const progress: WordStatsBackfillStatus = {
      status: 'IN_PROGRESS',
      processedMessages: 0,
      startedAt: new Date().toISOString(),
      cutoff: cutoff.toISOString(),
      ...(interrupted?.cutoff ? { ...interrupted, status: 'IN_PROGRESS', error: null, completedAt: undefined } : {}),
      runId: randomUUID(),
    };
    await setStatus(guildId, progress);

    // Coupée avant que le curseur n'existe : on ignore ce qui est écrit, donc on repart de zéro.
    const purge = force || Boolean(interrupted && !interrupted.cutoff);
    launched = true;
    void runBackfill(guildId, progress, purge)
      .catch(async (err) => {
        logger.error('WordStatsBackfill', `Échec de l'indexation pour ${guildId}:`, err);
        await saveProgress(guildId, {
          ...progress,
          status: 'FAILED',
          error: publicErrorMessage(err).slice(0, 500),
          completedAt: new Date().toISOString(),
        }).catch((e) => logger.warn('WordStatsBackfill', `Statut non enregistré pour ${guildId}:`, e));
      })
      .finally(() => running.delete(guildId));
  } finally {
    if (!launched) running.delete(guildId);
  }
}

/** Faux si une autre passe a pris la suite : celle-ci doit s'arrêter. */
async function saveProgress(
  guildId: string,
  progress: WordStatsBackfillStatus,
  db: Pick<typeof prisma, 'guild'> = prisma,
): Promise<boolean> {
  const { count } = await db.guild.updateMany({
    where: { id: guildId, wordStatsBackfillStatus: { path: ['runId'], equals: progress.runId } },
    data: { wordStatsBackfillStatus: progress as unknown as Prisma.InputJsonValue },
  });
  return count > 0;
}

/** Avance `progress` au fil des lots écrits : après un échec, il dit où reprendre. */
async function runBackfill(guildId: string, progress: WordStatsBackfillStatus, purge: boolean): Promise<void> {
  if (purge) {
    // Repartir de zéro, sinon l'indexation s'additionnerait aux compteurs existants.
    await prisma.guildWordStat.deleteMany({ where: { guildId } });
  }

  // Frontière avec le tracker live : lui gère tout ce qui arrive à partir d'ici.
  const where = { guildId, isBot: false, createdAt: { lt: new Date(progress.cutoff!) }, content: { not: '' } };
  const totalMessages = await prisma.messageLog.count({ where });

  logger.info('WordStatsBackfill', `Indexation de ${totalMessages} message(s) pour ${guildId}${progress.cursor ? ' (reprise)' : ''}.`);

  let buffer = new Map<string, Map<string, number>>();
  let cursor = progress.cursor ?? null;
  let processed = progress.processedMessages ?? 0;
  let sinceFlush = 0;

  for (;;) {
    const batch: Array<{ id: string; content: string; createdAt: Date }> = await prisma.messageLog.findMany({
      where: { ...where, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, content: true, createdAt: true },
      // Curseur sur l'id : ordre total stable, insensible aux insertions concurrentes.
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
    });

    for (const msg of batch) {
      const words = tokenize(msg.content);
      if (words.length === 0) continue;

      const dateKey = msg.createdAt.toISOString().slice(0, 10);
      let dayBuffer = buffer.get(dateKey);
      if (!dayBuffer) {
        dayBuffer = new Map();
        buffer.set(dateKey, dayBuffer);
      }
      for (const word of words) {
        dayBuffer.set(word, (dayBuffer.get(word) ?? 0) + 1);
      }
    }

    cursor = batch.at(-1)?.id ?? cursor;
    processed += batch.length;
    sinceFlush += batch.length;
    const last = batch.length < BATCH_SIZE;
    if (!last && sinceFlush < FLUSH_EVERY) continue;

    const rows: BulkRow[] = [...buffer].flatMap(([dateKey, words]) =>
      [...words].map(([word, count]) => ({ keys: [guildId, dateKey, word], counters: { count } })));
    const next: WordStatsBackfillStatus = {
      ...progress,
      status: last ? 'COMPLETED' : 'IN_PROGRESS',
      processedMessages: processed,
      totalMessages,
      indexedWords: (progress.indexedWords ?? 0) + rows.length,
      cursor,
      ...(last ? { completedAt: new Date().toISOString() } : {}),
    };
    // Le statut d'abord : la ligne du serveur verrouillée, une autre passe attend ou s'arrête.
    const mine = await prisma.$transaction(async (tx) => {
      if (!await saveProgress(guildId, next, tx)) return false;
      await writeBulk(tx, WORD_TARGET, rows);
      return true;
    }, { timeout: 60_000 });
    if (!mine) return;

    Object.assign(progress, next);
    buffer = new Map();
    sinceFlush = 0;
    if (last) break;
  }

  logger.success(
    'WordStatsBackfill',
    `Indexation terminée pour ${guildId} : ${processed} message(s), ${progress.indexedWords} entrée(s) de mots.`,
  );
}

/** Reprend, peu après le démarrage, les indexations qu'un arrêt a coupées. */
export function scheduleWordStatsResume(client: Client): void {
  setTimeout(() => {
    void (async () => {
      const guilds = await prisma.guild.findMany({
        where: {
          id: { in: [...client.guilds.cache.keys()] },
          wordStatsBackfillStatus: { path: ['status'], equals: 'IN_PROGRESS' },
        },
        select: { id: true },
      });
      for (const { id } of guilds) await startWordStatsBackfill(id);
    })().catch((err) => logger.error('WordStatsBackfill', 'Reprise des indexations impossible :', err));
  }, RESUME_DELAY_MS);
}

/**
 * Reconstruit `mentionedUserIds` sur les messages déjà journalisés en parsant
 * leur contenu. Rend l'analyse sociale (mentions reçues) exploitable sur
 * l'historique, au lieu de ne compter que les nouveaux messages.
 *
 * `repliedToAuthorId` n'est pas récupérable : l'information n'est pas dans le
 * contenu du message, seuls les nouveaux messages la porteront.
 */
export async function backfillMessageMentions(guildId: string): Promise<number> {
  const PAGE = 5000;
  let totalUpdated = 0;
  let cursor: string | null = null;

  // Curseur explicite plutôt qu'un WHERE auto-réducteur : les messages ne
  // contenant que des mentions de rôle (<@&id>) ne matchent pas la regex et
  // gardent un tableau vide. Sans curseur, ils seraient resélectionnés en
  // boucle et masqueraient les lignes restantes à traiter.
  for (;;) {
    const rows: Array<{ id: string }> = await prisma.messageLog.findMany({
      where: {
        guildId,
        content: { contains: '<@' },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: PAGE,
    });

    if (rows.length === 0) break;

    const ids = rows.map((r) => r.id);
    totalUpdated += await prisma.$executeRaw`
      UPDATE "message_logs" m
      SET "mentionedUserIds" = sub.ids
      FROM (
        SELECT id,
               ARRAY(SELECT DISTINCT (regexp_matches(content, '<@!?(\d+)>', 'g'))[1]) AS ids
        FROM "message_logs"
        WHERE id = ANY(${ids})
      ) sub
      WHERE m.id = sub.id
        AND cardinality(sub.ids) > 0
        AND cardinality(m."mentionedUserIds") = 0
    `;

    cursor = ids[ids.length - 1];
    if (rows.length < PAGE) break;
  }

  if (totalUpdated > 0) {
    logger.info('WordStatsBackfill', `${totalUpdated} message(s) enrichi(s) de leurs mentions pour ${guildId}.`);
  }
  return totalUpdated;
}
