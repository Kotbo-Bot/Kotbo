import { EmbedBuilder, type Client } from 'discord.js';
import type { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { COLORS } from '../../utils/embeds.js';
import { notify } from '../notifications/notifyService.js';
import { fetchGuildChannel, isGuildChannel } from '../../utils/panelMessage.js';
import { deliverReminder } from '../../utils/reminderDelivery.js';
import { UserFacingError } from '../../utils/userFacingError.js';

const LINKED_ITEMS = { task: true, call: true, meeting: true } as const;
type DueReminder = Prisma.StaffReminderGetPayload<{ include: typeof LINKED_ITEMS }>;

/** Envoie les rappels arrivés à échéance, pour les serveurs que ce processus voit. Appelé chaque minute. */
export async function processDueReminders(client: Client, now = new Date()) {
  const reminders = await prisma.staffReminder.findMany({
    where: { guildId: { in: [...client.guilds.cache.keys()] }, fired: false, targetTime: { lte: now } },
    include: LINKED_ITEMS,
  });

  for (const reminder of reminders) {
    try {
      const result = await deliverReminder({
        dueAt: reminder.targetTime,
        claim: () => prisma.staffReminder.updateMany({ where: { id: reminder.id, fired: false }, data: { fired: true } }),
        release: () => prisma.staffReminder.updateMany({ where: { id: reminder.id }, data: { fired: false } }),
        send: () => sendReminder(client, reminder),
      }, now);
      if (result.status === 'retry' || result.status === 'dropped') {
        logger.warn('Reminders', `Rappel ${reminder.id} non envoyé (${result.status === 'retry' ? 'nouvel essai' : 'abandonné'}) :`, result.error);
      }
    } catch (err) {
      logger.error('Reminders', `Rappel ${reminder.id} en échec :`, err);
    }
  }
}

/** Publie dans le salon choisi ou, à défaut, en message privé. Lève si la personne n'a rien reçu. */
async function sendReminder(client: Client, reminder: DueReminder): Promise<void> {
  const embed = new EmbedBuilder()
    .setColor(COLORS?.warning || 0xF5A623)
    .setTitle('⏰ Kotbo - Rappel !')
    .setDescription(reminder.message)
    .setTimestamp(reminder.targetTime);

  if (reminder.task) {
    embed.addFields({ name: '📋 Tâche liée', value: `**${reminder.task.title}**\n${reminder.task.description || 'Pas de description'}` });
  } else if (reminder.call) {
    embed.addFields({ name: '📞 Appel lié', value: `**${reminder.call.title}**\n${reminder.call.description || 'Pas de description'}` });
  } else if (reminder.meeting) {
    embed.addFields({ name: '📅 Réunion liée', value: `**${reminder.meeting.title}**\n${reminder.meeting.description || 'Pas de description'}` });
  }

  if (reminder.channelId && await postInChannel(client, reminder, embed)) return;

  const linked = (embed.data.fields ?? []).map((f) => `**${f.name}**\n${f.value}`);
  const { dm, notification } = await notify({
    guildId: reminder.guildId,
    userId: reminder.userId,
    kind: 'planning.reminder',
    title: 'Rappel',
    message: [reminder.message, ...linked].join('\n\n'),
    severity: 'WARNING',
  });
  // Un membre du staff le retrouve dans ses notifications du dashboard même si ses MP sont fermés.
  if (dm === 'failed' && !notification) throw new Error('message privé refusé');
}

/** `false` si le salon a disparu ou refuse le message : le rappel part alors en message privé. */
async function postInChannel(client: Client, reminder: DueReminder, embed: EmbedBuilder): Promise<boolean> {
  const channel = await fetchGuildChannel(client, reminder.guildId, reminder.channelId);
  if (!channel?.isSendable()) return false;
  try {
    await channel.send({
      content: `🔔 <@${reminder.userId}>`,
      embeds: [embed],
      // Sans consigne explicite, la conversion V2 des embeds neutralise la mention.
      allowedMentions: { parse: [], users: [reminder.userId] },
    });
    return true;
  } catch (err) {
    logger.warn('Reminders', `Salon ${reminder.channelId} fermé au rappel ${reminder.id}, envoi en message privé :`, err);
    return false;
  }
}

export async function getGuildReminders(guildId: string, userId: string) {
  return prisma.staffReminder.findMany({
    where: {
      guildId,
      userId,
      fired: false
    },
    orderBy: {
      targetTime: 'asc'
    }
  });
}

export async function createReminder(data: {
  guildId: string;
  userId: string;
  channelId?: string | null;
  message: string;
  targetTime: Date;
  taskId?: string | null;
  callId?: string | null;
  meetingId?: string | null;
}) {
  // Salon et éléments liés doivent appartenir à ce serveur : sinon le rappel publierait dans un
  // autre serveur ou recopierait le titre et la description d'une réunion privée d'ailleurs.
  if (data.channelId && !(await isGuildChannel(data.guildId, data.channelId))) {
    throw new UserFacingError('Salon introuvable sur ce serveur.');
  }
  const owned = async (id: string | null | undefined, find: (id: string) => Promise<unknown>) =>
    !id || Boolean(await find(id));
  const inGuild = { guildId: data.guildId };
  if (
    !(await owned(data.taskId, (id) => prisma.staffTask.findFirst({ where: { id, ...inGuild }, select: { id: true } }))) ||
    !(await owned(data.callId, (id) => prisma.staffCall.findFirst({ where: { id, ...inGuild }, select: { id: true } }))) ||
    !(await owned(data.meetingId, (id) => prisma.staffMeeting.findFirst({ where: { id, ...inGuild }, select: { id: true } })))
  ) {
    throw new UserFacingError('Élément du planning introuvable sur ce serveur.');
  }

  return prisma.staffReminder.create({
    data: {
      guildId: data.guildId,
      userId: data.userId,
      channelId: data.channelId ?? null,
      message: data.message,
      targetTime: data.targetTime,
      taskId: data.taskId ?? null,
      callId: data.callId ?? null,
      meetingId: data.meetingId ?? null
    }
  });
}

export async function deleteReminder(id: string, userId: string) {
  const reminder = await prisma.staffReminder.findUnique({
    where: { id }
  });

  if (!reminder || reminder.userId !== userId) {
    throw new Error('Rappel introuvable ou accès non autorisé');
  }

  return prisma.staffReminder.delete({
    where: { id }
  });
}
