/**
 * Actions de ticket partagées par le dashboard, l'API REST et le site : ouvrir,
 * prendre en charge, rouvrir. Chacune passe par `logTicketEvent`, d'où partent
 * le salon de logs et les webhooks sortants.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type ColorResolvable, EmbedBuilder, TextChannel, type Client, type Guild } from 'discord.js';
import type { Ticket } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { COLORS, successEmbed } from '../../utils/embeds.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import { staffOnly } from '../staff/staffScope.js';
import {
  announceTicketClaim,
  applyTicketLockState,
  createPendingTicketRequest,
  createTicketWorkspace,
  findActiveTicketBlacklist,
  logTicketEvent,
  renameChannelToOpen,
  resolveRequireApproval,
  resolveTicketPanelType,
} from './ticketService.js';
import { canOpenTicketType } from './ticketRoles.js';
import { withClosedSpan } from './ticketTranscriptOptions.js';
import { beginTicketOpening, endTicketOpening } from './ticketRecordingNotice.js';
import { checkMemberTicketQuota, resolveTicketQuotas } from './ticketQuotaService.js';

export type TicketActor = { id: string; username: string };

export type OpenTicketError = 'blacklisted' | 'quota' | 'pending' | 'busy' | 'failed';

/** Ouvre un ticket pour un membre sans interaction Discord : blacklist, rôles, quotas et validation préalable comme au bouton. */
export async function openTicketForUser(
  client: Client,
  guild: Guild,
  user: TicketActor,
  input: { typeId: string | null; subject: string; description: string },
): Promise<{ ok: true; ticketId: string } | { ok: false; error: OpenTicketError; detail?: string }> {
  const guildConfig = await prisma.guild.findUnique({ where: { id: guild.id } });
  if (!guildConfig) return { ok: false, error: 'failed' };
  const configRecord = guildConfig as unknown as Record<string, unknown>;

  const blacklisted = await findActiveTicketBlacklist(guild.id, user.id);
  if (blacklisted) return { ok: false, error: 'blacklisted', detail: blacklisted.reason ?? undefined };

  const ticketType = resolveTicketPanelType(configRecord, input.typeId);
  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!canOpenTicketType(configRecord, ticketType.id, [...(member?.roles.cache.keys() ?? [])])) return { ok: false, error: 'failed', detail: '⛔ Ce type de ticket est réservé à certains rôles.' };
  const verdict = await checkMemberTicketQuota({ guildId: guild.id, userId: user.id, quotas: resolveTicketQuotas(configRecord, ticketType) });
  if (!verdict.ok) return { ok: false, error: verdict.kind !== 'COOLDOWN' && verdict.kind !== 'PERIOD' && verdict.blocking?.status === 'PENDING' ? 'pending' : 'quota' };

  if (!beginTicketOpening(guild.id, user.id)) return { ok: false, error: 'busy' };
  try {
    const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
    const params = { guild, user, ticketType, guildConfig, reason: input.subject, description: input.description, locale };
    const result = resolveRequireApproval(ticketType, configRecord)
      ? await createPendingTicketRequest(client, params)
      : await createTicketWorkspace(client, params);
    return { ok: true, ticketId: result.ticketId };
  } catch (err) {
    logger.error('Ticket', `Ouverture de ticket impossible sur ${guild.id} :`, err);
    return { ok: false, error: 'failed', detail: err instanceof Error && err.message.startsWith('❌') ? err.message : undefined };
  } finally {
    endTicketOpening(guild.id, user.id);
  }
}

async function localeOf(client: Client, guildId: string) {
  return resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale ?? null);
}

async function staffLevel(guildId: string, userId: string): Promise<number> {
  const staff = await prisma.staffMember.findUnique({
    where: { guildId_userId: { guildId, userId }, ...(await staffOnly(guildId)) },
  });
  if (!staff) return 0;
  const role = await prisma.staffRole.findFirst({ where: { guildId, name: staff.grade, enabled: true } });
  return role ? role.level : 0;
}

/**
 * Prend un ticket en charge, avec les règles de sur-revendication du serveur.
 * `isAdmin` passe outre la comparaison de grades.
 */
export async function claimTicket(client: Client, ticket: Ticket, actor: TicketActor, isAdmin: boolean): Promise<Ticket> {
  const locale = await localeOf(client, ticket.guildId);
  if (ticket.status !== 'OPEN' && ticket.status !== 'CLAIMED') {
    throw new UserFacingError(m.tkr_err_not_open({}, { locale }));
  }
  const guildConfig = await prisma.guild.findUnique({ where: { id: ticket.guildId } });
  if (!guildConfig) throw new UserFacingError(m.tkr_err_not_open({}, { locale }));

  const allowOverclaim = guildConfig.ticketAllowOverclaim ?? true;
  const overclaimPermission = guildConfig.ticketOverclaimPermission || 'ANY';

  if (ticket.status === 'CLAIMED') {
    if (!allowOverclaim || overclaimPermission === 'NONE') {
      throw new UserFacingError(m.tka_err_claimed({ name: ticket.claimedByName || ticket.claimedById || '?' }, { locale }));
    }
    if (ticket.claimedById === actor.id) throw new UserFacingError(m.tka_err_already_mine({}, { locale }));
    if (overclaimPermission === 'SUPERIOR_OR_EQUAL' && !isAdmin) {
      const current = ticket.claimedById ? await staffLevel(ticket.guildId, ticket.claimedById) : 0;
      if (await staffLevel(ticket.guildId, actor.id) < current) throw new UserFacingError(m.tka_err_grade({}, { locale }));
    }
  }

  const updated = await prisma.ticket.update({
    where: { id: ticket.id },
    data: {
      status: 'CLAIMED',
      claimedById: actor.id,
      claimedByName: actor.username,
      // Le verrou d'attente tombe comme sur un clic Discord.
      ...(ticket.lockUntilClaim ? { lockUntilClaim: false } : {}),
    },
  });
  if (ticket.lockUntilClaim) await applyTicketLockState(client, ticket, guildConfig, false);

  const channel = ticket.channelId ? client.channels.cache.get(ticket.channelId) : null;
  if (channel instanceof TextChannel) {
    try {
      const welcome = (await channel.messages.fetch({ limit: 50 }))
        .find((msg) => msg.author.id === client.user?.id && !!msg.embeds[0]?.title?.startsWith('🎫'));
      if (welcome) {
        const embed = EmbedBuilder.from(welcome.embeds[0])
          .setColor(COLORS.warning as ColorResolvable)
          .setDescription(m.tka_claim_embed({ name: actor.username, opener: `<@${ticket.userId}>`, reason: ticket.reason, description: ticket.description }, { locale }))
          .setFields([{ name: m.tka_field_status({}, { locale }), value: m.tka_status_claimed({ user: `<@${actor.id}>` }, { locale }), inline: true }]);
        const buttons: ButtonBuilder[] = [];
        if (allowOverclaim && overclaimPermission !== 'NONE') {
          buttons.push(new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(m.tka_btn_overclaim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️'));
        }
        buttons.push(
          new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.tka_btn_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
          new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.tka_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒'),
        );
        await welcome.edit({ embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] }).catch(() => null);
      }
    } catch (err) {
      logger.error('Ticket', `Encart d'accueil non mis à jour (${ticket.id})`, err);
    }
    await announceTicketClaim(channel, successEmbed(m.tka_claim_title({}, { locale }), m.tka_claim_notice({ name: actor.username }, { locale })));
  }

  await logTicketEvent(client, guildConfig, 'CLAIMED', updated, actor);
  broadcastDashboardStateChange(ticket.guildId, 'tickets_updated');
  return updated;
}

export async function reopenTicket(client: Client, ticket: Ticket, actor: TicketActor): Promise<Ticket> {
  const locale = await localeOf(client, ticket.guildId);
  if (ticket.status !== 'CLOSED' && ticket.status !== 'ARCHIVED') {
    throw new UserFacingError(m.tka_err_not_closed({}, { locale }));
  }
  // Sans salon ni fil, un ticket Discord a été supprimé : il se restaure, il ne se rouvre pas.
  if (ticket.source === 'DISCORD' && !ticket.channelId && !ticket.threadId) {
    throw new UserFacingError(m.tka_err_deleted({}, { locale }));
  }

  // Un ticket archivé sort d'abord des archives, sinon son salon reste rangé et muet.
  if (ticket.status === 'ARCHIVED') {
    const { unarchiveTicket } = await import('./ticketLifecycleService.js');
    await unarchiveTicket(client, ticket.id, actor)
      .catch((err: unknown) => logger.error('Ticket', `Désarchivage avant réouverture impossible (${ticket.id})`, err));
  }

  const updated = await prisma.ticket.update({
    where: { id: ticket.id },
    data: {
      status: 'OPEN',
      closedById: null,
      closedByName: null,
      closedAt: null,
      closedSpans: withClosedSpan(ticket),
      archivedById: null,
      archivedByName: null,
      archivedAt: null,
      archivedFromCategoryId: null,
    },
  });

  const channel = ticket.channelId ? client.channels.cache.get(ticket.channelId) : null;
  if (channel instanceof TextChannel) {
    await channel.permissionOverwrites.edit(ticket.userId, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true }).catch(() => {});
    await renameChannelToOpen(client, channel.id).catch(() => {});
    await channel.send({ embeds: [successEmbed(m.tka_reopen_title({}, { locale }), m.tka_reopen_notice({ name: actor.username }, { locale }))] }).catch(() => null);
  }

  const guildConfig = await prisma.guild.findUnique({ where: { id: ticket.guildId } });
  if (guildConfig) await logTicketEvent(client, guildConfig, 'REOPENED', updated, actor);
  broadcastDashboardStateChange(ticket.guildId, 'tickets_updated');
  return updated;
}
