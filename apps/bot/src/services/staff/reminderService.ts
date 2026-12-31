import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, type ButtonInteraction, type Client } from 'discord.js';
import type { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { deliverOnce } from '../../utils/deliverOnce.js';
import { COLORS, EMBED_FIELD_VALUE_MAX, truncate } from '../../utils/embeds.js';
import * as m from '../../lib/paraglide/messages.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import { resolveGuildTimezone } from '../../utils/timezone.js';
import { notify, notifyMany } from '../notifications/notifyService.js';
import { fetchGuildChannel, isGuildChannel } from '../../utils/panelMessage.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import { nextOccurrence, parseReminderRepeat, type ReminderRepeat } from './reminderRepeat.js';

const LINKED_ITEMS = { task: true, call: true, meeting: true } as const;
type DueReminder = Prisma.StaffReminderGetPayload<{ include: typeof LINKED_ITEMS }>;

/** Envoie les rappels arrivés à échéance, pour les serveurs que ce processus voit. Appelé chaque minute. */
export async function processDueReminders(client: Client, now = new Date()) {
  const reminders = await prisma.staffReminder.findMany({
    where: { guildId: { in: [...client.guilds.cache.keys()] }, fired: false, targetTime: { lte: now } },
    include: LINKED_ITEMS,
  });

  for (const reminder of reminders) {
    const { targetTime } = reminder;
    const repeat = parseReminderRepeat(reminder.repeat);
    // Un rappel répété n'est jamais « envoyé » : le réserver, c'est passer à l'échéance suivante.
    const claimed = repeat
      ? { targetTime: nextOccurrence(reminder.repeatFrom ?? targetTime, repeat, await resolveGuildTimezone(reminder.guildId), now) }
      : { fired: true };
    await deliverOnce({
      source: 'Reminders',
      label: `Rappel ${reminder.id}`,
      dueAt: targetTime,
      claim: () => prisma.staffReminder.updateMany({ where: { id: reminder.id, fired: false, targetTime }, data: claimed }),
      release: () => prisma.staffReminder.updateMany({ where: { id: reminder.id }, data: { fired: false, targetTime } }),
      send: () => sendReminder(client, reminder),
    }, now);
  }
}

/** Un appel créé ou déplacé trop loin dans le passé n'est plus annoncé. */
const CALL_START_GRACE_MS = 10 * 60_000;

/** Prévient en MP le créateur et les invités d'un appel qui commence. Appelé chaque minute. */
export async function notifyStartingCalls(client: Client, now = new Date()) {
  const calls = await prisma.staffCall.findMany({
    where: {
      guildId: { in: [...client.guilds.cache.keys()] },
      status: { in: ['SCHEDULED', 'ACTIVE'] },
      startNotifiedAt: null,
      scheduledAt: { lte: now, gt: new Date(now.getTime() - CALL_START_GRACE_MS) },
    },
    include: { creator: true, invitees: { include: { staffMember: true } } },
  });

  for (const call of calls) {
    const { count } = await prisma.staffCall.updateMany({ where: { id: call.id, startNotifiedAt: null }, data: { startNotifiedAt: now } });
    if (!count) continue;
    const o = { locale: await resolveGuildLocale(call.guildId) };
    const lines = [m.ntf_call_started_body({ title: call.title }, o)];
    if (call.discordChannelId) lines.push(m.ntf_call_started_channel({ channel: `<#${call.discordChannelId}>` }, o));
    await notifyMany([call.creator.userId, ...call.invitees.map((i) => i.staffMember.userId)], {
      guildId: call.guildId,
      kind: 'planning.call_started',
      title: m.ntf_call_started_title({}, o),
      message: lines.join('\n'),
      link: '/planning',
    });
  }
}

/** Publie dans le salon choisi ou, à défaut, en message privé. Lève si la personne n'a rien reçu. */
async function sendReminder(client: Client, reminder: DueReminder): Promise<void> {
  const locale = await resolveGuildLocale(reminder.guildId, client.guilds.cache.get(reminder.guildId)?.preferredLocale);
  const noDescription = m.x9_reminder_no_description({}, { locale });
  const embed = new EmbedBuilder()
    .setColor(COLORS?.warning || 0xF5A623)
    .setTitle(m.x9_reminder_title({}, { locale }))
    .setDescription(truncate(reminder.message, 4000))
    .setTimestamp(reminder.targetTime);

  // Trop long, Discord refuserait le message entier et le rappel serait perdu.
  const linkedText = (item: { title: string; description: string | null }) =>
    truncate(`**${item.title}**\n${item.description || noDescription}`, EMBED_FIELD_VALUE_MAX);

  if (reminder.task) {
    embed.addFields({ name: m.x9_reminder_linked_task({}, { locale }), value: linkedText(reminder.task) });
  } else if (reminder.call) {
    embed.addFields({ name: m.x9_reminder_linked_call({}, { locale }), value: linkedText(reminder.call) });
  } else if (reminder.meeting) {
    embed.addFields({ name: m.x9_reminder_linked_meeting({}, { locale }), value: linkedText(reminder.meeting) });
  }

  const buttons = snoozeButtons(reminder.id, locale);
  if (reminder.channelId && await postInChannel(client, reminder, embed, buttons)) return;

  const linked = (embed.data.fields ?? []).map((f) => `**${f.name}**\n${f.value}`);
  const { dm, notification } = await notify({
    guildId: reminder.guildId,
    userId: reminder.userId,
    kind: 'planning.reminder',
    title: m.x9_reminder_notify_title({}, { locale }),
    message: [reminder.message, ...linked].join('\n\n'),
    severity: 'WARNING',
    buttons,
  });
  // Un membre du staff le retrouve dans ses notifications du dashboard même si ses MP sont fermés.
  if (dm === 'failed' && !notification) throw new Error('message privé refusé');
}

/** `false` si le salon a disparu ou refuse le message : le rappel part alors en message privé. */
async function postInChannel(client: Client, reminder: DueReminder, embed: EmbedBuilder, buttons: ButtonBuilder[]): Promise<boolean> {
  const channel = await fetchGuildChannel(client, reminder.guildId, reminder.channelId);
  if (!channel?.isSendable()) return false;
  try {
    await channel.send({
      content: `🔔 <@${reminder.userId}>`,
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)],
      // Sans consigne explicite, la conversion V2 des embeds neutralise la mention.
      allowedMentions: { parse: [], users: [reminder.userId] },
    });
    return true;
  } catch (err) {
    logger.warn('Reminders', `Salon ${reminder.channelId} fermé au rappel ${reminder.id}, envoi en message privé :`, err);
    return false;
  }
}

// ─── Report ─────────────────────────────────────────────────────────────────

const SNOOZE_PREFIX = 'rappel_snooze:';

const SNOOZE_CHOICES = [
  { minutes: 10, label: m.x9_reminder_snooze_10m },
  { minutes: 60, label: m.x9_reminder_snooze_1h },
  { minutes: 24 * 60, label: m.x9_reminder_snooze_1d },
];

function snoozeButtons(reminderId: string, locale: BotLocale): ButtonBuilder[] {
  return SNOOZE_CHOICES.map(({ minutes, label }) => new ButtonBuilder()
    .setCustomId(`${SNOOZE_PREFIX}${reminderId}:${minutes}`)
    .setLabel(label({}, { locale }))
    .setStyle(ButtonStyle.Secondary));
}

/**
 * Reporte un rappel et rend sa nouvelle heure, ou `null` s'il a été supprimé ou
 * appartient à quelqu'un d'autre. Un second clic déplace le même report au lieu
 * d'en ajouter un : un rappel simple est réarmé, un rappel répété garde son
 * rythme et confie le report à une copie unique.
 */
export async function snoozeReminder(id: string, userId: string, minutes: number, now = new Date()): Promise<Date | null> {
  if (!SNOOZE_CHOICES.some((choice) => choice.minutes === minutes)) return null;
  const reminder = await prisma.staffReminder.findUnique({ where: { id } });
  if (!reminder || reminder.userId !== userId) return null;

  const snoozed = { targetTime: new Date(now.getTime() + minutes * 60_000), fired: false };
  if (!reminder.repeat) {
    const { count } = await prisma.staffReminder.updateMany({ where: { id }, data: snoozed });
    return count ? snoozed.targetTime : null;
  }

  const { guildId, channelId, message, taskId, callId, meetingId } = reminder;
  const copyId = `${id}-snooze`;
  await prisma.staffReminder.upsert({
    where: { id: copyId },
    create: { id: copyId, guildId, userId, channelId, message, taskId, callId, meetingId, ...snoozed },
    update: snoozed,
  });
  return snoozed.targetTime;
}

/** Clic sur un bouton de report, dans un salon ou en message privé. */
export async function handleReminderSnooze(interaction: ButtonInteraction): Promise<void> {
  const [id = '', minutes] = interaction.customId.slice(SNOOZE_PREFIX.length).split(':');
  const locale = await getEffectiveLocale(interaction);
  const until = await snoozeReminder(id, interaction.user.id, Number(minutes));
  await interaction.reply({
    content: until
      ? m.x9_reminder_snoozed({ time: `<t:${Math.floor(until.getTime() / 1000)}:R>` }, { locale })
      : m.x9_reminder_snooze_unavailable({}, { locale }),
    flags: [MessageFlags.Ephemeral],
  });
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
  repeat?: ReminderRepeat | null;
  taskId?: string | null;
  callId?: string | null;
  meetingId?: string | null;
}) {
  // Salon et éléments liés doivent appartenir à ce serveur : sinon le rappel publierait dans un
  // autre serveur ou recopierait le titre et la description d'une réunion privée d'ailleurs.
  if (data.channelId && !(await isGuildChannel(data.guildId, data.channelId))) {
    throw new LocalizedError((locale) => m.x9_reminder_err_channel({}, { locale }));
  }
  const owned = async (id: string | null | undefined, find: (id: string) => Promise<unknown>) =>
    !id || Boolean(await find(id));
  const inGuild = { guildId: data.guildId };
  if (
    !(await owned(data.taskId, (id) => prisma.staffTask.findFirst({ where: { id, ...inGuild }, select: { id: true } }))) ||
    !(await owned(data.callId, (id) => prisma.staffCall.findFirst({ where: { id, ...inGuild }, select: { id: true } }))) ||
    !(await owned(data.meetingId, (id) => prisma.staffMeeting.findFirst({ where: { id, ...inGuild }, select: { id: true } })))
  ) {
    throw new LocalizedError((locale) => m.x9_reminder_err_planning({}, { locale }));
  }

  return prisma.staffReminder.create({
    data: {
      guildId: data.guildId,
      userId: data.userId,
      channelId: data.channelId ?? null,
      message: data.message,
      targetTime: data.targetTime,
      repeat: data.repeat ?? null,
      repeatFrom: data.repeat ? data.targetTime : null,
      taskId: data.taskId ?? null,
      callId: data.callId ?? null,
      meetingId: data.meetingId ?? null
    }
  });
}

export async function deleteReminder(id: string, userId: string, guildId?: string) {
  // Le serveur se filtre dans la requête : sur un serveur rattaché, la ligne porte l'identifiant du principal.
  const reminder = await prisma.staffReminder.findFirst({
    where: { id, userId, ...(guildId ? { guildId } : {}) },
    select: { id: true },
  });
  if (!reminder) throw new LocalizedError((locale) => m.x9_reminder_err_not_found({}, { locale }));

  return prisma.staffReminder.delete({
    where: { id }
  });
}
