/**
 * Convocations : la moderation convoque un membre.
 *
 * Un message dans le salon (accuse de reception par ✅), un fil « Convocation •
 * membre » ou le membre propose un creneau ou se dit disponible tout de suite,
 * et une action a l'echeance si le membre n'a donne aucun signe : alerter le
 * staff, avertir, exclure 24 h, ou rien.
 *
 * Repondre, c'est accuser reception, ecrire dans le fil, ou proposer un
 * creneau : n'importe lequel des trois suspend l'echeance.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags,
  ModalBuilder,
  LabelBuilder,
  PermissionFlagsBits,
  TextInputBuilder,
  TextInputStyle,
  ThreadAutoArchiveDuration,
  type ButtonInteraction,
  type Message,
  type MessageReaction,
  type ModalSubmitInteraction,
  type NewsChannel,
  type PartialMessageReaction,
  type PartialUser,
  type TextChannel,
  type User,
} from 'discord.js';
import type { Convocation } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { getClient } from '../../utils/client.js';
import { COLORS_RAW } from '../../utils/embeds.js';
import { registerTimeoutSanction, registerWarnSanction } from './sanctionService.js';
import { ackLine, expiryNotice, type ExpiryAction } from './convocationRules.js';
import * as m from '../../lib/paraglide/messages.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';

/** Serveur du salon de la convocation : en réseau, la ligne est rangée sur le serveur principal. */
function convocationServerId(c: Convocation): string {
  const channel = getClient().channels.cache.get(c.channelId);
  return channel && !channel.isDMBased() ? channel.guildId : c.guildId;
}

function convocationLocale(guildId: string): Promise<BotLocale> {
  return resolveGuildLocale(guildId, getClient().guilds.cache.get(guildId)?.preferredLocale);
}

export const CONVOCATION_THREAD_PREFIX = 'Convocation •';

const ACK_EMOJI = '✅';
const EXPIRY_TIMEOUT_MS = 24 * 60 * 60 * 1000;

function buildConvocationEmbed(c: Convocation, avatarUrl: string | null, locale: BotLocale): EmbedBuilder {
  const o = { locale };
  const deadline = Math.floor(c.deadline.getTime() / 1000);
  const hours = Math.round((c.deadline.getTime() - c.createdAt.getTime()) / 3_600_000);
  const embed = new EmbedBuilder()
    .setColor(c.status === 'CLOSED' || c.status === 'EXPIRED' ? COLORS_RAW.dark : COLORS_RAW.danger)
    .setTitle(m.x7_convocation_embed_title({}, o))
    .setDescription(m.x7_convocation_embed_description({ user: c.userId }, o))
    .addFields(
      { name: m.x7_convocation_field_member({}, o), value: `<@${c.userId}>`, inline: true },
      { name: m.x7_convocation_field_by({}, o), value: `<@${c.staffId}>`, inline: true },
      { name: m.x7_convocation_field_deadline({}, o), value: `<t:${deadline}:F> (<t:${deadline}:R>)`, inline: true },
      { name: m.x7_convocation_field_reason({}, o), value: c.reason },
      {
        name: m.x7_convocation_field_steps({}, o),
        value: [
          m.x7_convocation_step_1({}, o),
          m.x7_convocation_step_2({ emoji: ACK_EMOJI }, o),
          m.x7_convocation_step_3({}, o),
        ].join('\n'),
      },
      { name: m.x7_convocation_field_ack({}, o), value: ackLine(c, locale) },
    )
    .setTimestamp(c.createdAt);
  if (avatarUrl) embed.setThumbnail(avatarUrl);
  const notice = expiryNotice(c.expiryAction, hours, locale);
  if (notice) embed.setFooter({ text: notice });
  return embed;
}

function buildThreadIntro(c: Convocation, locale: BotLocale) {
  const o = { locale };
  const embed = new EmbedBuilder()
    .setColor(COLORS_RAW.warning)
    .setTitle(m.x7_convocation_intro_title({}, o))
    .setDescription([
      m.x7_convocation_intro_line_1({ user: c.userId }, o),
      '',
      m.x7_convocation_intro_line_2({}, o),
      '',
      m.x7_convocation_intro_line_3({}, o),
      m.x7_convocation_intro_line_4({ waiting: c.waitingChannelId ? m.x7_convocation_intro_waiting({}, o) : '' }, o),
    ].join('\n'));

  const memberRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`convoc:propose:${c.id}`).setLabel(m.x7_convocation_button_propose({}, o)).setStyle(ButtonStyle.Primary).setEmoji('🗓️'),
    new ButtonBuilder().setCustomId(`convoc:now:${c.id}`).setLabel(m.x7_convocation_button_now({}, o)).setStyle(ButtonStyle.Success).setEmoji('⚡'),
  );
  if (c.waitingChannelId) {
    memberRow.addComponents(new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel(m.x7_convocation_button_waiting({}, o))
      .setEmoji('🔊')
      .setURL(`https://discord.com/channels/${convocationServerId(c)}/${c.waitingChannelId}`));
  }
  const staffRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`convoc:close:${c.id}`).setLabel(m.x7_convocation_button_close({}, o)).setStyle(ButtonStyle.Secondary).setEmoji('🔒'),
  );

  return { content: `<@${c.userId}>`, embeds: [embed], components: [memberRow, staffRow], allowedMentions: { users: [c.userId] } };
}

function decisionRow(convocationId: string, locale: BotLocale) {
  const o = { locale };
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`convoc:accept:${convocationId}`).setLabel(m.x7_convocation_button_accept({}, o)).setStyle(ButtonStyle.Success).setEmoji('✅'),
    new ButtonBuilder().setCustomId(`convoc:refuse:${convocationId}`).setLabel(m.x7_convocation_button_refuse({}, o)).setStyle(ButtonStyle.Danger).setEmoji('❌'),
  );
}

export async function createConvocation(params: {
  guildId: string;
  channel: TextChannel | NewsChannel;
  target: User;
  staff: User;
  reason: string;
  delayHours: number;
  expiryAction: ExpiryAction;
  waitingChannelId: string | null;
}): Promise<Convocation> {
  const locale = await resolveGuildLocale(params.guildId, params.channel.guild.preferredLocale);
  const conv = await prisma.convocation.create({
    data: {
      guildId: params.guildId,
      userId: params.target.id,
      staffId: params.staff.id,
      reason: params.reason,
      deadline: new Date(Date.now() + params.delayHours * 3_600_000),
      expiryAction: params.expiryAction,
      waitingChannelId: params.waitingChannelId,
      channelId: params.channel.id,
    },
  });

  try {
    const message = await params.channel.send({
      content: `<@${params.target.id}>`,
      embeds: [buildConvocationEmbed(conv, params.target.displayAvatarURL(), locale)],
      allowedMentions: { users: [params.target.id] },
    });
    await message.react(ACK_EMOJI).catch(() => null);

    const thread = await message.startThread({
      name: `${CONVOCATION_THREAD_PREFIX} ${params.target.username}`.slice(0, 100),
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    });
    await thread.members.add(params.target.id).catch(() => null);
    await thread.send(buildThreadIntro(conv, locale));

    return await prisma.convocation.update({ where: { id: conv.id }, data: { messageId: message.id, threadId: thread.id } });
  } catch (err) {
    // Sans message ni fil, la convocation n'existe pas pour le membre : on ne
    // laisse pas une echeance courir contre lui.
    await prisma.convocation.delete({ where: { id: conv.id } }).catch(() => null);
    throw err;
  }
}

async function refreshConvocationMessage(conv: Convocation): Promise<void> {
  if (!conv.messageId) return;
  const channel = await getClient().channels.fetch(conv.channelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  const message = await channel.messages.fetch(conv.messageId).catch(() => null);
  if (!message) return;
  const [locale, target] = await Promise.all([
    convocationLocale(convocationServerId(conv)),
    getClient().users.fetch(conv.userId).catch(() => null),
  ]);
  // L'édition remplace tout le message : la mention du dessus et la photo sont à redonner.
  await message.edit({
    content: `<@${conv.userId}>`,
    embeds: [buildConvocationEmbed(conv, target?.displayAvatarURL() ?? null, locale)],
    allowedMentions: { parse: [] },
  }).catch(() => null);
}

async function markAnswered(convocationId: string): Promise<void> {
  await prisma.convocation.updateMany({
    where: { id: convocationId, status: 'PENDING' },
    data: { status: 'ANSWERED', answeredAt: new Date() },
  });
}

export async function handleConvocationButton(interaction: ButtonInteraction): Promise<void> {
  const [, action, id] = interaction.customId.split(':');
  const locale = await getEffectiveLocale(interaction);
  const o = { locale };
  const conv = interaction.guildId ? await prisma.convocation.findFirst({ where: { id, guildId: interaction.guildId } }) : null;
  if (!conv) {
    await interaction.reply({ content: m.x7_convocation_not_found({}, o), flags: [MessageFlags.Ephemeral] });
    return;
  }
  if (conv.status === 'CLOSED') {
    await interaction.reply({ content: m.x7_convocation_is_closed({}, o), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const isTarget = interaction.user.id === conv.userId;
  const isStaff = interaction.memberPermissions?.has(PermissionFlagsBits.ModerateMembers) ?? false;

  if (action === 'propose' || action === 'now') {
    if (!isTarget) {
      await interaction.reply({ content: m.x7_convocation_only_member({}, o), flags: [MessageFlags.Ephemeral] });
      return;
    }
    if (action === 'propose') {
      await interaction.showModal(new ModalBuilder()
        .setCustomId(`modal:convoc:propose:${conv.id}`)
        .setTitle(m.x7_convocation_button_propose({}, o))
        .addLabelComponents(new LabelBuilder().setLabel(m.x7_convocation_modal_slot_label({}, o)).setTextInputComponent(new TextInputBuilder()
          .setCustomId('slot')
          .setPlaceholder(m.x7_convocation_modal_slot_placeholder({}, o))
          .setStyle(TextInputStyle.Short)
          .setMaxLength(200)
          .setRequired(true))));
      return;
    }
    await markAnswered(conv.id);
    await interaction.reply({
      content: m.x7_convocation_now({ user: conv.userId, staff: conv.staffId }, o),
      components: [decisionRow(conv.id, locale)],
      allowedMentions: { users: [conv.staffId] },
    });
    return;
  }

  if (!isStaff) {
    await interaction.reply({ content: m.x7_convocation_staff_only({}, o), flags: [MessageFlags.Ephemeral] });
    return;
  }

  if (action === 'accept' || action === 'refuse') {
    const verdict = action === 'accept'
      ? m.x7_convocation_verdict_accepted({ user: interaction.user.id }, o)
      : m.x7_convocation_verdict_refused({ user: interaction.user.id }, o);
    await interaction.update({ content: `${interaction.message.content}\n\n${verdict}`, components: [] });
    await interaction.followUp({
      content: action === 'accept'
        ? m.x7_convocation_accepted_followup({ user: conv.userId, waiting: conv.waitingChannelId ? m.x7_convocation_accepted_waiting({ channel: conv.waitingChannelId }, o) : '' }, o)
        : m.x7_convocation_refused_followup({ user: conv.userId }, o),
      allowedMentions: { users: [conv.userId] },
    });
    return;
  }

  if (action === 'close') {
    const closed = await prisma.convocation.update({ where: { id: conv.id }, data: { status: 'CLOSED', closedAt: new Date() } });
    await interaction.reply({ content: m.x7_convocation_closed_by({ user: interaction.user.id }, o), allowedMentions: { parse: [] } });
    await refreshConvocationMessage(closed);
    if (interaction.channel?.isThread()) {
      await interaction.channel.setLocked(true).catch(() => null);
      await interaction.channel.setArchived(true).catch(() => null);
    }
  }
}

export async function handleConvocationModal(interaction: ModalSubmitInteraction): Promise<void> {
  const id = interaction.customId.split(':')[3];
  const locale = await getEffectiveLocale(interaction);
  const o = { locale };
  const conv = interaction.guildId ? await prisma.convocation.findFirst({ where: { id, guildId: interaction.guildId } }) : null;
  if (!conv || conv.status === 'CLOSED' || interaction.user.id !== conv.userId) {
    await interaction.reply({ content: m.x7_convocation_not_found_or_closed({}, o), flags: [MessageFlags.Ephemeral] });
    return;
  }

  await markAnswered(conv.id);
  const slot = interaction.fields.getTextInputValue('slot').trim();
  await interaction.reply({
    content: m.x7_convocation_proposes({ user: conv.userId, slot, staff: conv.staffId }, o),
    components: [decisionRow(conv.id, locale)],
    allowedMentions: { users: [conv.staffId] },
  });
}

/** ✅ du membre convoque sous le message : accuse de reception. */
export async function handleConvocationReaction(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
): Promise<void> {
  if (reaction.emoji.name !== ACK_EMOJI) return;
  const conv = await prisma.convocation.findFirst({
    where: { messageId: reaction.message.id, userId: user.id, acknowledgedAt: null },
  });
  if (!conv) return;

  const now = new Date();
  const updated = await prisma.convocation.update({
    where: { id: conv.id },
    data: { acknowledgedAt: now, ...(conv.status === 'PENDING' ? { status: 'ANSWERED', answeredAt: now } : {}) },
  });
  await refreshConvocationMessage(updated);
}

/** Message du membre dans son fil de convocation : il a repondu. */
export async function handleConvocationThreadMessage(message: Message): Promise<void> {
  // Le nom du fil filtre avant toute requete : la plupart des messages n'ont rien a voir.
  if (message.author.bot || !message.channel.isThread() || !message.channel.name.startsWith(CONVOCATION_THREAD_PREFIX)) return;
  await prisma.convocation.updateMany({
    where: { threadId: message.channelId, userId: message.author.id, status: 'PENDING' },
    data: { status: 'ANSWERED', answeredAt: new Date() },
  });
}

/** Echeances depassees sans aucune reponse, sur les serveurs tenus par ce processus. */
export async function processExpiredConvocations(): Promise<void> {
  const client = getClient();
  const due = await prisma.convocation.findMany({
    where: { status: 'PENDING', deadline: { lte: new Date() }, guildId: { in: [...client.guilds.cache.keys()] } },
    take: 50,
  });

  for (const conv of due) {
    // Reservation : un seul passage applique l'echeance, meme si deux balayages se croisent.
    const claimed = await prisma.convocation.updateMany({ where: { id: conv.id, status: 'PENDING' }, data: { status: 'EXPIRED' } });
    if (claimed.count === 0) continue;
    await applyExpiry({ ...conv, status: 'EXPIRED' }).catch((err) =>
      logger.error('Convocation', `Échéance de la convocation ${conv.id} non appliquée`, err));
  }
}

async function applyExpiry(conv: Convocation): Promise<void> {
  const client = getClient();
  const serverId = convocationServerId(conv);
  const locale = await convocationLocale(serverId);
  const o = { locale };
  const thread = conv.threadId ? await client.channels.fetch(conv.threadId).catch(() => null) : null;
  const say = async (content: string) => {
    if (thread?.isSendable()) await thread.send({ content, allowedMentions: { users: [conv.staffId] } }).catch(() => null);
  };

  const [target, staff] = await Promise.all([
    client.users.fetch(conv.userId).catch(() => null),
    client.users.fetch(conv.staffId).catch(() => null),
  ]);
  const sanction = {
    guildId: serverId,
    target: { id: conv.userId, tag: target?.tag ?? conv.userId },
    moderator: { id: conv.staffId, tag: staff?.tag ?? conv.staffId },
    reason: m.x7_convocation_sanction_reason({ reason: conv.reason }, o).slice(0, 500),
    client,
  };

  if (conv.expiryAction === 'WARN') {
    await registerWarnSanction(sanction);
    await say(m.x7_convocation_expired_warn({ user: conv.userId, staff: conv.staffId }, o));
  } else if (conv.expiryAction === 'TIMEOUT') {
    const member = await client.guilds.cache.get(serverId)?.members.fetch(conv.userId).catch(() => null);
    if (member) {
      await registerTimeoutSanction({ ...sanction, member, durationMs: EXPIRY_TIMEOUT_MS });
      await say(m.x7_convocation_expired_timeout({ user: conv.userId, staff: conv.staffId }, o));
    } else {
      await say(m.x7_convocation_expired_gone({ user: conv.userId, staff: conv.staffId }, o));
    }
  } else if (conv.expiryAction === 'NONE') {
    await say(m.x7_convocation_expired_none({}, o));
  } else {
    await say(m.x7_convocation_expired_alert({ user: conv.userId, staff: conv.staffId }, o));
  }

  await refreshConvocationMessage(conv);
}
