/**
 * Traitement d'un job de la file AegisAI : note (`/scan`), statistiques,
 * décision de modération et modules dérivés.
 *
 * Une panne d'AegisAI ne laisse pas passer une insulte évidente : la liste de
 * mots bannis du serveur prend le relais et envoie le message en revue (jamais
 * d'action automatique sur ce seul repli).
 */
import type { Client } from 'discord.js';
import { logger } from '../../../utils/logger.js';
import { containsBannedWord, loadBannedWords } from '../bannedWordsService.js';
import { AegisUnavailableError, getAegisClient, type EmotionResult } from './aegisClient.js';
import { getAegisSendConfig, type AegisRuntimeConfig } from './aegisConfig.js';
import { isLate, type AegisJob } from './aegisQueue.js';
import { recordAegisObservation, recordAegisTopics } from './aegisStats.js';
import { chunkText, textFingerprint } from './aegisText.js';
import { ConflictTracker, CooldownGate, HarassmentTracker, TopicWindows, decideToxicity, formatTopicBlock, isDistress, isHeated, type TopicBlock, type TopicMessage } from './aegisSignals.js';
import { handleToxic } from './aegisActions.js';
import { checkLongHarassment, raiseConflict, raiseDistress, raiseHarassment, updateTicketMood } from './aegisModules.js';

let discordClient: Client | null = null;

export function setAegisDiscordClient(client: Client): void {
  discordClient = client;
}

// ── Cache des notes ─────────────────────────────────────────────────────────
// Un raid copie-colle le même texte des centaines de fois : une note suffit.
// La clé porte `save` : un texte noté sans partage n'est pas réputé partagé.

const RESULT_TTL_MS = 10 * 60_000;
const RESULT_MAX = 5000;
const scanCache = new Map<string, { value: Notes; at: number }>();

function cached(key: string): Notes | undefined {
  const hit = scanCache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > RESULT_TTL_MS) {
    scanCache.delete(key);
    return undefined;
  }
  return hit.value;
}

function remember(key: string, value: Notes): void {
  scanCache.set(key, { value, at: Date.now() });
  if (scanCache.size > RESULT_MAX) scanCache.delete(scanCache.keys().next().value!);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Attend la réouverture du circuit plutôt que de perdre le job. */
async function waitForApi(): Promise<void> {
  const api = getAegisClient();
  if (!api.available && api.configured) await sleep(Math.min(api.retryInMs, 30_000));
}

/** Les modèles à interroger ; chacun se coupe indépendamment. */
export type Models = { toxicity: boolean; emotion: boolean };
export type Notes = { toxicity?: number; emotion?: EmotionResult };

const modelsOf = (config: AegisRuntimeConfig): Models => ({ toxicity: config.analyzeToxicity, emotion: config.analyzeEmotions });

async function noteChunk(text: string, save: boolean, models: Models): Promise<Notes> {
  const api = getAegisClient();
  // Les deux modèles d'un coup : `/scan` évite un second appel.
  if (models.toxicity && models.emotion) return api.scan(text, save);
  if (models.toxicity) return api.analyze(text, save);
  return { emotion: await api.emotion(text) };
}

/**
 * Notes d'un texte : la pire toxicité de ses morceaux (le modèle dilue un long
 * texte), l'émotion du premier. On s'arrête dès qu'un morceau franchit le
 * seuil automatique, ou tout de suite sans toxicité à chercher.
 */
export async function scanText(text: string, save: boolean, autoThreshold: number, models: Models): Promise<Notes> {
  if (!models.toxicity && !models.emotion) return {};
  const key = `${Number(save)}${Number(models.toxicity)}${Number(models.emotion)}:${textFingerprint(text)}`;
  const hit = cached(key);
  if (hit) return hit;
  let result: Notes | null = null;
  for (const chunk of chunkText(text)) {
    const note = await noteChunk(chunk, save, models);
    if (!result) result = note;
    else if (note.toxicity !== undefined && note.toxicity > (result.toxicity ?? 0)) result = { toxicity: note.toxicity, emotion: result.emotion };
    if (!models.toxicity || (result.toxicity ?? 0) * 100 >= autoThreshold) break;
  }
  remember(key, result!);
  return result!;
}

// ── Sujets ──────────────────────────────────────────────────────────────────

const TOPIC_PAUSE_MS = 60_000;
const topicCache = new Map<string, string[]>();
let topicsPausedUntil = 0;

/** Sujets d'un texte, ou null si `/topic` ne répond pas (mis en pause une minute). */
export async function classifyTopics(text: string): Promise<string[] | null> {
  const key = textFingerprint(text);
  const hit = topicCache.get(key);
  if (hit) return hit;
  if (Date.now() < topicsPausedUntil) return null;
  try {
    const topics = await getAegisClient().topic(chunkText(text)[0] ?? text);
    topicCache.set(key, topics);
    if (topicCache.size > RESULT_MAX) topicCache.delete(topicCache.keys().next().value!);
    return topics;
  } catch (error) {
    topicsPausedUntil = Date.now() + TOPIC_PAUSE_MS;
    if (!(error instanceof AegisUnavailableError)) logger.warn('AegisAI', 'Sujets indisponibles :', error);
    return null;
  }
}

const topicWindows = new TopicWindows();
let topicSweeper: ReturnType<typeof setInterval> | null = null;

async function recordTopicBlock({ key, messages }: TopicBlock): Promise<void> {
  // Le rattrapage lit du plus récent au plus ancien : on remet dans l'ordre.
  messages.sort((a, b) => a.at - b.at);
  const topics = await classifyTopics(formatTopicBlock(messages));
  if (!topics) return;
  const [guildId, , statsChannelId] = key.split(':');
  recordAegisTopics({
    guildId: guildId!,
    channelId: statsChannelId!,
    at: new Date(messages[0]!.at),
    topics,
    messages: messages.length,
  });
}

function collectTopic(job: AegisJob, message: TopicMessage): void {
  if (!topicSweeper) {
    topicSweeper = setInterval(() => {
      for (const block of topicWindows.sweep(Date.now())) void recordTopicBlock(block);
    }, 60_000);
    topicSweeper.unref?.();
  }
  // Un fil a sa propre conversation, comptée sur son salon parent. L'historique
  // a ses blocs à part, pour ne pas se mêler au direct.
  const key = `${job.guildId}:${job.channelId}:${job.statsChannelId}${job.history ? ':h' : ''}`;
  for (const block of topicWindows.push(key, message)) void recordTopicBlock(block);
}

// ── Modules ─────────────────────────────────────────────────────────────────

const conflicts = new ConflictTracker();
const harassment = new HarassmentTracker();
const distressGate = new CooldownGate();

async function runModules(job: AegisJob, config: AegisRuntimeConfig, toxicity: number | undefined, emotion: EmotionResult | undefined): Promise<void> {
  const client = discordClient;
  const guild = client?.guilds.cache.get(job.guildId);
  if (!client || !guild) return;
  const now = Date.now();
  const toxicEnough = toxicity !== undefined && toxicity * 100 >= config.reviewThreshold;

  if (config.harassmentEnabled && toxicEnough && job.targetUserId && job.targetUserId !== job.authorId) {
    const outcome = harassment.record(`${job.guildId}:${job.authorId}>${job.targetUserId}`, now, {
      windowMs: config.harassmentWindowMin * 60_000,
      threshold: config.harassmentThreshold,
    });
    if (outcome.triggered) await raiseHarassment(client, guild, job, config, outcome.count);
    else await checkLongHarassment(guild, job, config);
  }

  if (config.conflictEnabled && isHeated(toxicity, emotion, config.reviewThreshold)) {
    const outcome = conflicts.record(`${job.guildId}:${job.channelId}`, job.authorId, now, {
      windowMs: config.conflictWindowSec * 1000,
      threshold: config.conflictMessageThreshold,
      cooldownMs: config.conflictDurationMin * 60_000,
    });
    if (outcome.triggered) await raiseConflict(client, guild, job, config, outcome.authors, outcome.count);
  }

  const distress = isDistress(emotion, toxicity, config);
  if (config.distressEnabled && distress && emotion) {
    if (distressGate.tryPass(`${job.guildId}:${job.authorId}`, now, config.distressCooldownHours * 3_600_000)) {
      await raiseDistress(guild, job, config, emotion, toxicity);
    }
  }

  if (config.analyzeTickets) await updateTicketMood(job, config, emotion, toxicity, distress);
}

// ── Traitement ──────────────────────────────────────────────────────────────

const EXEMPT_NOTE = "Membre exempté (administrateur, rôle ou salon exempté) : pas d'action automatique, à toi de trancher.";

/** Statistiques et sujets d'un message noté, à la date de sa mise en file. */
function recordStats(job: AegisJob, config: AegisRuntimeConfig, toxicity: number | undefined, emotion: EmotionResult | undefined): void {
  if (!job.countStats || job.source !== 'MESSAGE') return;
  if (toxicity !== undefined || emotion) {
    recordAegisObservation({
      guildId: job.guildId,
      channelId: job.statsChannelId,
      userId: job.authorId,
      at: new Date(job.enqueuedAt),
      toxicity,
      emotion: emotion?.label,
      reviewThreshold: config.reviewThreshold,
      autoThreshold: config.autoThreshold,
    });
  }
  if (!config.analyzeTopics) return;
  collectTopic(job, { authorId: job.authorId, text: job.text, at: job.enqueuedAt, seen: Date.now() });
}

export async function processAegisJob(job: AegisJob): Promise<void> {
  const config = await getAegisSendConfig(job.guildId);
  if (!config) return;
  const api = getAegisClient();
  if (!api.configured) return;
  await waitForApi();

  // Le consentement a pu être retiré depuis la mise en file. Pas de capture
  // d'erreur : un échec doit relancer le job (nouvelle tentative de la file),
  // l'historique n'a pas d'autre chance de repartir.
  if (job.trainingOnly) {
    if (config.trainingConsent === true) await scanText(job.text, true, config.autoThreshold, { toxicity: true, emotion: false });
    return;
  }

  // Module éteint, partage accepté : le texte part pour l'entraînement seul,
  // sans statistiques ni modération.
  if (!config.enabled) {
    await scanText(job.text, true, config.autoThreshold, { toxicity: true, emotion: false }).catch((error) => {
      if (!(error instanceof AegisUnavailableError)) logger.warn('AegisAI', `Message non partagé (${job.guildId}) :`, error);
    });
    return;
  }

  // Message d'avant : un échec relance le job, et rien d'autre que les comptes.
  if (job.history) {
    const past = await scanText(job.text, config.trainingConsent === true, config.autoThreshold, modelsOf(config));
    recordStats(job, config, past.toxicity, past.emotion);
    return;
  }

  let scan: Notes = {};
  let fallbackHit = false;
  try {
    // L'émotion ne sert qu'aux messages : inutile de la demander pour un pseudo ou une édition.
    scan = await scanText(job.text, config.trainingConsent === true, config.autoThreshold, { ...modelsOf(config), ...(job.source === 'MESSAGE' ? {} : { emotion: false }) });
  } catch (error) {
    const words = await loadBannedWords(job.guildId).catch(() => [] as string[]);
    fallbackHit = config.analyzeToxicity && containsBannedWord(job.text, words);
    if (!(error instanceof AegisUnavailableError)) logger.warn('AegisAI', `Message non noté (${job.guildId}) :`, error);
  }
  const toxicity = scan.toxicity;
  // L'émotion d'une édition ou d'un pseudo ne dit rien du climat du salon.
  const emotion = job.source === 'MESSAGE' ? scan.emotion : undefined;

  recordStats(job, config, toxicity, emotion);

  const client = discordClient;
  const guild = client?.guilds.cache.get(job.guildId);
  if (!client || !guild) return;

  if (toxicity !== undefined || fallbackHit) {
    const late = isLate(job);
    const decision = toxicity !== undefined ? decideToxicity(toxicity, config, late, job.exempt) : 'review';
    if (decision !== 'none') {
      const wouldAct = toxicity !== undefined && decideToxicity(toxicity, config, false) === 'auto';
      await handleToxic({
        client,
        guild,
        job,
        config,
        toxicity: toxicity ?? null,
        emotion,
        late,
        decision,
        note: job.exempt && wouldAct ? EXEMPT_NOTE : undefined,
      });
    }
  }

  // Même raison que dans handleToxic : un échec ici ne doit pas rejouer la sanction.
  if (job.source === 'MESSAGE') {
    await runModules(job, config, toxicity, emotion).catch((error) => logger.warn('AegisAI', `Modules dérivés en échec (${job.guildId}) :`, error));
  }
}
