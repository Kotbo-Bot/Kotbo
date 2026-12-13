/**
 * Inscriptions en équipe d'un événement personnalisé. Le capitaine occupe la
 * place ; il invite ses coéquipiers, qui acceptent depuis le MP reçu ou, MP
 * fermés, en cliquant sur « S'inscrire ».
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  UserSelectMenuBuilder,
  type ButtonInteraction,
  type MessageActionRowComponentBuilder,
  type RepliableInteraction,
  type UserSelectMenuInteraction,
} from 'discord.js';
import { readCustomEventSettings } from '@kotbo/shared';
import * as m from '../../lib/paraglide/messages.js';
import prisma from '../../utils/db.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { notify } from '../notifications/notifyService.js';
import { registrationOf, withEventLock } from './customEventRegistration.js';

type Locale = { locale: Awaited<ReturnType<typeof resolveGuildLocale>> };

const isOver = (status: string) => status === 'COMPLETED' || status === 'CANCELLED';
const mentions = (ids: string[]) => ids.map((id) => `<@${id}>`).join(', ');

const inviteButtons = (registrationId: string, o: Locale) => [
  new ButtonBuilder().setCustomId(`event-team-invite:yes:${registrationId}`).setLabel(m.evt_team_accept({}, o)).setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId(`event-team-invite:no:${registrationId}`).setLabel(m.evt_team_decline({}, o)).setStyle(ButtonStyle.Secondary),
];

/**
 * Répond avec l'équipe de la personne ou l'invitation qui l'attend.
 * `false` si elle n'a ni l'une ni l'autre : à l'appelant de l'inscrire.
 */
export async function replyTeamState(interaction: RepliableInteraction, eventId: string): Promise<boolean> {
  const userId = interaction.user.id;
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { guildId: true, title: true, config: true } });
  if (!event) return false;
  const o = { locale: await resolveGuildLocale(event.guildId) };
  const { teamSize } = readCustomEventSettings(event.config);

  const team = await prisma.customEventRegistration.findFirst({ where: registrationOf(eventId, userId) });
  if (!team) {
    const invite = await prisma.customEventRegistration.findFirst({ where: { eventId, pendingMemberIds: { has: userId } } });
    if (!invite) return false;
    await interaction.reply({
      content: m.evt_team_invite_body({ captain: `<@${invite.userId}>`, title: event.title }, o),
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(inviteButtons(invite.id, o))],
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const members = [team.userId, ...team.teamMemberIds];
  const lines = [m.evt_team_state({ count: members.length, size: teamSize, members: mentions(members) }, o)];
  if (team.pendingMemberIds.length) lines.push(m.evt_team_pending({ members: mentions(team.pendingMemberIds) }, o));

  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  const free = teamSize - members.length;
  if (team.userId === userId && free > 0) {
    lines.push(m.evt_team_pick_hint({}, o));
    rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
      new UserSelectMenuBuilder().setCustomId(`event-team-pick:${eventId}`).setPlaceholder(m.evt_team_pick({}, o)).setMinValues(1).setMaxValues(free),
    ));
  }
  rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`event-custom-unregister:${eventId}`).setLabel(m.evt_team_leave({}, o)).setStyle(ButtonStyle.Danger),
  ));
  await interaction.reply({ content: lines.join('\n'), components: rows, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  return true;
}

/** Choix du capitaine : remplace les invitations en attente. */
export async function handleTeamPick(interaction: UserSelectMenuInteraction, eventId: string) {
  const captainId = interaction.user.id;
  const o = { locale: await resolveGuildLocale(interaction.guildId!) };
  const picked = interaction.values.filter((id) => id !== captainId && !interaction.users.get(id)?.bot);

  const result = await withEventLock(eventId, async (tx) => {
    const event = await tx.event.findFirst({ where: { id: eventId, guildId: interaction.guildId! }, select: { title: true, status: true, config: true } });
    const team = await tx.customEventRegistration.findUnique({ where: { eventId_userId: { eventId, userId: captainId } } });
    if (!event || !team || isOver(event.status)) return null;
    const others = await tx.customEventRegistration.findMany({
      where: { eventId, id: { not: team.id }, OR: [{ userId: { in: picked } }, { teamMemberIds: { hasSome: picked } }] },
      select: { userId: true, teamMemberIds: true },
    });
    const taken = new Set(others.flatMap((r) => [r.userId, ...r.teamMemberIds]));
    const free = readCustomEventSettings(event.config).teamSize - 1 - team.teamMemberIds.length;
    const pending = picked.filter((id) => !taken.has(id) && !team.teamMemberIds.includes(id)).slice(0, Math.max(0, free));
    await tx.customEventRegistration.update({ where: { id: team.id }, data: { pendingMemberIds: pending } });
    return {
      title: event.title,
      registrationId: team.id,
      added: pending.filter((id) => !team.pendingMemberIds.includes(id)),
      refused: picked.filter((id) => taken.has(id)),
    };
  });
  if (!result) return interaction.reply({ content: m.evt_team_closed({}, o), flags: MessageFlags.Ephemeral });

  // Les MP prennent parfois plus des trois secondes accordées par Discord.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const unreached: string[] = [];
  for (const userId of result.added) {
    const { dm } = await notify({
      guildId: interaction.guildId!,
      userId,
      kind: 'community.event_team',
      title: m.evt_team_invite_title({}, o),
      message: m.evt_team_invite_body({ captain: `<@${captainId}>`, title: result.title }, o),
      buttons: inviteButtons(result.registrationId, o),
    });
    if (dm !== 'sent') unreached.push(userId);
  }

  const lines = [result.added.length ? m.evt_team_invited({ members: mentions(result.added) }, o) : m.evt_team_nobody({}, o)];
  if (unreached.length) lines.push(m.evt_team_unreached({ members: mentions(unreached) }, o));
  if (result.refused.length) lines.push(m.evt_team_taken({ members: mentions(result.refused) }, o));
  return interaction.editReply({ content: lines.join('\n'), allowedMentions: { parse: [] } });
}

/** « Accepter » ou « Refuser », depuis le MP ou la réponse privée du salon. */
export async function handleTeamInvite(interaction: ButtonInteraction, accepted: boolean, registrationId: string) {
  const userId = interaction.user.id;
  const found = await prisma.customEventRegistration.findUnique({ where: { id: registrationId }, select: { eventId: true, guildId: true } });
  const o = { locale: await resolveGuildLocale(found?.guildId ?? interaction.guildId ?? '') };
  const answer = (content: string) => interaction.reply({ content, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
  if (!found) return answer(m.evt_team_invite_gone({}, o));
  const { eventId, guildId } = found;

  const result = await withEventLock(eventId, async (tx) => {
    const team = await tx.customEventRegistration.findUnique({ where: { id: registrationId }, include: { event: true } });
    if (!team || !team.pendingMemberIds.includes(userId)) return { error: m.evt_team_invite_gone({}, o) };
    const pendingMemberIds = team.pendingMemberIds.filter((id) => id !== userId);
    if (!accepted) {
      await tx.customEventRegistration.update({ where: { id: team.id }, data: { pendingMemberIds } });
      return { captainId: team.userId, title: team.event.title };
    }
    if (isOver(team.event.status)) return { error: m.evt_team_closed({}, o) };
    if (team.teamMemberIds.length >= readCustomEventSettings(team.event.config).teamSize - 1) return { error: m.evt_team_full({}, o) };
    if (await tx.customEventRegistration.findFirst({ where: registrationOf(eventId, userId) })) return { error: m.evt_team_already({}, o) };
    await tx.customEventRegistration.update({ where: { id: team.id }, data: { pendingMemberIds, teamMemberIds: [...team.teamMemberIds, userId] } });
    return { captainId: team.userId, title: team.event.title };
  });
  if ('error' in result) return answer(result.error!);

  await answer(accepted ? m.evt_team_joined({ title: result.title }, o) : m.evt_team_declined({}, o));
  const values = { member: `<@${userId}>`, title: result.title };
  await notify({
    guildId,
    userId: result.captainId,
    kind: 'community.event_team',
    title: m.evt_team_invite_title({}, o),
    message: accepted ? m.evt_team_captain_accepted(values, o) : m.evt_team_captain_declined(values, o),
  });
}
