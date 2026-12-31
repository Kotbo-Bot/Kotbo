import { isModulePaused } from '@kotbo/contracts';
import { MEMBER_DAYS_TRIGGERS, isMemberDaysTrigger, readMemberDays, cronMatches, hasBlockingIssue, pausedModuleIssues, readTriggerChannelFilter, readTriggerRoleFilter, readTriggerThreshold, validateGraph, getNodeDef, wallClockMinuteKey, FUN_GAME_LABELS, SANCTION_TYPE_LABELS, STARBOARD_REMOVAL_LABELS, BAN_APPEAL_DECISION_LABELS, SUGGESTION_STATUS_LABELS, CHANNEL_HEALTH_STATUS_LABELS, FISH_RARITY_LABELS, DROP_REWARD_LABELS, TASK_PRIORITY_LABELS, type WorkflowGraph } from '@kotbo/shared';
import { currentCascadeDepth, runWithCascadeDepth } from '@kotbo/core';
import { ChannelType, type Client, type Guild } from 'discord.js';
import type { Prisma } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { cache } from '../../../utils/cache.js';
import { resolveGuildTimezone } from '../../../utils/timezone.js';
import { isModuleEnabled } from '../../core/moduleGate.js';
import { lookupNetworkLink, primaryGuilds, resolveDataGuild } from '../../network/networkScope.js';
import { checkActionAhead, createWorkflowEffects, toChannelValue, toMemberValue, toMessageValue, toRoleValue } from './effects.js';
import { fixedEntityInputs } from './staticChecks.js';
import { failureAlertFor, failureAlertLink } from './failureAlert.js';
import { claimCooldown, pruneExpiredCooldowns } from './workflowStore.js';
import { crossingRange, nextSweptUntil } from './memberDays.js';
import { createDryRunEffects, dryRunWorkflow, resolveTestPlan, sampleTriggerOutputs, type DryRunResult, type DryRunSample } from './dryRun.js';
import { RUN_INFO_KEY, runWorkflow, type ExecutionOutcome, type ExecutionState, type StepRecord } from './engine.js';
import { matchesTriggerChannelFilter } from './channelFilter.js';
import { matchesTriggerRoleFilter } from './roleFilter.js';
import { matchesTriggerReactionFilter } from './reactionFilter.js';
import { matchesTriggerButtonFilter } from './buttonFilter.js';
import { matchesTriggerThreshold } from './thresholdFilter.js';
import { UserFacingError } from '../../../utils/userFacingError.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';

/**
 * Orchestration des workflows : déclenchement depuis le bus d'événements,
 * persistance des exécutions et reprise de celles suspendues par un « Attendre ».
 */

/** Au-delà, on cesse de conserver le détail pas-à-pas d'une exécution. */
const MAX_STEPS_PERSISTED = 200;

/**
 * Nombre d'automatisations qu'une seule action de départ peut enchaîner.
 *
 * Une action à effet de bord publie ses propres événements - exclure un membre
 * publie `sanction:applied`, ouvrir un ticket publie `ticket:created` - et rien
 * n'empêche le workflow déclenché de reproduire l'action qui l'a réveillé. Sans
 * borne, « quand une sanction est appliquée, exclure le membre » se relance
 * indéfiniment.
 *
 * Le chaînage reste permis parce qu'il est légitime : un workflow qui en
 * déclenche un autre est une composition, pas une erreur. C'est sa répétition
 * sans fin qu'on coupe.
 */
const MAX_CASCADE_DEPTH = 3;

/**
 * Court volontairement : l'invalidation explicite ne touche que le cache
 * mémoire du processus qui écrit. En mode distribué (`EVENTBUS_DISTRIBUTED`),
 * le processus qui traite les événements garde sa copie jusqu'à expiration, et
 * cette borne fixe le délai maximal avant qu'un workflow fraîchement activé
 * ne parte.
 */
const TRIGGER_EVENTS_TTL_SECONDS = 60;

/**
 * Préfixe `guild:` : `cache.invalidateGuild` balaie la clé avec le reste. La clé
 * est celle du serveur qui range les automatisations : tout un réseau partage
 * la même liste, et une modification faite depuis l'un la périme pour tous.
 */
async function triggerEventsKey(guildId: string): Promise<string> {
  const dataGuildId = await resolveDataGuild(guildId, 'Workflow', (id) => lookupNetworkLink(prisma, id));
  return `guild:${dataGuildId}:workflow-trigger-events`;
}

async function invalidateTriggerEvents(guildId: string): Promise<void> {
  await cache.delete(await triggerEventsKey(guildId)).catch(() => null);
}

/**
 * Événements pour lesquels le serveur a au moins un workflow actif.
 *
 * `dispatchEvent` est appelée à chaque message, chaque réaction et chaque
 * arrivée : sans cette liste, un serveur sans le moindre workflow paierait une
 * requête SQL par message. La liste tient dans le cache mémoire de premier
 * niveau, et toute écriture sur un workflow la périme.
 */
async function activeTriggerEvents(guildId: string): Promise<string[]> {
  const key = await triggerEventsKey(guildId);

  const cached = await cache.get<string[]>(key);
  if (cached) return cached;

  const rows = await prisma.workflow.findMany({
    where: { guildId, enabled: true },
    select: { triggerEvent: true },
    distinct: ['triggerEvent'],
  });

  const events = rows.map((row) => row.triggerEvent);
  await cache.set(key, events, TRIGGER_EVENTS_TTL_SECONDS);
  return events;
}

// ============================================================================
// ENREGISTREMENT
// ============================================================================

export interface SaveWorkflowInput {
  name: string;
  description?: string | null;
  enabled?: boolean;
  graph: WorkflowGraph;
}

export class WorkflowValidationError extends UserFacingError {
  constructor(public readonly issues: { code: string; message: string }[]) {
    super(issues.map((i) => i.message).join(' '));
    this.name = 'WorkflowValidationError';
  }
}

/**
 * Le type et l'événement du déclencheur sont extraits du graphe et stockés à
 * plat : c'est ce qui permet de retrouver en une requête indexée les workflows
 * concernés par un événement, sans désérialiser tous les graphes du serveur.
 */
function extractTrigger(graph: WorkflowGraph): { triggerType: string; triggerEvent: string } {
  const trigger = graph.nodes.find((node) => getNodeDef(node.type)?.category === 'trigger');
  const def = trigger ? getNodeDef(trigger.type) : undefined;
  if (!trigger || !def?.event) {
    throw new WorkflowValidationError([{ code: 'NO_TRIGGER', message: 'Le workflow n\'a aucun déclencheur.' }]);
  }
  return { triggerType: trigger.type, triggerEvent: def.event };
}

function assertValid(graph: WorkflowGraph): void {
  const issues = [...validateGraph(graph), ...pausedModuleIssues(graph, isModulePaused)];
  if (hasBlockingIssue(issues)) {
    throw new WorkflowValidationError(issues.filter((i) => i.severity === 'error'));
  }
}

export async function createWorkflow(guildId: string, input: SaveWorkflowInput, createdById: string) {
  assertValid(input.graph);
  const { triggerType, triggerEvent } = extractTrigger(input.graph);

  const workflow = await prisma.workflow.create({
    data: {
      guildId,
      name: input.name.trim().slice(0, 100) || 'Workflow',
      description: input.description?.slice(0, 500) ?? null,
      enabled: input.enabled ?? false,
      triggerType,
      triggerEvent,
      graph: input.graph as never,
      createdById,
    },
  });

  await invalidateTriggerEvents(guildId);
  return workflow;
}

export async function updateWorkflow(guildId: string, id: string, input: SaveWorkflowInput) {
  assertValid(input.graph);
  const { triggerType, triggerEvent } = extractTrigger(input.graph);

  const { count } = await prisma.workflow.updateMany({
    where: { id, guildId },
    data: {
      name: input.name.trim().slice(0, 100) || 'Workflow',
      description: input.description?.slice(0, 500) ?? null,
      enabled: input.enabled ?? false,
      triggerType,
      triggerEvent,
      graph: input.graph as never,
    },
  });

  if (count === 0) return null;

  if (!input.enabled) await forgetSweep(id);
  await invalidateTriggerEvents(guildId);
  return prisma.workflow.findUnique({ where: { id } });
}

/**
 * Oublie où en était le balayage d'ancienneté ou d'inactivité.
 *
 * Appelé à la désactivation : réactivée des mois plus tard, l'automatisation
 * lancerait sinon d'un coup tous les membres passés par le seuil entre-temps.
 * Elle repart comme à sa première activation.
 */
async function forgetSweep(workflowId: string): Promise<void> {
  await prisma.workflowSweep.deleteMany({ where: { workflowId } });
}

// ── Essai à blanc ─────────────────────────────────────────────────────────────

/**
 * `last` rejoue l'événement de la dernière exécution, quand elle porte le même
 * déclencheur que le brouillon ; sinon, ou à défaut d'exécution, on retombe sur
 * un événement d'exemple. La réponse dit lequel a servi.
 */
export type WorkflowTestSource = 'sample' | 'last';

export interface WorkflowTestInput {
  graph: WorkflowGraph;
  workflowId?: string | null;
  /** Membre qui lance l'essai : il joue le membre de l'événement, faute d'un autre choisi. */
  userId: string;
  /** Membre choisi pour jouer l'événement (un nouveau venu, un membre sans rôle). */
  memberId?: string | null;
  source: WorkflowTestSource;
}

async function buildDryRunSample(
  guild: Guild,
  graph: WorkflowGraph,
  userId: string,
  memberChosen: boolean,
): Promise<DryRunSample> {
  const member = guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null);
  if (!member && memberChosen) throw new UserFacingError("Ce membre n'est plus sur le serveur.");

  const filteredChannel = readTriggerChannelFilter(graph)
    .map((id) => guild.channels.cache.get(id))
    .find((channel) => channel && 'name' in channel);
  const channel = filteredChannel
    ?? guild.systemChannel
    ?? guild.channels.cache.find((entry) => entry.isTextBased() && !entry.isThread());

  const role = readTriggerRoleFilter(graph).map((id) => guild.roles.cache.get(id)).find(Boolean)
    ?? guild.roles.cache.find((entry) => entry.id !== guild.id);

  return {
    member: member ? toMemberValue(member) : null,
    channel: channel && 'name' in channel ? toChannelValue(channel) : null,
    role: role ? toRoleValue(role) : null,
    message: toMessageValue({ id: '0', content: "Message d'essai", channelId: channel?.id ?? '', authorId: userId }),
  };
}

async function lastTriggerOutputs(
  guildId: string,
  workflowId: string,
  triggerType: string,
): Promise<Record<string, unknown> | null> {
  const workflow = await prisma.workflow.findFirst({ where: { id: workflowId, guildId }, select: { triggerType: true } });
  if (workflow?.triggerType !== triggerType) return null;

  const execution = await prisma.workflowExecution.findFirst({
    where: { workflowId, guildId },
    orderBy: { startedAt: 'desc' },
    select: { context: true },
  });
  const outputs = (execution?.context as { triggerOutputs?: unknown } | null)?.triggerOutputs;
  return outputs && typeof outputs === 'object' ? { ...(outputs as Record<string, unknown>) } : null;
}

export async function testWorkflow(
  guild: Guild,
  input: WorkflowTestInput,
): Promise<DryRunResult & { source: WorkflowTestSource }> {
  assertValid(input.graph);
  const { triggerType } = extractTrigger(input.graph);
  const plan = resolveTestPlan(input);
  const sample = await buildDryRunSample(guild, input.graph, plan.memberId, plan.chosen);

  const replayed = plan.source === 'last' && input.workflowId
    ? await lastTriggerOutputs(guild.id, input.workflowId, triggerType)
    : null;
  const triggerOutputs = replayed ?? sampleTriggerOutputs(triggerType, sample);

  if (input.graph.nodes.some((node) => node.type === 'RunInfo') && !triggerOutputs[RUN_INFO_KEY]) {
    triggerOutputs[RUN_INFO_KEY] = { memberToday: 1, memberThisHour: 1 };
  }

  const result = await dryRunWorkflow({
    graph: input.graph,
    effects: createDryRunEffects(createWorkflowEffects(guild), sample),
    triggerOutputs,
  });
  return { ...result, source: replayed ? 'last' : 'sample' };
}

/** Étape que le bot ne pourra pas faire, signalée à l'enregistrement. */
export interface WorkflowWarning {
  nodeId: string;
  message: string;
}

/**
 * Ce que le bot ne pourra pas faire, vérifiable dès l'enregistrement : module
 * éteint, permission manquante dans un salon choisi, rôle hors de sa portée,
 * salon ou rôle supprimé. Ce qui dépend du déclencheur attend l'exécution.
 *
 * Un avertissement, pas un refus : la permission peut être donnée ensuite, et
 * le module activé après coup.
 */
export async function collectSaveWarnings(guild: Guild, graph: WorkflowGraph): Promise<WorkflowWarning[]> {
  const effects = createWorkflowEffects(guild);
  const warnings: WorkflowWarning[] = [];

  for (const node of graph.nodes) {
    const def = getNodeDef(node.type);
    if (def?.category !== 'action') continue;

    const inputs: Record<string, unknown> = {};
    let missing = false;
    for (const [port, entity] of Object.entries(fixedEntityInputs(graph, node.id))) {
      const value = entity.kind === 'channel' ? await effects.getChannel(entity.id) : await effects.getRole(entity.id);
      if (value) {
        inputs[port] = value;
        continue;
      }
      missing = true;
      warnings.push({
        nodeId: node.id,
        message: `${def.label} : ${entity.kind === 'channel' ? 'le salon choisi' : 'le rôle choisi'} n'existe plus`,
      });
    }
    if (missing) continue;

    try {
      await checkActionAhead(guild, node.type, inputs);
    } catch (error) {
      // Seules les raisons rédigées pour l'utilisateur deviennent des
      // avertissements ; une panne de Discord ne dit rien de l'automatisation.
      if (error instanceof UserFacingError) warnings.push({ nodeId: node.id, message: error.message });
      else logger.debug('Workflow', 'Vérification à l\'enregistrement impossible :', error);
    }
  }
  return warnings;
}

export async function deleteWorkflow(guildId: string, id: string): Promise<boolean> {
  const { count } = await prisma.workflow.deleteMany({ where: { id, guildId } });
  if (count > 0) await invalidateTriggerEvents(guildId);
  return count > 0;
}

/**
 * Bascule l'état d'un workflow. Passe par le service plutôt que par une écriture
 * directe depuis la route : c'est ce qui garantit que la liste des événements
 * actifs est périmée en même temps.
 */
export async function setWorkflowEnabled(guildId: string, id: string, enabled: boolean): Promise<boolean> {
  const { count } = await prisma.workflow.updateMany({ where: { id, guildId }, data: { enabled } });
  if (count > 0 && !enabled) await forgetSweep(id);
  if (count > 0) await invalidateTriggerEvents(guildId);
  return count > 0;
}

export async function listWorkflows(guildId: string) {
  return prisma.workflow.findMany({
    where: { guildId },
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true, name: true, description: true, enabled: true,
      triggerType: true, triggerEvent: true,
      runCount: true, successCount: true, failureCount: true,
      lastRunAt: true, lastError: true, updatedAt: true,
    },
  });
}

export async function getWorkflow(guildId: string, id: string) {
  return prisma.workflow.findFirst({ where: { id, guildId } });
}

// ============================================================================
// DÉCLENCHEMENT
// ============================================================================

const AEGIS_CATEGORY_LABELS: Record<string, (locale: BotLocale) => string> = {
  TOXIC: (locale) => m.y1_workflow_aegis_toxic({}, { locale }),
  HARASSMENT: (locale) => m.y1_workflow_aegis_harassment({}, { locale }),
  CONFLICT: (locale) => m.y1_workflow_aegis_conflict({}, { locale }),
  DISTRESS: (locale) => m.y1_workflow_aegis_distress({}, { locale }),
};

function sanctionTypeLabel(type: string): string {
  return Object.hasOwn(SANCTION_TYPE_LABELS, type) ? SANCTION_TYPE_LABELS[type] : type;
}

/** Libellé en clair d'un code d'événement, le code lui-même s'il est inconnu. */
function labelOf(labels: Record<string, string>, code: unknown): string {
  const key = String(code ?? '');
  return Object.hasOwn(labels, key) ? labels[key] : key;
}

/**
 * Post de forum : tags choisis à la création, en clair. Un fil ordinaire n'en a
 * pas. Le forum parent garde la liste des tags disponibles.
 */
function forumPostOf(guild: Guild, threadId: unknown): { tags: string; isForumPost: boolean } {
  const thread = typeof threadId === 'string' ? guild.channels.cache.get(threadId) : undefined;
  const parent = thread?.isThread() ? thread.parent : null;
  if (!thread?.isThread() || parent?.type !== ChannelType.GuildForum) return { tags: '', isForumPost: false };
  const names = new Map(parent.availableTags.map((tag) => [tag.id, tag.name]));
  const tags = thread.appliedTags.map((id) => names.get(id)).filter((name): name is string => Boolean(name));
  return { tags: tags.join(', '), isForumPost: true };
}

/**
 * Traduit le payload d'un événement du bus en valeurs typées exposées par les
 * ports du nœud déclencheur.
 *
 * Retourne `null` quand l'événement ne peut pas être exploité (membre parti
 * entre-temps, salon supprimé) : le workflow n'est alors pas lancé.
 */
export async function buildTriggerOutputs(
  guild: Guild,
  triggerType: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const memberOf = async (userId: unknown) => {
    if (typeof userId !== 'string') return null;
    const member = guild.members.cache.get(userId) ?? await guild.members.fetch(userId).catch(() => null);
    return member ? toMemberValue(member) : null;
  };

  const channelOf = (channelId: unknown) => {
    if (typeof channelId !== 'string') return null;
    const channel = guild.channels.cache.get(channelId);
    return channel && 'name' in channel ? toChannelValue(channel) : null;
  };

  const roleOf = (roleId: unknown) => {
    if (typeof roleId !== 'string') return null;
    const role = guild.roles.cache.get(roleId);
    return role ? toRoleValue(role) : null;
  };

  // Discord n'envoie avec une réaction que les identifiants du message : son
  // texte et son auteur viennent du cache, ou d'une lecture. Un message
  // devenu illisible garde son identifiant, qui suffit à y répondre ou à le
  // comparer.
  const reactedMessageOf = async (channelId: unknown, messageId: unknown) => {
    const id = String(messageId ?? '');
    const fallback = toMessageValue({ id, content: '', channelId: String(channelId ?? ''), authorId: '' });
    if (typeof channelId !== 'string' || !id) return fallback;
    const channel = guild.channels.cache.get(channelId);
    if (!channel || !('messages' in channel)) return fallback;
    const cached = channel.messages.cache.get(id);
    const message = cached && !cached.partial ? cached : await channel.messages.fetch(id).catch(() => null);
    return message
      ? toMessageValue({ id, content: message.content, channelId, authorId: message.author.id, attachmentCount: message.attachments?.size })
      : fallback;
  };

  // Un ticket se ferme ou se note souvent après le départ de son auteur, et un
  // membre expulsé ou banni a déjà quitté le serveur quand la sanction est
  // annoncée : on reconstitue alors le minimum, comme pour un départ.
  const memberOrDeparted = async (userId: unknown, userTag: unknown) => {
    const member = await memberOf(userId);
    if (member) return member;
    const tag = String(userTag || userId || '');
    return {
      kind: 'Member', id: String(userId ?? ''), tag, displayName: tag, isBot: false,
      roleIds: [], accountCreatedAt: null, joinedAt: null,
    };
  };

  switch (triggerType) {
    case 'OnMemberJoin':
    case 'OnMemberLeave': {
      const member = await memberOf(payload.userId);
      // À la sortie d'un membre, Discord ne le résout plus : on reconstitue le
      // minimum exploitable à partir du payload.
      if (!member && triggerType === 'OnMemberLeave') {
        return {
          member: {
            kind: 'Member', id: String(payload.userId ?? ''), tag: String(payload.userTag ?? ''),
            displayName: String(payload.userTag ?? ''), isBot: Boolean(payload.isBot),
            roleIds: [], accountCreatedAt: null, joinedAt: null,
          },
        };
      }
      return member ? { member } : null;
    }

    case 'OnRoleAdded':
    case 'OnRoleRemoved': {
      const member = await memberOf(payload.userId);
      const role = roleOf(payload.roleId);
      return member && role ? { member, role } : null;
    }

    case 'OnMessageSend': {
      const member = await memberOf(payload.authorId);
      const channel = channelOf(payload.channelId);
      if (!member || !channel) return null;
      return {
        member,
        channel,
        message: toMessageValue({
          id: String(payload.messageId ?? ''),
          content: String(payload.content ?? ''),
          channelId: String(payload.channelId ?? ''),
          authorId: String(payload.authorId ?? ''),
          attachmentCount: Number(payload.attachmentCount ?? 0),
        }),
      };
    }

    case 'OnReactionAdd':
    case 'OnReactionRemove': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      const message = await reactedMessageOf(payload.channelId, payload.messageId);
      return {
        member,
        channel: channelOf(payload.channelId),
        emoji: String(payload.emoji ?? ''),
        message,
        author: message.authorId ? await memberOf(message.authorId) : null,
      };
    }

    case 'OnButtonClick': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        button: String(payload.buttonKey ?? ''),
        label: String(payload.buttonLabel ?? ''),
        channel: channelOf(payload.channelId),
        message: await reactedMessageOf(payload.channelId, payload.messageId),
      };
    }

    case 'OnVoiceJoin': {
      const member = await memberOf(payload.userId);
      const channel = channelOf(payload.channelId);
      return member ? { member, channel } : null;
    }

    case 'OnVoiceLeave': {
      const member = await memberOf(payload.userId);
      const channel = channelOf(payload.channelId);
      const durationMs = typeof payload.durationMs === 'number' ? payload.durationMs : 0;
      return member ? { member, channel, minutes: Math.floor(durationMs / 60_000) } : null;
    }

    case 'OnServerTagChanged': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        newTag: String(payload.newTag ?? ''),
        oldTag: String(payload.oldTag ?? ''),
        serverId: String(payload.newGuildId ?? payload.oldGuildId ?? ''),
        isOwnGuild: Boolean(payload.isOwnGuild),
      };
    }

    case 'OnSanctionApplied': {
      if (typeof payload.targetId !== 'string') return null;
      const type = String(payload.type ?? '');
      const durationSeconds = typeof payload.duration === 'number' ? payload.duration : 0;
      return {
        member: await memberOrDeparted(payload.targetId, payload.targetTag),
        moderator: await memberOf(payload.moderatorId),
        type,
        typeLabel: sanctionTypeLabel(type),
        reason: String(payload.reason ?? ''),
        minutes: Math.max(0, Math.floor(durationSeconds / 60)),
        isWarn: type === 'WARN',
        isTimeout: type === 'TIMEOUT',
        isKick: type === 'KICK',
        isBan: type === 'BAN' || type === 'TEMP_BAN',
        isSoftban: type === 'SOFTBAN',
      };
    }

    case 'OnTicketCreated': {
      const member = await memberOf(payload.userId);
      const channel = channelOf(payload.channelId);
      return member
        ? { member, channel, subject: String(payload.subject ?? ''), ticketType: String(payload.ticketTypeLabel ?? '') }
        : null;
    }

    // Dans un ticket anonyme, déclencher sur les messages de son auteur
    // reviendrait à le désigner.
    case 'OnTicketMessage': {
      const fromOwner = payload.authorId === payload.userId;
      if (fromOwner && payload.anonymous === true) return null;
      const member = await memberOf(payload.authorId);
      if (!member || member.isBot) return null;
      return {
        member,
        owner: payload.anonymous === true ? null : await memberOf(payload.userId),
        channel: channelOf(payload.channelId),
        fromOwner,
      };
    }

    case 'OnTicketClaimed':
    case 'OnTicketUnclaimed':
    case 'OnTicketReopened': {
      const actor = await memberOf(payload.actorId);
      return {
        member: await memberOrDeparted(payload.userId, payload.userTag),
        [triggerType === 'OnTicketReopened' ? 'reopenedBy' : 'staff']: actor,
        channel: channelOf(payload.channelId),
        subject: String(payload.subject ?? ''),
        ticketType: String(payload.ticketTypeLabel ?? ''),
      };
    }

    case 'OnTicketClosed': {
      const openedAt = typeof payload.openedAt === 'number' ? payload.openedAt : null;
      const closedAt = typeof payload.timestamp === 'number' ? payload.timestamp : Date.now();
      return {
        member: await memberOrDeparted(payload.userId, payload.userTag),
        closedBy: await memberOf(payload.closedById),
        staff: await memberOf(payload.claimedById),
        channel: channelOf(payload.channelId),
        subject: String(payload.subject ?? ''),
        ticketType: String(payload.ticketTypeLabel ?? ''),
        minutes: openedAt ? Math.max(0, Math.floor((closedAt - openedAt) / 60_000)) : 0,
      };
    }

    case 'OnTicketRated': {
      const rating = Number(payload.rating);
      if (!Number.isInteger(rating)) return null;
      return {
        member: await memberOrDeparted(payload.userId, payload.userTag),
        staff: await memberOf(payload.staffId),
        channel: channelOf(payload.channelId),
        rating,
        subject: String(payload.subject ?? ''),
        ticketType: String(payload.ticketTypeLabel ?? ''),
      };
    }

    case 'OnFormSubmitted': {
      const answers = Array.isArray(payload.answers) ? payload.answers as { label?: unknown; value?: unknown }[] : [];
      return {
        member: await memberOf(payload.userId),
        formName: String(payload.formName ?? ''),
        answers: answers.map((answer) => `${String(answer.label ?? '')} : ${String(answer.value ?? '')}`).join('\n'),
        authorName: String(payload.authorName ?? ''),
      };
    }

    case 'OnSuggestionCreated': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        content: String(payload.content ?? ''),
        title: String(payload.title ?? ''),
        category: String(payload.category ?? ''),
        channel: channelOf(payload.channelId),
        message: typeof payload.messageId === 'string'
          ? toMessageValue({
            id: payload.messageId,
            content: String(payload.content ?? ''),
            channelId: String(payload.channelId ?? ''),
            authorId: guild.client.user?.id ?? '',
          })
          : null,
      };
    }

    case 'OnSuggestionThresholdReached': {
      const member = await memberOrDeparted(payload.userId, payload.username);
      return {
        member,
        content: String(payload.content ?? ''),
        title: String(payload.title ?? ''),
        category: String(payload.category ?? ''),
        upvotes: Number(payload.upvotes ?? 0),
        downvotes: Number(payload.downvotes ?? 0),
        threshold: Number(payload.threshold ?? 0),
        message: typeof payload.messageId === 'string'
          ? toMessageValue({
            id: payload.messageId,
            content: String(payload.content ?? ''),
            channelId: String(payload.channelId ?? ''),
            authorId: guild.client.user?.id ?? '',
          })
          : null,
      };
    }

    // L'auteur a pu quitter le serveur entre-temps : il reste nommé, le
    // workflow part quand même (un retrait se signale même pour un absent).
    case 'OnStarboardFeatured':
    case 'OnStarboardRemoved': {
      const member = await memberOrDeparted(payload.authorId, payload.authorId);
      const shared = {
        member,
        channel: channelOf(payload.channelId),
        score: Number(payload.score ?? 0),
      };
      if (triggerType === 'OnStarboardFeatured') {
        return {
          ...shared,
          featuredCount: Number(payload.featuredCount ?? 0),
          messageUrl: `https://discord.com/channels/${guild.id}/${String(payload.channelId ?? '')}/${String(payload.messageId ?? '')}`,
          starMessageUrl: `https://discord.com/channels/${guild.id}/${String(payload.starChannelId ?? '')}/${String(payload.starMessageId ?? '')}`,
        };
      }
      const reason = String(payload.reason ?? '');
      return {
        ...shared,
        reason: Object.hasOwn(STARBOARD_REMOVAL_LABELS, reason) ? STARBOARD_REMOVAL_LABELS[reason] : reason,
        isStaffRemoval: reason === 'STAFF',
      };
    }

    case 'OnSuggestionResolved': {
      const status = String(payload.status ?? '');
      const previous = String(payload.previousStatus ?? 'PENDING');
      const label = (key: string) => (Object.hasOwn(SUGGESTION_STATUS_LABELS, key) ? SUGGESTION_STATUS_LABELS[key] : key);
      return {
        member: await memberOrDeparted(payload.userId, payload.username),
        staff: await memberOf(payload.respondedById),
        content: String(payload.content ?? ''),
        title: String(payload.title ?? ''),
        category: String(payload.category ?? ''),
        response: String(payload.responseText ?? ''),
        statusLabel: label(status),
        previousStatusLabel: label(previous),
        upvotes: Number(payload.upvotes ?? 0),
        downvotes: Number(payload.downvotes ?? 0),
        isApproved: status === 'APPROVED',
        isInProgress: status === 'IN_PROGRESS',
        isRejected: status === 'REJECTED',
        isImplemented: status === 'IMPLEMENTED',
      };
    }

    // Le déclencheur planifié n'expose aucune entité : seules les propriétés
    // du serveur, toujours disponibles, alimentent les étapes.
    case 'OnSchedule':
      return {};

    // Un membre parti entre le balayage et l'exécution n'a plus rien à recevoir.
    case 'OnMemberTenure':
    case 'OnMemberInactive': {
      const member = await memberOf(payload.userId);
      return member ? { member, days: Number(payload.days ?? 0) } : null;
    }

    case 'OnGiveawayEntry': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        prize: String(payload.prize ?? ''),
        participants: Number(payload.participantCount ?? 0),
      };
    }

    case 'OnGiveawayWinner': {
      // Sans membre resoluble, rien a faire : toutes les actions d'un tel
      // workflow s'adressent au gagnant.
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return { member, prize: String(payload.prize ?? '') };
    }

    case 'OnGiveawayEnded':
      return {
        prize: String(payload.prize ?? ''),
        participants: Number(payload.participantCount ?? 0),
        winners: Number(payload.winnerCount ?? 0),
      };

    case 'OnSeasonStarted':
      return { season: String(payload.name ?? ''), number: Number(payload.number ?? 0) };

    // Le premier est le membre du déclencheur : sans lui, les actions n'ont
    // personne à nommer, rien ne part.
    case 'OnSeasonEnded': {
      const member = await memberOf(payload.winnerId);
      if (!member) return null;
      return {
        member,
        season: String(payload.name ?? ''),
        number: Number(payload.number ?? 0),
        participants: Number(payload.participants ?? 0),
        winnerXp: Number(payload.winnerXp ?? 0),
      };
    }

    case 'OnTournamentStarted':
      return {
        tournament: String(payload.title ?? ''),
        participants: Number(payload.participantCount ?? 0),
        link: String(payload.url ?? ''),
      };

    // Vainqueur ou champion inscrit sous un nom libre : personne à nommer, rien ne part.
    case 'OnTournamentMatchPlayed': {
      const member = await memberOf(payload.winnerUserId);
      if (!member) return null;
      return {
        member,
        tournament: String(payload.title ?? ''),
        match: Number(payload.matchNumber ?? 0),
        opponents: Array.isArray(payload.opponentNames) ? payload.opponentNames.map(String).join(', ') : '',
        score: String(payload.score ?? ''),
        link: String(payload.url ?? ''),
      };
    }

    case 'OnTournamentFinished': {
      const member = await memberOf(payload.championUserId);
      if (!member) return null;
      return {
        member,
        tournament: String(payload.title ?? ''),
        participants: Number(payload.participantCount ?? 0),
        link: String(payload.url ?? ''),
      };
    }

    case 'OnLotteryTicketsBought': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        lottery: String(payload.title ?? ''),
        tickets: Number(payload.tickets ?? 0),
        held: Number(payload.held ?? 0),
        total: Number(payload.total ?? 0),
      };
    }

    // Les gagnants sont tirés parmi les membres présents : un absent ne déclenche rien.
    case 'OnLotteryWinner': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        lottery: String(payload.title ?? ''),
        rank: Number(payload.rank ?? 0),
        prize: String(payload.prize ?? ''),
      };
    }

    case 'OnStreamStarted':
      return {
        streamer: String(payload.streamerName ?? ''),
        title: String(payload.title ?? ''),
        game: String(payload.game ?? ''),
        link: String(payload.url ?? ''),
      };

    case 'OnStreamEnded':
      return {
        streamer: String(payload.streamerName ?? ''),
        title: String(payload.title ?? ''),
        minutes: Number(payload.minutes ?? 0),
        link: String(payload.url ?? ''),
      };

    // Le bénéficiaire reçoit l'offre : sans lui, rien à lui donner ni à lui dire.
    case 'OnShopPurchase': {
      const member = await memberOf(payload.recipientId);
      if (!member) return null;
      return {
        member,
        buyer: await memberOf(payload.buyerId),
        offer: String(payload.offerName ?? ''),
        price: Number(payload.price ?? 0),
        isGift: payload.buyerId !== payload.recipientId,
      };
    }

    case 'OnHelloAssoGoal':
    case 'OnHelloAssoUnknown':
      return {
        amount: Number(payload.amountCents ?? 0) / 100,
        campaign: String(payload.formSlug ?? ''),
        order: String(payload.orderId ?? ''),
      };

    case 'OnHelloAssoExpiring': {
      const member = await memberOf(payload.userId);
      return member ? { member, daysLeft: Number(payload.daysLeft ?? 0), campaign: String(payload.formSlug ?? '') } : null;
    }

    case 'OnHelloAssoMembership':
    case 'OnHelloAssoDonation':
    case 'OnHelloAssoTicket':
    case 'OnHelloAssoPayment': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        amount: Number(payload.amountCents ?? 0) / 100,
        campaign: String(payload.formSlug ?? ''),
        order: String(payload.orderId ?? ''),
        isMembership: Boolean(payload.isMembership),
      };
    }

    case 'OnShopOrderRefused': {
      const member = await memberOf(payload.recipientId);
      if (!member) return null;
      return {
        member,
        staff: await memberOf(payload.staffId),
        offer: String(payload.offerName ?? ''),
        price: Number(payload.price ?? 0),
        reason: String(payload.reason ?? ''),
      };
    }

    // Le membre banni n'est plus sur le serveur : on reconstitue le minimum.
    case 'OnBanAppealSubmitted':
      return {
        member: await memberOrDeparted(payload.userId, payload.userTag),
        sanctions: Number(payload.sanctionCount ?? 0),
      };

    case 'OnBanAppealDecided': {
      const decision = String(payload.decision ?? '');
      return {
        member: await memberOrDeparted(payload.userId, payload.userTag),
        staff: await memberOf(payload.staffId),
        decisionLabel: Object.hasOwn(BAN_APPEAL_DECISION_LABELS, decision) ? BAN_APPEAL_DECISION_LABELS[decision] : decision,
        reason: String(payload.reason ?? ''),
        isAccepted: decision === 'ACCEPTED',
        isDenied: decision === 'DENIED' || decision === 'DENIED_PERMANENT',
        isPermanent: decision === 'DENIED_PERMANENT',
      };
    }

    case 'OnCandidatureAccepted': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return { member, staff: await memberOf(payload.staffId), grade: String(payload.grade ?? '') };
    }

    case 'OnCandidatureRejected': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return { member, staff: await memberOf(payload.staffId), reason: String(payload.reason ?? '') };
    }

    case 'OnStaffAbsenceApproved': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      const timeZone = await resolveGuildTimezone(guild.id);
      const day = (value: unknown) => (typeof value === 'string' && value ? new Date(value).toLocaleDateString('fr-FR', { timeZone }) : '');
      return {
        member,
        absenceType: String(payload.absenceType ?? ''),
        reason: String(payload.reason ?? ''),
        startDate: day(payload.startDate),
        endDate: day(payload.endDate),
      };
    }

    case 'OnStaffAbsenceEnded': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return { member, absenceType: String(payload.absenceType ?? ''), reason: String(payload.reason ?? '') };
    }

    case 'OnEventRegistered': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        event: String(payload.title ?? ''),
        registrations: Number(payload.registrations ?? 0),
        maxEntries: Number(payload.maxEntries ?? 0),
      };
    }

    case 'OnEventPublished':
      return { event: String(payload.title ?? ''), channel: channelOf(payload.channelId) };

    case 'OnMemberBirthday': {
      const member = await memberOf(payload.userId);
      return member ? { member } : null;
    }

    case 'OnQuestCompleted': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        quest: String(payload.name ?? ''),
        coins: Number(payload.coins ?? 0),
        xp: Number(payload.xp ?? 0),
      };
    }

    case 'OnLevelUp': {
      const member = await memberOf(payload.userId);
      return member ? { member, level: Number(payload.level ?? 0) } : null;
    }

    // Même vote, lu de chaque côté : `member` est celui à qui le déclencheur
    // s'adresse. Un des deux partis du serveur entre-temps : rien ne part,
    // les actions qui le citeraient n'auraient personne à nommer.
    case 'OnReputationGiven':
    case 'OnReputationReceived': {
      const [giver, receiver] = await Promise.all([memberOf(payload.giverId), memberOf(payload.receiverId)]);
      if (!giver || !receiver) return null;
      const shared = {
        channel: channelOf(payload.channelId),
        reason: String(payload.reason ?? ''),
        reputation: Number(payload.total ?? 0),
      };
      return triggerType === 'OnReputationGiven'
        ? { member: giver, receiver, ...shared }
        : { member: receiver, giver, ...shared };
    }

    case 'OnBetResolved': {
      const winners = Array.isArray(payload.winners) ? payload.winners : [];
      const first = winners[0] as { userId?: unknown; netGain?: unknown } | undefined;
      // Un pari se joue à plusieurs mais les actions s'adressent à un membre :
      // le premier vainqueur alimente le port, les autres sont résumés par leur
      // nombre. Sans vainqueur résoluble, le workflow ne part pas - il n'aurait
      // personne à qui s'adresser.
      const member = await memberOf(first?.userId);
      if (!member) return null;
      return {
        member,
        subject: String(payload.subject ?? ''),
        side: String(payload.winningSideLabel ?? ''),
        netGain: Number(first?.netGain ?? 0),
        pot: Number(payload.pot ?? 0),
        winnerCount: winners.length,
      };
    }

    case 'OnBetRefunded': {
      const refunded = Array.isArray(payload.refunded) ? payload.refunded : [];
      const total = refunded.reduce(
        (sum: number, entry) => sum + Number((entry as { amount?: unknown }).amount ?? 0),
        0,
      );
      // Aucun membre à exposer : un pari annulé rend leur mise à plusieurs
      // personnes à la fois, aucune n'est le sujet de l'événement.
      return { subject: String(payload.subject ?? ''), reason: String(payload.reason ?? ''), refunded: total };
    }

    case 'OnClanDebtOpened': {
      const member = await memberOf(payload.userId);
      return member
        ? { member, amount: Number(payload.amount ?? 0), total: Number(payload.total ?? 0) }
        : null;
    }

    case 'OnClanDebtCleared': {
      const member = await memberOf(payload.userId);
      return member ? { member, repaid: Number(payload.repaid ?? 0) } : null;
    }

    case 'OnFunGameWon': {
      const game = typeof payload.game === 'string' ? payload.game : '';
      const label = Object.hasOwn(FUN_GAME_LABELS, game) ? FUN_GAME_LABELS[game] : undefined;
      // Un jeu inconnu du catalogue ferait mentir les conditions « le jeu est
      // … », toutes fausses : mieux vaut ne pas déclencher.
      if (!label) return null;

      const member = await memberOf(payload.userId);
      if (!member) return null;

      return {
        member,
        channel: channelOf(payload.channelId),
        message: toMessageValue({
          id: String(payload.messageId ?? ''),
          content: String(payload.content ?? ''),
          channelId: String(payload.channelId ?? ''),
          authorId: String(payload.userId ?? ''),
        }),
        game: label,
        answer: String(payload.answer ?? ''),
        isGuessNumber: game === 'guess_number',
        isEmojiRiddle: game === 'emoji_riddle',
      };
    }

    case 'OnMessageDelete': {
      const member = await memberOf(payload.authorId);
      // Sans auteur connu, rien à rattacher ; un message de bot (avertissement
      // éphémère, nettoyage) déclencherait sinon à chaque suppression du bot.
      if (!member || member.isBot) return null;
      return {
        member,
        channel: channelOf(payload.channelId),
        content: String(payload.content ?? ''),
      };
    }

    case 'OnAutoModTriggered': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        channel: channelOf(payload.channelId),
        rule: String(payload.rule ?? ''),
        action: String(payload.action ?? ''),
      };
    }

    case 'OnAegisAlert': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      const category = String(payload.category ?? '');
      const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
      return {
        member,
        channel: channelOf(payload.channelId),
        category,
        categoryLabel: AEGIS_CATEGORY_LABELS[category]?.(locale) ?? category,
        score: typeof payload.score === 'number' ? payload.score : 0,
        isToxic: category === 'TOXIC',
        isHarassment: category === 'HARASSMENT',
        isConflict: category === 'CONFLICT',
        isDistress: category === 'DISTRESS',
        isAutomatic: payload.status === 'AUTO',
      };
    }

    case 'OnVerificationPassed': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      const isCaptcha = payload.method === 'CAPTCHA';
      const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
      return {
        member,
        methodLabel: isCaptcha ? 'Captcha' : m.y1_workflow_method_security_check({}, { locale }),
        isCaptcha,
      };
    }

    case 'OnSanctionRevoked': {
      // Un banni n'est plus sur le serveur : comme pour un départ, on
      // reconstitue le minimum à partir du payload.
      if (typeof payload.targetId !== 'string') return null;
      const type = String(payload.type ?? '');
      return {
        member: await memberOrDeparted(payload.targetId, payload.targetTag),
        type,
        typeLabel: sanctionTypeLabel(type),
        isUnban: type === 'UNBAN',
        isUntimeout: type === 'UNTIMEOUT',
      };
    }

    case 'OnMemberInvited': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        inviter: await memberOf(payload.inviterId),
        inviteCode: String(payload.inviteCode ?? ''),
      };
    }

    case 'OnMessageEdit': {
      const member = await memberOf(payload.authorId);
      const channel = channelOf(payload.channelId);
      // Les bots modifient sans cesse leurs messages (compteurs, panneaux) :
      // chaque mise à jour lancerait l'automatisation.
      if (!member || member.isBot || !channel) return null;
      return {
        member,
        channel,
        message: toMessageValue({
          id: String(payload.messageId ?? ''),
          content: String(payload.newContent ?? ''),
          channelId: String(payload.channelId ?? ''),
          authorId: String(payload.authorId ?? ''),
        }),
        oldContent: String(payload.oldContent ?? ''),
      };
    }

    case 'OnVoiceMove': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      const joined = typeof payload.joinTimestamp === 'number' ? payload.joinTimestamp : null;
      const movedAt = typeof payload.timestamp === 'number' ? payload.timestamp : Date.now();
      return {
        member,
        channel: channelOf(payload.toChannelId),
        fromChannel: channelOf(payload.fromChannelId),
        minutes: joined ? Math.max(0, Math.floor((movedAt - joined) / 60_000)) : 0,
      };
    }

    case 'OnThreadCreated': {
      const member = await memberOf(payload.creatorId);
      const thread = channelOf(payload.threadId);
      // Un fil créé par un bot, dont celui qu'ouvre l'action « Créer un fil »,
      // relancerait l'automatisation sur son propre fil.
      if (!member || member.isBot || !thread) return null;
      return { thread, member, channel: channelOf(payload.channelId), ...forumPostOf(guild, payload.threadId) };
    }

    case 'OnNicknameChanged': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        oldNickname: String(payload.oldNickname ?? ''),
        newNickname: String(payload.newNickname ?? ''),
      };
    }

    case 'OnMemberBoost':
    case 'OnMemberUnboost': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return { member, boostCount: guild.premiumSubscriptionCount ?? 0 };
    }

    // Le palier a déjà été vérifié par le filtre : le total exposé est celui
    // que la fiche vient d'atteindre.
    case 'OnMessageMilestone':
    case 'OnVoiceMilestone': {
      const member = await memberOf(payload.userId);
      if (!member || member.isBot) return null;
      const total = Math.floor(Number(payload.after ?? 0));
      return triggerType === 'OnMessageMilestone' ? { member, messages: total } : { member, hours: total };
    }

    case 'OnChannelHealthAlert': {
      const channel = channelOf(payload.channelId);
      if (!channel) return null;
      return {
        channel,
        status: labelOf(CHANNEL_HEALTH_STATUS_LABELS, payload.status),
        reason: String(payload.reason ?? ''),
        messagesPerDay: Number(payload.messagesPerDay ?? 0),
        applied: payload.applied === true,
      };
    }

    case 'OnRaidFinished': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        boss: String(payload.bossName ?? ''),
        victory: payload.victory === true,
        xp: Number(payload.xp ?? 0),
        coins: Number(payload.coins ?? 0),
      };
    }

    case 'OnDungeonCleared': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        dungeon: String(payload.dungeonName ?? ''),
        floors: Number(payload.floors ?? 0),
        xp: Number(payload.xp ?? 0),
        coins: Number(payload.coins ?? 0),
        firstClear: payload.firstClear === true,
      };
    }

    case 'OnFishCaught': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        fish: String(payload.fishName ?? ''),
        rarity: labelOf(FISH_RARITY_LABELS, payload.rarity),
        coins: Number(payload.coins ?? 0),
        xp: Number(payload.xp ?? 0),
        newSpecies: payload.newSpecies === true,
      };
    }

    case 'OnTowerClimbed': {
      const member = await memberOf(payload.userId);
      return member ? { member, floor: Number(payload.after ?? 0) } : null;
    }

    case 'OnCampaignChapter': {
      const member = await memberOf(payload.userId);
      return member ? { member, chapter: String(payload.chapterTitle ?? ''), finished: payload.finished === true } : null;
    }

    case 'OnGuildBuildingBuilt': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        guild: String(payload.guildName ?? ''),
        building: String(payload.buildingName ?? ''),
        level: Number(payload.level ?? 0),
        cost: Number(payload.cost ?? 0),
      };
    }

    case 'OnArenaDuel': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        opponent: await memberOf(payload.opponentId),
        victory: payload.victory === true,
        rating: Number(payload.rating ?? 0),
        streak: Number(payload.streak ?? 0),
      };
    }

    case 'OnCountingMilestone':
    case 'OnCountingBroken': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      const count = triggerType === 'OnCountingMilestone' ? payload.after : payload.count;
      return { member, count: Number(count ?? 0), channel: channelOf(payload.channelId) };
    }

    case 'OnConfessionPosted':
      return {
        number: Number(payload.number ?? 0),
        content: String(payload.content ?? ''),
        channel: channelOf(payload.channelId),
        message: await reactedMessageOf(payload.channelId, payload.messageId),
      };

    case 'OnTempVoiceCreated': {
      const member = await memberOf(payload.userId);
      return member ? { member, channel: channelOf(payload.channelId) } : null;
    }

    case 'OnDropClaimed': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        reward: labelOf(DROP_REWARD_LABELS, payload.dropType),
        amount: Number(payload.amount ?? 0),
        channel: channelOf(payload.channelId),
      };
    }

    case 'OnStaffTaskCompleted': {
      const member = await memberOf(payload.userId);
      return {
        member,
        title: String(payload.title ?? ''),
        priority: labelOf(TASK_PRIORITY_LABELS, payload.priority),
      };
    }

    case 'OnReputationMilestone': {
      const member = await memberOf(payload.receiverId);
      return member ? { member, total: Number(payload.after ?? 0) } : null;
    }

    case 'OnReactionMilestone': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      return {
        member,
        emoji: String(payload.emoji ?? ''),
        count: Number(payload.after ?? 0),
        message: await reactedMessageOf(payload.channelId, payload.messageId),
        channel: channelOf(payload.channelId),
      };
    }

    case 'OnMemberTimedOut': {
      const member = await memberOf(payload.userId);
      if (!member) return null;
      const until = Number(payload.until ?? 0);
      return { member, minutes: Math.max(0, Math.round((until - Date.now()) / 60_000)) };
    }

    case 'OnMessagePinned': {
      const member = await memberOf(payload.userId);
      if (!member || member.isBot) return null;
      return {
        member,
        message: await reactedMessageOf(payload.channelId, payload.messageId),
        channel: channelOf(payload.channelId),
      };
    }

    // Le pont écarte les bots qu'il reconnaît ; un auteur absent du cache se
    // révèle ici.
    case 'OnInviteCreated': {
      const member = await memberOf(payload.inviterId);
      if (!member || member.isBot) return null;
      const maxAge = Number(payload.maxAge ?? 0);
      return {
        member,
        inviteCode: String(payload.code ?? ''),
        channel: channelOf(payload.channelId),
        maxUses: Number(payload.maxUses ?? 0),
        hours: Math.round(maxAge / 3600),
      };
    }

    case 'OnChannelCreated':
    case 'OnChannelDeleted': {
      if (typeof payload.channelId !== 'string') return null;
      // Un salon supprimé n'est plus en cache : sa valeur vient du payload.
      const channel = channelOf(payload.channelId) ?? {
        kind: 'Channel', id: payload.channelId, name: String(payload.channelName ?? ''), categoryName: null,
      };
      return { channel };
    }

    case 'OnRoleCreated':
    case 'OnRoleDeleted': {
      if (typeof payload.roleId !== 'string') return null;
      return { role: roleOf(payload.roleId) ?? { kind: 'Role', id: payload.roleId, name: String(payload.roleName ?? '') } };
    }

    default:
      return null;
  }
}

/**
 * Ajoute un déclenchement au compteur d'une période et renvoie le total.
 *
 * Trois écritures conditionnelles plutôt qu'une lecture suivie d'une écriture :
 * deux messages du même membre traités en même temps se compteraient sinon une
 * seule fois, et la limite laisserait passer un déclenchement de trop.
 */
async function bumpMemberRun(workflowId: string, userId: string, period: 'day' | 'hour', periodKey: string): Promise<number> {
  const key = { workflowId, userId, period };

  const incremented = await prisma.workflowMemberRun.updateMany({
    where: { ...key, periodKey },
    data: { count: { increment: 1 } },
  });

  if (incremented.count === 0) {
    const reset = await prisma.workflowMemberRun.updateMany({
      where: { ...key, periodKey: { not: periodKey } },
      data: { periodKey, count: 1 },
    });

    if (reset.count === 0) {
      await prisma.workflowMemberRun.create({ data: { ...key, periodKey, count: 1 } }).catch(async (error: { code?: string }) => {
        // P2002 : la ligne vient d'être créée par un déclenchement simultané.
        if (error?.code !== 'P2002') throw error;
        await prisma.workflowMemberRun.updateMany({ where: { ...key, periodKey }, data: { count: { increment: 1 } } });
      });
    }
  }

  const row = await prisma.workflowMemberRun.findUnique({
    where: { workflowId_userId_period: key },
    select: { count: true },
  });
  return row?.count ?? 1;
}

/**
 * Compteurs du nœud « Fréquence du membre », déclenchement en cours compris.
 * Jour et heure s'entendent dans le fuseau du serveur : « aujourd'hui » est la
 * journée que voient ses membres, pas celle d'UTC.
 */
async function countMemberRun(workflowId: string, guildId: string, userId: string) {
  const timezone = await resolveGuildTimezone(guildId);
  const minute = wallClockMinuteKey(new Date(), timezone);
  const [memberToday, memberThisHour] = await Promise.all([
    bumpMemberRun(workflowId, userId, 'day', minute.slice(0, 10)),
    bumpMemberRun(workflowId, userId, 'hour', minute.slice(0, 13)),
  ]);
  return { memberToday, memberThisHour };
}

/**
 * Issue d'une exécution, vue de celui qui l'a déclenchée : `skipped` quand
 * l'événement ne concernait pas le workflow (membre parti entre-temps...).
 */
export type WorkflowRunResult = 'completed' | 'suspended' | 'skipped' | 'failed';

/**
 * Exécute un workflow sur un payload et consigne le résultat.
 *
 * Partagé entre le déclenchement par événement et le balayage des
 * planifications, qui ne diffèrent que par la façon de choisir les workflows
 * à lancer.
 */
async function runAndPersist(
  guild: Guild,
  workflow: { id: string; triggerType: string; graph: unknown },
  payload: Record<string, unknown>,
  source: string,
): Promise<WorkflowRunResult> {
  let executionId: string | null = null;
  try {
    const triggerOutputs = await buildTriggerOutputs(guild, workflow.triggerType, payload);
    // Payload inexploitable pour ce déclencheur : rien à faire, ce n'est pas
    // une erreur du workflow.
    if (!triggerOutputs) return 'skipped';

    // Compté seulement si le graphe s'en sert : chaque message du serveur
    // coûterait sinon deux écritures aux automatisations qui ne limitent rien.
    // Un échec du comptage empêche l'exécution : une limite qu'on ne peut pas
    // vérifier ne doit pas laisser passer la récompense qu'elle protège.
    const graph = workflow.graph as WorkflowGraph;
    if (graph.nodes.some((node) => node.type === 'RunInfo')) {
      const member = triggerOutputs.member as { id?: unknown } | undefined;
      triggerOutputs[RUN_INFO_KEY] = typeof member?.id === 'string'
        ? await countMemberRun(workflow.id, guild.id, member.id)
        : { memberToday: 0, memberThisHour: 0 };
    }

    // Les actions publient leurs propres événements : elles s'exécutent donc un
    // cran plus loin dans la cascade, ce que `dispatchEvent` relit pour refuser
    // de repartir au-delà de `MAX_CASCADE_DEPTH`.
    const depth = currentCascadeDepth() + 1;

    // Écrite avant d'agir : si le bot s'arrête en route, l'exécution reste
    // visible, puis `closeInterruptedExecutions` la clôt en échec.
    ({ id: executionId } = await prisma.workflowExecution.create({
      data: {
        workflowId: workflow.id,
        guildId: guild.id,
        triggerPayload: payload as never,
        status: 'RUNNING',
        context: { triggerOutputs } as never,
        resumeAt: new Date(Date.now() + RUNNING_LEASE_MS),
      },
      select: { id: true },
    }));

    const outcome = await runWithCascadeDepth(depth, () => runWorkflow({
      graph,
      effects: createWorkflowEffects(guild, workflow.id),
      triggerOutputs,
    }));

    // Une exécution suspendue par un « Attendre » reprend dans un tout autre
    // contexte : la profondeur voyage donc avec son état, sinon la reprise
    // relancerait la cascade depuis zéro.
    outcome.state.cascadeDepth = depth;
    outcome.state.originGuildId = guild.id;

    await persistOutcome(workflow.id, guild.id, outcome, payload, executionId);
    return outcome.status === 'COMPLETED' ? 'completed' : outcome.status === 'SUSPENDED' ? 'suspended' : 'failed';
  } catch (error) {
    logger.error('Workflow', `Échec du workflow ${workflow.id} sur ${source}:`, error);
    if (executionId) await failRunningExecution({ id: executionId, workflowId: workflow.id, guildId: guild.id }, String(error));
    return 'failed';
  }
}

/**
 * Lance tous les workflows actifs d'un serveur abonnés à un événement.
 *
 * Les exécutions sont lancées en parallèle mais chacune est isolée : l'échec de
 * l'une n'empêche pas les autres de tourner. Renvoie l'issue de chacune, vide
 * quand aucun workflow n'était concerné.
 */
export async function dispatchEvent(
  client: Client,
  guildId: string,
  busEvent: string,
  payload: Record<string, unknown>,
): Promise<WorkflowRunResult[]> {

  // Sortie immédiate et sans requête pour l'immense majorité des événements,
  // qui n'intéressent aucun workflow du serveur.
  if (!(await activeTriggerEvents(guildId)).includes(busEvent)) return [];

  // Testé ici plutôt qu'à l'entrée : au-dessus, l'avertissement partirait aussi
  // pour les événements que personne n'écoute, donc à chaque message.
  const depth = currentCascadeDepth();
  if (depth >= MAX_CASCADE_DEPTH) {
    logger.warn(
      'Workflow',
      `Cascade interrompue sur ${busEvent} pour ${guildId} : ${depth} automatisations déjà enchaînées.`,
    );
    return [];
  }

  const workflows = await prisma.workflow.findMany({
    where: { guildId, enabled: true, triggerEvent: busEvent },
  });
  if (workflows.length === 0) return [];

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return [];

  const eligible = workflows.filter((workflow) => {
    const graph = workflow.graph as unknown as WorkflowGraph;
    return matchesTriggerChannelFilter(guild, graph, payload)
      && matchesTriggerRoleFilter(graph, payload)
      && matchesTriggerReactionFilter(graph, payload)
      && matchesTriggerButtonFilter(graph, payload)
      && matchesTriggerThreshold(graph, payload);
  });

  return Promise.all(eligible.map(async (workflow) => (
    await claimReactionThreshold(workflow, busEvent, payload)
      ? runAndPersist(guild, workflow, payload, busEvent)
      : 'skipped'
  )));
}

/** shortcut: au-delà, un palier peut repartir sur le même message ; à allonger si de vieux messages sont encore votés. */
const REACTION_THRESHOLD_MEMORY_SECONDS = 90 * 86_400;

/**
 * Un palier de réactions ne part qu'une fois par message et par émoji : retirer
 * puis remettre une réaction le ferait franchir de nouveau à volonté.
 */
async function claimReactionThreshold(
  workflow: { id: string; graph: unknown },
  busEvent: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  const threshold = busEvent === 'reaction:add' ? readTriggerThreshold(workflow.graph as WorkflowGraph) : null;
  if (threshold === null) return true;
  return claimCooldown(
    workflow.id,
    `reaction-threshold:${threshold}`,
    `${String(payload.messageId)}:${String(payload.emoji)}`,
    REACTION_THRESHOLD_MEMORY_SECONDS,
  );
}

// ============================================================================
// PLANIFICATIONS
// ============================================================================

/** Motif du nœud « Planification » d'un graphe, s'il en porte un. */
function readSchedule(graph: WorkflowGraph): string | null {
  const node = graph.nodes.find((candidate) => candidate.type === 'OnSchedule');
  const expression = typeof node?.config?.cron === 'string' ? node.config.cron : '';
  return expression.trim() || null;
}

/** Minutes qu'un balayage examine au plus, la courante comprise. */
const SCHEDULE_CATCH_UP_MINUTES = 10;

/** Dernière minute balayée par ce processus ; `null` avant le premier passage. */
let lastSweptMinute: Date | null = null;

/**
 * Minutes à examiner, de la plus récente à la plus ancienne : la courante, plus
 * celles qu'aucun passage n'a vues, car un balayage qui déborde de sa minute
 * fait sauter le tick suivant (voir `runLocalSweep`).
 */
function minutesToSweep(minuteStart: Date): Date[] {
  const previous = lastSweptMinute;
  lastSweptMinute = minuteStart;
  const minutes = [minuteStart];
  for (let i = 1; i < SCHEDULE_CATCH_UP_MINUTES; i++) {
    const minute = new Date(minuteStart.getTime() - i * 60_000);
    if (!previous || minute <= previous) break;
    minutes.push(minute);
  }
  return minutes;
}

/**
 * Lance les workflows planifiés dont le motif tombe sur cette minute.
 *
 * Contrairement aux autres déclencheurs, celui-ci ne s'abonne à rien : c'est
 * un balayage, appelé chaque minute par le cron. Passer par le bus lancerait
 * tous les workflows planifiés du serveur à chaque tick, puisque le dispatch
 * sélectionne par événement et non par workflow.
 *
 * Le motif est lu dans le fuseau du serveur, pas dans celui du process : le bot
 * tourne en UTC, et « tous les jours à 9h00 » serait sinon parti à 11h à Paris.
 *
 * `lastRunAt` sert de garde-fou : deux passages dans la même minute - tick qui
 * se chevauche, second processus en mode distribué - ne relancent pas le même
 * workflow. La minute est réservée par une écriture conditionnelle, la seule
 * façon de trancher quand les deux passages lisent avant que l'un écrive.
 *
 * Seuls les serveurs de ce processus sont lus : le cron appelle ce balayage
 * dans chaque processus. Confié à la file d'attente, il n'était traité que par
 * un seul processus par minute, qui sautait les serveurs des autres shards - et
 * une minute sautée ne se rattrape pas, la planification ne partait jamais.
 */
export async function dispatchScheduledWorkflows(client: Client, now = new Date()): Promise<void> {
  const minuteStart = new Date(now);
  minuteStart.setSeconds(0, 0);
  // Avant les retours anticipés : une minute sans rien à lancer compte comme vue.
  const minutes = minutesToSweep(minuteStart);

  const guildIds = [...client.guilds.cache.keys()];
  if (guildIds.length === 0) return;

  const workflows = await prisma.workflow.findMany({
    where: { enabled: true, triggerEvent: 'schedule:fired', guildId: { in: guildIds } },
  });
  if (workflows.length === 0) return;

  /** Un fuseau par serveur : plusieurs planifications s'y partagent la lecture. */
  const timezones = new Map<string, string>();

  for (const workflow of workflows) {
    try {
      if (!(await isModuleEnabled(workflow.guildId, 'workflows'))) continue;
      // Déjà parti cette minute d'après la copie qu'on vient de lire : inutile
      // d'aller jusqu'à la réservation, qui coûte une écriture.
      if (workflow.lastRunAt && workflow.lastRunAt >= minuteStart) continue;

      const graph = workflow.graph as unknown as WorkflowGraph;
      const expression = readSchedule(graph);
      if (!expression) continue;

      let timezone = timezones.get(workflow.guildId);
      if (timezone === undefined) {
        timezone = await resolveGuildTimezone(workflow.guildId);
        timezones.set(workflow.guildId, timezone);
      }
      // Un seul départ par passage, à la plus récente des minutes où le motif tombe.
      const firedAt = minutes.find((minute) => cronMatches(expression, minute, timezone));
      if (!firedAt) continue;

      const guild = client.guilds.cache.get(workflow.guildId);
      if (!guild) continue;

      // La nuit du retour à l'heure d'hiver, l'horloge repasse par la même
      // heure : « tous les jours à 02h30 » y tombe deux fois, à une heure
      // d'intervalle. Les deux instants sont distincts, donc la réservation
      // ci-dessous les accepte tous les deux - seule la minute murale les
      // confond, et c'est bien elle que l'admin a réglée.
      if (workflow.lastRunAt
        && wallClockMinuteKey(workflow.lastRunAt, timezone) === wallClockMinuteKey(firedAt, timezone)) {
        continue;
      }

      // Réservation de la minute avant d'exécuter. Le test ci-dessus porte sur
      // une lecture déjà ancienne : deux balayages concurrents la passent tous
      // les deux. Ici c'est la base qui départage, et le perdant s'abstient.
      const { count } = await prisma.workflow.updateMany({
        where: {
          id: workflow.id,
          OR: [{ lastRunAt: null }, { lastRunAt: { lt: firedAt } }],
        },
        // `firedAt` et non l'horloge : le balayage est séquentiel, un
        // workflow lent en amont pousserait sinon le repère dans la minute
        // d'après et la garde de l'heure d'hiver ne le reconnaîtrait plus.
        data: { lastRunAt: firedAt },
      });
      if (count === 0) continue;

      await runAndPersist(guild, workflow, { firedAt: firedAt.toISOString(), cron: expression }, 'schedule');
    } catch (error) {
      logger.error('Workflow', `Échec du balayage planifié pour ${workflow.id}:`, error);
    }
  }
}

/** Membres lancés au plus par automatisation et par passage ; le reste attend le suivant. */
const MEMBER_DAYS_LIMIT = 200;

/**
 * Lance les automatisations d'ancienneté et d'inactivité pour les membres
 * dont le seuil est tombé depuis le passage précédent.
 *
 * Le premier passage ne fait que poser le repère : activer « 365 jours »
 * ne doit pas lancer d'un coup tous les membres déjà anciens. Le créneau est
 * réservé en base avant d'agir, comme pour la planification : deux processus
 * qui balaient en même temps ne lancent pas deux fois le même membre.
 */
export async function dispatchMemberDaysWorkflows(client: Client, now = new Date()): Promise<void> {
  const guildIds = [...client.guilds.cache.keys()];
  if (guildIds.length === 0) return;

  const workflows = await prisma.workflow.findMany({
    where: { enabled: true, triggerType: { in: Object.keys(MEMBER_DAYS_TRIGGERS) }, guildId: { in: guildIds } },
    select: { id: true, guildId: true, triggerType: true, graph: true, sweep: { select: { sweptUntil: true } } },
  });

  for (const workflow of workflows) {
    try {
      if (!(await isModuleEnabled(workflow.guildId, 'workflows'))) continue;
      const guild = client.guilds.cache.get(workflow.guildId);
      if (!guild || !isMemberDaysTrigger(workflow.triggerType)) continue;

      const graph = workflow.graph as unknown as WorkflowGraph;
      const days = readMemberDays(graph);
      if (days === null) continue;

      if (!workflow.sweep) {
        await prisma.workflowSweep.upsert({
          where: { workflowId: workflow.id },
          create: { workflowId: workflow.id, sweptUntil: now },
          update: {},
        });
        continue;
      }

      const from = workflow.sweep.sweptUntil;
      if (from >= now) continue;

      const due = await membersReachingThreshold(workflow.guildId, MEMBER_DAYS_TRIGGERS[workflow.triggerType], crossingRange(from, now, days));
      const batch = due.slice(0, MEMBER_DAYS_LIMIT);
      const sweptUntil = nextSweptUntil({
        to: now,
        days,
        found: due.length,
        limit: MEMBER_DAYS_LIMIT,
        lastReference: batch.at(-1)?.reference ?? null,
      });

      const { count } = await prisma.workflowSweep.updateMany({
        where: { workflowId: workflow.id, sweptUntil: from },
        data: { sweptUntil },
      });
      if (count === 0) continue;

      for (const entry of batch) {
        await runAndPersist(guild, workflow, { userId: entry.userId, days }, 'member-days');
      }
    } catch (error) {
      logger.error('Workflow', `Échec du balayage ancienneté/inactivité pour ${workflow.id}:`, error);
    }
  }
}

/**
 * Membres dont la date de référence tombe dans la fenêtre, les plus anciens
 * d'abord. Pour l'inactivité, un membre qui n'a jamais écrit compte depuis
 * son arrivée.
 */
async function membersReachingThreshold(
  guildId: string,
  reference: 'joined' | 'lastMessage',
  range: { gt: Date; lte: Date },
): Promise<Array<{ userId: string; reference: Date }>> {
  const where: Prisma.MemberProfileWhereInput = reference === 'joined'
    ? { guildId, isBot: false, guildJoinedAt: range }
    : { guildId, isBot: false, OR: [{ lastMessageAt: range }, { lastMessageAt: null, guildJoinedAt: range }] };

  const rows = await prisma.memberProfile.findMany({
    where,
    select: { userId: true, guildJoinedAt: true, lastMessageAt: true },
  });

  return rows
    .map((row) => ({
      userId: row.userId,
      reference: (reference === 'joined' ? row.guildJoinedAt : row.lastMessageAt ?? row.guildJoinedAt) as Date,
    }))
    .sort((a, b) => a.reference.getTime() - b.reference.getTime());
}

// ============================================================================
// PERSISTANCE DES EXÉCUTIONS
// ============================================================================

async function writeSteps(executionId: string, steps: StepRecord[]): Promise<void> {
  if (steps.length === 0) return;
  const kept = steps.slice(0, MAX_STEPS_PERSISTED);

  await prisma.workflowExecutionStep.createMany({
    data: kept.map((step) => ({
      executionId,
      order: step.order,
      nodeId: step.nodeId,
      nodeType: step.nodeType,
      status: step.status,
      inputs: step.inputs as never,
      outputs: step.outputs as never,
      error: step.error ?? null,
      durationMs: step.durationMs,
    })),
  });
}

/**
 * Minute où la planification est tombée. Seul `dispatchScheduledWorkflows` pose
 * `firedAt` : la clé suffit à reconnaître une exécution planifiée.
 */
function scheduledFiredAt(payload: Record<string, unknown>): Date | null {
  const raw = payload.firedAt;
  if (typeof raw !== 'string') return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function persistOutcome(
  workflowId: string,
  guildId: string,
  outcome: ExecutionOutcome,
  triggerPayload: Record<string, unknown>,
  executionId: string,
): Promise<void> {
  const suspended = outcome.status === 'SUSPENDED';

  // Pour une exécution planifiée, `lastRunAt` est le repère de minute murale lu
  // par la garde de l'heure d'hiver : la réservation l'a déjà posé, et
  // l'instant de fin (ou de reprise) le décalerait.
  const lastRunAt = scheduledFiredAt(triggerPayload) ? undefined : new Date();
  const failed = outcome.status === 'FAILED';

  const data = {
    status: suspended ? 'WAITING' : failed ? 'FAILED' : 'COMPLETED',
    context: outcome.state as never,
    resumeAt: suspended ? outcome.resumeAt : null,
    nodeVisits: outcome.state.nodeVisits,
    iterations: outcome.state.iterations,
    error: failed ? outcome.error.slice(0, 1000) : null,
    completedAt: suspended ? null : new Date(),
  };

  await prisma.workflowExecution.update({ where: { id: executionId }, data });
  await writeSteps(executionId, outcome.steps);

  // Les compteurs du workflow ne bougent qu'une fois l'exécution terminée :
  // une suspension n'est ni un succès ni un échec.
  if (!suspended) {
    await countRun({ id: executionId, workflowId, guildId }, failed ? outcome.error : null, lastRunAt);
  }
}

interface ExecutionRef {
  id: string;
  workflowId: string;
  guildId: string;
}

/** Compte une exécution terminée et, en échec, prévient le créateur. */
async function countRun(execution: ExecutionRef, error: string | null, lastRunAt?: Date): Promise<void> {
  const failed = error !== null;

  // Lu avant la mise à jour, qui l'efface ou le remplace : c'est lui qui dit
  // si cet échec ouvre une série.
  const previous = failed
    ? await prisma.workflow.findUnique({ where: { id: execution.workflowId }, select: { lastError: true, name: true, createdById: true } })
    : null;

  await prisma.workflow.update({
    where: { id: execution.workflowId },
    data: {
      runCount: { increment: 1 },
      successCount: failed ? undefined : { increment: 1 },
      failureCount: failed ? { increment: 1 } : undefined,
      lastRunAt,
      lastError: failed ? error.slice(0, 500) : null,
    },
  });

  if (failed && previous) {
    void alertWorkflowFailure(execution.guildId, execution.workflowId, execution.id, previous, error);
  }
}

/**
 * Clôt en échec une exécution encore « en cours », comptée et signalée comme
 * les autres. `where` resserre la condition ; sans effet si elle n'est plus remplie.
 */
async function failRunningExecution(execution: ExecutionRef, error: string, where: Prisma.WorkflowExecutionWhereInput = {}): Promise<void> {
  try {
    const { count } = await prisma.workflowExecution.updateMany({
      where: { ...where, id: execution.id, status: 'RUNNING' },
      data: { status: 'FAILED', resumeAt: null, completedAt: new Date(), error: error.slice(0, 1000) },
    });
    if (count > 0) await countRun(execution, error);
  } catch (err) {
    logger.error('Workflow', `Clôture en échec impossible pour l'exécution ${execution.id} :`, err);
  }
}

/**
 * Prévient le créateur d'une automatisation qui vient de casser, une fois par
 * série (cf. `failureAlertFor`). Le lien ouvre le rejeu de l'exécution, d'où
 * l'étape fautive se corrige.
 *
 * Jamais bloquant : une alerte perdue ne doit pas faire échouer l'exécution
 * qu'elle signale.
 */
async function alertWorkflowFailure(
  guildId: string,
  workflowId: string,
  executionId: string,
  previous: { lastError: string | null; name: string; createdById: string | null },
  error: string,
): Promise<void> {
  const userId = failureAlertFor({ previousLastError: previous.lastError, createdById: previous.createdById });
  if (!userId) return;
  try {
    // Import dynamique : le service de notifications tire l'API, qui
    // importe ce fichier.
    const { notify, dashboardLink } = await import('../../notifications/notifyService.js');
    const locale = await resolveGuildLocale(guildId);
    await notify({
      guildId,
      userId,
      kind: 'system.workflow_failed',
      title: m.ntf_workflow_failed_title({ name: previous.name }, { locale }),
      message: m.ntf_workflow_failed_message({ error: error.slice(0, 300) }, { locale }),
      severity: 'WARNING',
      // Absolu : un chemin relatif n'est gardé que pour un membre du module
      // Staff, et le propriétaire qui crée ses automatisations n'y est pas
      // forcément.
      link: dashboardLink(failureAlertLink(workflowId, executionId), guildId),
      groupKey: `workflow-failed:${workflowId}`,
    });
  } catch (err) {
    logger.warn('Workflow', `Alerte d'échec non envoyée pour ${workflowId} :`, err);
  }
}

// ============================================================================
// REPRISE DES EXÉCUTIONS SUSPENDUES
// ============================================================================

/** Exécutions reprises par passage ; le reste attend la minute suivante. */
const RESUME_BATCH_SIZE = 50;

/**
 * Durée pendant laquelle une exécution reprise est réputée en cours. Bien
 * au-delà du budget d'exécution (quinze secondes entre deux nœuds) : passé ce
 * délai, le processus qui la portait s'est arrêté en route.
 */
const RUNNING_LEASE_MS = 15 * 60_000;

const INTERRUPTED_ERROR =
  'Interrompue : le bot s\'est arrêté pendant l\'exécution. Les étapes déjà faites ne sont pas rejouées.';

/**
 * Clôt les exécutions restées « en cours » au-delà de leur bail.
 *
 * L'exécution est marquée en cours avant d'être lancée ou reprise ; si le bot
 * s'arrête à ce moment, personne ne la terminait et elle restait affichée en
 * cours pour toujours. Elle est close en échec plutôt que relancée : une partie
 * de ses actions a pu s'exécuter, et les rejouer donnerait deux fois un rôle ou
 * des pièces. Une ligne sans échéance vient d'une version qui n'en posait pas :
 * tout processus qui la portait a forcément redémarré depuis.
 */
async function closeInterruptedExecutions(guildIds: string[]): Promise<void> {
  const now = new Date();
  const stale = await prisma.workflowExecution.findMany({
    where: {
      status: 'RUNNING',
      guildId: { in: guildIds },
      OR: [{ resumeAt: null }, { resumeAt: { lte: now } }],
    },
    select: { id: true, workflowId: true, guildId: true, resumeAt: true },
    take: RESUME_BATCH_SIZE,
  });

  for (const execution of stale) {
    // Le bail relu fait partie du filtre : une exécution prolongée entre la
    // lecture et l'écriture n'est pas close.
    await failRunningExecution(execution, INTERRUPTED_ERROR, { resumeAt: execution.resumeAt });
  }
}

/** Serveur où reprendre l'exécution : dans un réseau, sa ligne est rangée sous le principal. */
function executionGuildId(execution: { guildId: string; context: unknown }): string {
  return (execution.context as ExecutionState | null)?.originGuildId ?? execution.guildId;
}

/**
 * Relance les exécutions dont l'attente est écoulée.
 *
 * Appelée par un cron : c'est ce qui rend un nœud « Attendre » fiable au-delà
 * d'un redémarrage du bot, contrairement à une minuterie en mémoire.
 *
 * Le lot est pris parmi les serveurs de ce processus, les plus en retard
 * d'abord. Sans ce filtre, cinquante exécutions dues sur les serveurs d'un
 * autre shard remplissaient le lot à chaque passage : elles étaient ignorées,
 * et celles de ce processus n'étaient jamais atteintes.
 */
export async function resumePendingExecutions(client: Client): Promise<void> {
  const guildIds = [...client.guilds.cache.keys()];
  if (guildIds.length === 0) return;

  const primaries = await primaryGuilds(prisma, guildIds);
  const dataGuildIds = [...new Set([...guildIds, ...primaries.values()])];

  await closeInterruptedExecutions(dataGuildIds);

  // Le serveur d'origine n'est connu qu'une fois la ligne lue : on lit plus
  // large, puis on ne garde que ceux de ce processus.
  // shortcut: une origine quittée par le bot reste en tête du lot ; une colonne indexée s'impose si elles s'accumulent.
  const due = (await prisma.workflowExecution.findMany({
    where: { status: 'WAITING', resumeAt: { lte: new Date() }, guildId: { in: dataGuildIds } },
    include: { workflow: true },
    orderBy: { resumeAt: 'asc' },
    take: RESUME_BATCH_SIZE * 4,
  })).filter((execution) => client.guilds.cache.has(executionGuildId(execution))).slice(0, RESUME_BATCH_SIZE);

  for (const execution of due) {
    // Une erreur avant la réservation (base indisponible) ne doit pas clore une
    // exécution qu'on n'a jamais reprise : elle reste en attente pour le
    // passage suivant.
    let claimed = false;
    try {
      const guild = client.guilds.cache.get(executionGuildId(execution));
      if (!guild) continue;

      const moduleOn = await isModuleEnabled(guild.id, 'workflows');
      if (!execution.workflow.enabled || !moduleOn) {
        await prisma.workflowExecution.updateMany({
          where: { id: execution.id, status: 'WAITING' },
          data: { status: 'CANCELLED', completedAt: new Date(), error: moduleOn ? 'Workflow désactivé pendant l\'attente.' : 'Automatisations désactivées sur le serveur pendant l\'attente.' },
        });
        continue;
      }

      // Réservation conditionnelle : un même serveur peut être vu par deux
      // processus (shard qui se reconnecte, bot principal et instance en marque
      // blanche présents tous les deux). Seul celui dont l'écriture trouve
      // encore l'exécution en attente la reprend.
      // En cours, `resumeAt` porte le bail : voir `closeInterruptedExecutions`.
      const { count } = await prisma.workflowExecution.updateMany({
        where: { id: execution.id, status: 'WAITING' },
        data: { status: 'RUNNING', resumeAt: new Date(Date.now() + RUNNING_LEASE_MS) },
      });
      if (count === 0) continue;
      claimed = true;

      const state = execution.context as unknown as ExecutionState;
      // Une exécution enregistrée avant l'introduction du compteur n'en porte
      // pas : on la place à l'intérieur d'une automatisation plutôt qu'à la
      // racine, ce qui lui laisse de quoi enchaîner sans repartir de zéro.
      const depth = typeof state?.cascadeDepth === 'number' ? state.cascadeDepth : 1;

      const outcome = await runWithCascadeDepth(depth, () => runWorkflow({
        graph: execution.workflow.graph as unknown as WorkflowGraph,
        effects: createWorkflowEffects(guild, execution.workflowId),
        state,
      }));

      // Un second « Attendre » repasse par ici : la profondeur doit survivre à
      // chaque reprise, pas seulement à la première.
      outcome.state.cascadeDepth = depth;
      outcome.state.originGuildId = guild.id;

      await persistOutcome(
        execution.workflowId,
        execution.guildId,
        outcome,
        (execution.triggerPayload as Record<string, unknown>) ?? {},
        execution.id,
      );
    } catch (error) {
      logger.error('Workflow', `Échec de la reprise de l'exécution ${execution.id}:`, error);
      if (!claimed) continue;
      await failRunningExecution(execution, String(error));
    }
  }
}

// ============================================================================
// PURGE DU JOURNAL
// ============================================================================

/**
 * Durée de conservation du journal. Une exécution porte le payload de son
 * déclencheur, donc le contenu des messages, y compris supprimés : le garder
 * indéfiniment n'est ni tenable en volume ni défendable pour les membres.
 */
export const WORKFLOW_EXECUTION_RETENTION_DAYS = 30;
const EXECUTION_RETENTION_DAYS = WORKFLOW_EXECUTION_RETENTION_DAYS;

/**
 * Plafond par workflow, en plus de la durée : un déclencheur sur chaque message
 * d'un serveur actif produit des centaines de milliers de lignes en trente
 * jours, bien plus qu'on n'en consultera jamais.
 */
const EXECUTIONS_KEPT_PER_WORKFLOW = 1000;

/** Les exécutions en attente ou en cours portent un état qu'il faut reprendre. */
const FINISHED_STATUSES = ['COMPLETED', 'FAILED', 'CANCELLED'];

/** Suppression par lots : un seul DELETE sur la table entière la verrouillerait. */
const PRUNE_BATCH_SIZE = 2000;

async function deleteExecutionsInBatches(where: Prisma.WorkflowExecutionWhereInput): Promise<number> {
  let deleted = 0;
  for (; ;) {
    const batch = await prisma.workflowExecution.findMany({ where, select: { id: true }, take: PRUNE_BATCH_SIZE });
    if (batch.length === 0) return deleted;

    const { count } = await prisma.workflowExecution.deleteMany({
      where: { id: { in: batch.map((row) => row.id) } },
    });
    deleted += count;
    if (batch.length < PRUNE_BATCH_SIZE) return deleted;
  }
}

/**
 * Efface, workflow par workflow, les exécutions terminées trop anciennes ou au
 * delà du plafond. Le filtre porte toujours sur un `workflowId` : c'est ce qui
 * sert l'index `[workflowId, startedAt]`, sans lequel chaque lot relirait la
 * table entière. Les étapes suivent par la cascade de la clé étrangère. Les
 * compteurs du workflow ne bougent pas : ils résument tout l'historique, pas
 * seulement ce qui reste consultable.
 */
export async function pruneWorkflowExecutions(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - EXECUTION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const workflows = await prisma.workflow.findMany({ select: { id: true } });

  let deleted = 0;
  for (const { id: workflowId } of workflows) {
    const oldestKept = await prisma.workflowExecution.findFirst({
      where: { workflowId, status: { in: FINISHED_STATUSES } },
      orderBy: { startedAt: 'desc' },
      skip: EXECUTIONS_KEPT_PER_WORKFLOW - 1,
      select: { startedAt: true },
    });
    const threshold = oldestKept && oldestKept.startedAt > cutoff ? oldestKept.startedAt : cutoff;

    deleted += await deleteExecutionsInBatches({
      workflowId,
      status: { in: FINISHED_STATUSES },
      startedAt: { lt: threshold },
    });
  }

  // Même balayage quotidien pour les délais de récupération échus.
  await pruneExpiredCooldowns(now);

  return deleted;
}

export const EXECUTION_STATUSES = ['RUNNING', 'WAITING', 'COMPLETED', 'FAILED', 'CANCELLED'] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

/**
 * Journal des exécutions, des plus récentes aux plus anciennes.
 *
 * `before` pagine sur la date de départ : la page suivante reprend strictement
 * avant la dernière exécution reçue. `failedStep` nomme le nœud qui a échoué,
 * pour qu'un échec se comprenne sans ouvrir le rejeu.
 */
export async function listExecutions(
  guildId: string,
  workflowId?: string,
  take = 25,
  options: { status?: ExecutionStatus; before?: Date } = {},
) {
  const executions = await prisma.workflowExecution.findMany({
    where: {
      guildId,
      ...(workflowId ? { workflowId } : {}),
      ...(options.status ? { status: options.status } : {}),
      ...(options.before ? { startedAt: { lt: options.before } } : {}),
    },
    orderBy: { startedAt: 'desc' },
    take: Math.min(100, Math.max(1, take)),
    select: {
      id: true, workflowId: true, status: true, error: true,
      nodeVisits: true, iterations: true, resumeAt: true,
      startedAt: true, completedAt: true,
      steps: { where: { status: 'ERROR' }, orderBy: { order: 'desc' }, take: 1, select: { nodeType: true } },
    },
  });

  return executions.map(({ steps, ...execution }) => ({
    ...execution,
    failedStep: steps[0]?.nodeType ?? null,
  }));
}

export async function getExecutionDetail(guildId: string, executionId: string) {
  return prisma.workflowExecution.findFirst({
    where: { id: executionId, guildId },
    include: { steps: { orderBy: { order: 'asc' } } },
  });
}
