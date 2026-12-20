import { Client, EmbedBuilder, type ColorResolvable, type Guild, type GuildBasedChannel } from 'discord.js';
import cron from 'node-cron';
import { ScheduledTask } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { isInstanceBlocked } from './instanceBlock.js';
import { missingScheduledTaskTarget, type ScheduledTaskType } from '@kotbo/shared';
import { isLockable, lockChannel, unlockChannel, type LockableChannel } from '../moderation/lockdownService.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const activeCronJobs = new Map<string, cron.ScheduledTask>();

const MISSING_TARGET_ERRORS = {
  channel: 'Choisissez le salon de cette tâche',
  giveawayTemplate: 'Choisissez le modèle de giveaway à lancer',
  xpBoost: 'Indiquez le multiplicateur et la durée du boost d\'XP',
} as const;

/**
 * Refuse une tâche qui échouerait à l'heure dite : cible manquante, ou modèle
 * de giveaway d'un autre serveur. Renvoie le message d'erreur, sinon `null`.
 */
export async function scheduledTaskTargetError(
  guildId: string,
  task: {
    type: ScheduledTaskType;
    targetId: string | null;
    giveawayTemplateId: string | null;
    xpBoostMultiplier?: number | null;
    xpBoostHours?: number | null;
  },
): Promise<string | null> {
  const missing = missingScheduledTaskTarget(task);
  if (missing) return MISSING_TARGET_ERRORS[missing];
  if (task.type === 'LAUNCH_GIVEAWAY' && task.giveawayTemplateId) {
    const template = await prisma.giveawayTemplate.findFirst({ where: { id: task.giveawayTemplateId, guildId }, select: { id: true } });
    if (!template) return 'Modèle de giveaway introuvable sur ce serveur';
  }
  return null;
}

export async function initializeScheduler(client: Client): Promise<void> {
  logger.info('Scheduler', 'Initialisation du service de planification...');
  
  // Arrêter proprement les tâches existantes
  for (const job of activeCronJobs.values()) {
    job.stop();
  }
  activeCronJobs.clear();

  try {
    const activeTasks = await prisma.scheduledTask.findMany({
      where: { enabled: true }
    });

    logger.info('Scheduler', `${activeTasks.length} tâche(s) planifiée(s) active(s) trouvée(s).`);

    for (const task of activeTasks) {
      await startSchedule(client, task);
    }
  } catch (error) {
    logger.error('Scheduler', "Erreur lors de l'initialisation du planificateur:", error);
  }
}

export async function startSchedule(client: Client, task: ScheduledTask): Promise<void> {
  // Arrêter l'ancienne planification si elle existe déjà
  if (activeCronJobs.has(task.id)) {
    activeCronJobs.get(task.id)!.stop();
    activeCronJobs.delete(task.id);
  }

  // Planifiée par le seul shard qui a son serveur : chaque autre shard l'exécuterait une fois de plus.
  if (!task.enabled || !client.guilds.cache.has(task.guildId)) return;

  // Valider l'expression cron
  if (!cron.validate(task.cron)) {
    logger.error('Scheduler', `Expression cron invalide "${task.cron}" pour la tâche "${task.name}" (${task.id})`);
    return;
  }

  try {
    const job = cron.schedule(task.cron, async () => {
      // Instance bloquée : les tâches programmées des serveurs ne partent plus.
      if (isInstanceBlocked()) return;
      try {
        await executeSchedule(client, task.id);
      } catch (err) {
        logger.error('Scheduler', `Erreur lors de l'exécution automatique de la tâche ${task.id}:`, err);
      }
    });

    activeCronJobs.set(task.id, job);
    logger.info('Scheduler', `Tâche "${task.name}" (${task.id}) planifiée avec le motif : "${task.cron}"`);
  } catch (error) {
    logger.error('Scheduler', `Impossible de planifier la tâche ${task.id}:`, error);
  }
}

export function stopSchedule(scheduleId: string): void {
  if (activeCronJobs.has(scheduleId)) {
    activeCronJobs.get(scheduleId)!.stop();
    activeCronJobs.delete(scheduleId);
    logger.info('Scheduler', `Tâche planifiée arrêtée et retirée de la mémoire : ${scheduleId}`);
  }
}

export async function reloadSchedule(client: Client, scheduleId: string): Promise<void> {
  stopSchedule(scheduleId);
  
  const task = await prisma.scheduledTask.findUnique({
    where: { id: scheduleId }
  });

  if (task && task.enabled) {
    await startSchedule(client, task);
  }
}

/**
 * Recharge la tâche dans chaque shard : seul celui de son serveur la planifie,
 * alors que l'API (dashboard, MCP) n'écrit que depuis le shard 0.
 */
export async function reloadScheduleAcrossShards(client: Client, scheduleId: string): Promise<void> {
  if (!client.shard) return reloadSchedule(client, scheduleId);
  // Le corps est sérialisé puis exécuté dans chaque shard : il recharge ce module par son URL.
  await client.shard.broadcastEval(async (shardClient, context) => {
    const { reloadSchedule } = await import(context.servicePath);
    await reloadSchedule(shardClient, context.scheduleId);
  }, { context: { servicePath: import.meta.url, scheduleId } }).catch((err: unknown) => {
    logger.error('Scheduler', `Rechargement de la tâche ${scheduleId} non propagé à tous les shards :`, err);
  });
}

/** Forme attendue de `messageEmbed`. Tout champ absent est simplement ignore. */
type ScheduledEmbed = {
  title?: unknown;
  description?: unknown;
  color?: unknown;
  imageUrl?: unknown;
};

/**
 * Poste le message d'une tache `SEND_MESSAGE` dans son salon cible.
 *
 * Les mentions sont coupees par defaut : une tache qui se repete chaque jour ne
 * doit pas pouvoir pinger tout le serveur parce que quelqu'un a colle un
 * `@everyone` dans le texte. `allowMentions` reouvre la porte volontairement.
 */
async function sendScheduledMessage(guild: Guild, schedule: ScheduledTask): Promise<void> {
  if (!schedule.targetId) throw new Error('Salon de destination manquant pour le message programmé');

  const channel = await guild.channels.fetch(schedule.targetId).catch(() => null);
  if (!channel) throw new Error(`Salon de destination ${schedule.targetId} non trouvé`);
  if (!channel.isTextBased()) throw new Error(`Le salon ${schedule.targetId} doit être un salon textuel`);

  const content = schedule.message?.trim() || undefined;
  const raw = (schedule.messageEmbed ?? null) as ScheduledEmbed | null;

  const embeds: EmbedBuilder[] = [];
  if (raw && typeof raw === 'object') {
    const embed = new EmbedBuilder();
    let filled = false;

    if (typeof raw.title === 'string' && raw.title.trim()) {
      embed.setTitle(raw.title.trim().slice(0, 256));
      filled = true;
    }
    if (typeof raw.description === 'string' && raw.description.trim()) {
      embed.setDescription(raw.description.trim().slice(0, 4096));
      filled = true;
    }
    if (typeof raw.imageUrl === 'string' && /^https:\/\//.test(raw.imageUrl)) {
      embed.setImage(raw.imageUrl);
      filled = true;
    }
    if (typeof raw.color === 'string' && /^#[0-9a-f]{6}$/i.test(raw.color)) {
      embed.setColor(raw.color as ColorResolvable);
    }

    if (filled) embeds.push(embed);
  }

  if (!content && embeds.length === 0) {
    throw new Error('Le message programmé est vide : ni texte ni embed');
  }

  await channel.send({
    content,
    embeds,
    allowedMentions: schedule.allowMentions ? undefined : { parse: [] },
  });
}

/**
 * Début de la raison posée sur les verrous des tâches planifiées. L'ouverture
 * planifiée ne lève que ceux-là : un salon fermé par la modération pendant un
 * raid ne doit pas rouvrir parce qu'il est huit heures.
 */
export const SCHEDULED_LOCK_REASON = 'Tâche planifiée';

async function fetchLockableTarget(guild: Guild, schedule: ScheduledTask): Promise<LockableChannel> {
  if (!schedule.targetId) throw new Error('Salon cible manquant');
  const channel = await guild.channels.fetch(schedule.targetId).catch(() => null);
  if (!channel || channel.isThread() || !isLockable(channel)) {
    throw new Error(`Salon ${schedule.targetId} introuvable ou impossible à verrouiller`);
  }
  return channel;
}

/**
 * Message facultatif de la tâche, posté après la fermeture ou la réouverture.
 * Le verrou laisse au bot le droit d'écrire. Jamais de mention : le réglage
 * n'existe que pour l'envoi de message. Un envoi refusé ne fait pas échouer la
 * tâche : le salon a bien été fermé ou rouvert.
 */
async function postChannelNotice(channel: GuildBasedChannel | null, schedule: ScheduledTask): Promise<void> {
  const content = schedule.message?.trim();
  if (!content || !channel?.isSendable()) return;
  await channel.send({ content, allowedMentions: { parse: [] } }).catch((err: unknown) => {
    logger.warn('Scheduler', `Message de la tâche "${schedule.name}" refusé dans ${schedule.targetId} :`, err);
  });
}

/** Ferme le salon en gardant son état d'origine, que l'ouverture rendra à l'identique. */
async function lockScheduledChannel(client: Client, guild: Guild, schedule: ScheduledTask): Promise<void> {
  const channel = await fetchLockableTarget(guild, schedule);
  const outcome = await lockChannel(channel, client.user!.id, `${SCHEDULED_LOCK_REASON} : ${schedule.name}`);
  // `already` : déjà fermé, par une tâche ou par la modération ; rien à faire.
  if (outcome === 'failed') {
    throw new Error(`Verrouillage refusé sur ${channel.id} : il faut au bot la permission Gérer les rôles dans ce salon`);
  }
  if (outcome === 'locked') await postChannelNotice(channel, schedule);
}

/** Rouvre le salon, seulement s'il a été fermé par une tâche planifiée. */
async function unlockScheduledChannel(client: Client, guild: Guild, schedule: ScheduledTask): Promise<void> {
  if (!schedule.targetId) throw new Error('Salon cible manquant');
  const lock = await prisma.channelLockdown.findUnique({
    where: { guildId_channelId: { guildId: guild.id, channelId: schedule.targetId } },
    select: { reason: true, lockedById: true },
  });
  if (!lock) return;
  if (lock.lockedById !== client.user!.id || !lock.reason?.startsWith(SCHEDULED_LOCK_REASON)) {
    logger.warn('Scheduler', `Salon ${schedule.targetId} fermé par la modération : la tâche "${schedule.name}" le laisse fermé`);
    return;
  }
  const outcome = await unlockChannel(guild, schedule.targetId);
  if (outcome === 'failed') {
    throw new Error(`Déverrouillage refusé sur ${schedule.targetId}`);
  }
  if (outcome === 'unlocked') {
    await postChannelNotice(await guild.channels.fetch(schedule.targetId).catch(() => null), schedule);
  }
}

/** Lance un boost d'XP qui porte le nom de la tâche, pour sa durée. */
async function launchScheduledXpBoost(client: Client, guild: Guild, schedule: ScheduledTask): Promise<void> {
  const { xpBoostMultiplier: multiplier, xpBoostHours: hours } = schedule;
  if (missingScheduledTaskTarget({ type: 'LAUNCH_XP_BOOST', targetId: schedule.targetId, giveawayTemplateId: null, xpBoostMultiplier: multiplier, xpBoostHours: hours })) {
    throw new Error(MISSING_TARGET_ERRORS.xpBoost);
  }
  const startsAt = new Date();
  const { createXpBoost } = await import('../progression/xpBoostService.js');
  await createXpBoost(guild.id, {
    multiplier: multiplier!,
    startsAt,
    endsAt: new Date(startsAt.getTime() + hours! * 3_600_000),
    label: schedule.name,
    announceChannelId: schedule.targetId,
  }, client.user!.id);
}

export async function executeSchedule(client: Client, scheduleId: string): Promise<void> {
  const schedule = await prisma.scheduledTask.findUnique({
    where: { id: scheduleId }
  });
  
  if (!schedule) return;

  // Le cache seul : l'API REST rendrait le serveur à n'importe quel shard.
  const guild = client.guilds.cache.get(schedule.guildId);
  if (!guild) {
    logger.warn('Scheduler', `Serveur ${schedule.guildId} introuvable pour la tâche planifiée ${schedule.id}`);
    return;
  }

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);

  logger.info('Scheduler', `Début d'exécution de la tâche "${schedule.name}" (${schedule.type}) pour le serveur "${guild.name}"`);

  try {
    if (schedule.type === 'CHANNEL_RESET') {
      if (!schedule.targetId) throw new Error("ID du salon cible manquant pour la réinitialisation");
      const channel = await guild.channels.fetch(schedule.targetId).catch(() => null);
      if (!channel) throw new Error(`Salon cible ${schedule.targetId} non trouvé`);

      if (channel.isThread()) {
        throw new Error(`La réinitialisation de salons de type thread n'est pas supportée (salon ${channel.id})`);
      }
      
      const newChannel = await channel.clone({
        reason: m.x11_schedule_reset_reason({ name: schedule.name }, { locale })
      });
      await channel.delete(m.x11_schedule_reset_reason({ name: schedule.name }, { locale }));
      
      if (newChannel.isTextBased()) {
        await newChannel.send({
          content: m.x11_schedule_reset_notice({ name: schedule.name }, { locale })
        }).catch(() => null);
      }
    } else if (schedule.type === 'SERVER_BACKUP') {
      const { createBackup } = await import('./backupService.js');
      const backupOptions = {
        name: schedule.name,
        description: m.x11_schedule_backup_description({ cron: schedule.cron }, { locale }),
        includeMessages: false,
        includeMembers: true,
        includeRoles: true,
        includeChannels: true,
        includeEmojis: true,
        includeStickers: true,
        createdByUserId: client.user!.id,
        createdByUsername: client.user!.username,
        createdByTag: '0000',
        rotate: true,
      };
      await createBackup(guild, backupOptions);
    } else if (schedule.type === 'DATA_EXPORT') {
      if (!schedule.targetId) throw new Error("ID du salon cible manquant pour l'export");
      const channel = await guild.channels.fetch(schedule.targetId).catch(() => null);
      if (!channel) throw new Error(`Salon de destination ${schedule.targetId} non trouvé`);
      if (!channel.isTextBased()) throw new Error(`Le salon de destination ${schedule.targetId} doit être un salon textuel`);

      // Les cinq lectures sont indépendantes : les enchaîner ajoutait quatre
      // allers-retours inutiles au temps d'export. Aucune n'est bornée, et
      // c'est volontaire : un export tronqué en silence serait pire que lent.
      const [memberProfiles, sanctions, tickets, suggestions, memberLevels] = await Promise.all([
        prisma.memberProfile.findMany({ where: { guildId: guild.id } }),
        prisma.sanction.findMany({ where: { guildId: guild.id } }),
        prisma.ticket.findMany({ where: { guildId: guild.id } }),
        prisma.suggestion.findMany({ where: { guildId: guild.id } }),
        prisma.memberLevel.findMany({ where: { guildId: guild.id } }),
      ]);

      const exportData = {
        exportDate: new Date().toISOString(),
        guildId: guild.id,
        guildName: guild.name,
        stats: {
          membersCount: memberProfiles.length,
          sanctionsCount: sanctions.length,
          ticketsCount: tickets.length,
          suggestionsCount: suggestions.length,
          levelsCount: memberLevels.length,
        },
        data: {
          memberProfiles,
          sanctions,
          tickets,
          suggestions,
          memberLevels,
        }
      };

      const buffer = Buffer.from(JSON.stringify(exportData, null, 2), 'utf-8');
      await channel.send({
        content: m.x11_schedule_export_done({ name: schedule.name }, { locale }),
        files: [{
          attachment: buffer,
          name: `kotbo_export_${guild.id}_${Date.now()}.json`
        }]
      });
    } else if (schedule.type === 'SEND_MESSAGE') {
      await sendScheduledMessage(guild, schedule);
    } else if (schedule.type === 'LAUNCH_GIVEAWAY') {
      if (!schedule.giveawayTemplateId) throw new Error('Modèle de giveaway supprimé : choisissez-en un autre pour cette tâche');
      const { launchGiveawayTemplate } = await import('../features/giveawayTemplateService.js');
      await launchGiveawayTemplate(client, guild.id, schedule.giveawayTemplateId, schedule.targetId);
    } else if (schedule.type === 'LAUNCH_XP_BOOST') {
      await launchScheduledXpBoost(client, guild, schedule);
    } else if (schedule.type === 'CHANNEL_LOCK') {
      await lockScheduledChannel(client, guild, schedule);
    } else if (schedule.type === 'CHANNEL_UNLOCK') {
      await unlockScheduledChannel(client, guild, schedule);
    } else {
      throw new Error(`Type de tâche planifiée inconnu : ${schedule.type}`);
    }

    // Une tâche à usage unique s'éteint dès qu'elle a servi : son expression
    // cron désigne une date précise, elle se redéclencherait sinon l'an prochain.
    await prisma.scheduledTask.update({
      where: { id: scheduleId },
      data: { lastRun: new Date(), ...(schedule.runOnce ? { enabled: false } : {}) }
    });

    if (schedule.runOnce) stopSchedule(scheduleId);

    logger.info('Scheduler', `Tâche "${schedule.name}" exécutée avec succès`);
  } catch (error) {
    logger.error('Scheduler', `Erreur lors de l'exécution de la tâche planifiée ${schedule.id}:`, error);
    throw error;
  }
}
