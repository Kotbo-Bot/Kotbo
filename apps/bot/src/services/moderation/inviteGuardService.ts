import {
  type Client,
  type Guild,
  type Invite,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  PermissionFlagsBits,
  type TextChannel,
} from 'discord.js';
import prisma from '../../utils/db.js';
import { notify } from '../notifications/notifyService.js';
import { logger } from '../../utils/logger.js';
import { COLORS } from '../../utils/embeds.js';
import { getRaidProtectionConfig, upsertRaidProtectionConfig } from './raidProtectionService.js';
import { INVITE_SOURCE, recordBotInvite } from '../analytics/inviteService.js';
import type { InviteApprovalRequest, RaidProtectionConfig } from '@prisma/client';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';

// ── Anti-spam de création d'invitations (fenêtre glissante en mémoire) ────────
const inviteCreations = new Map<string, number[]>(); // `${guildId}:${userId}` -> timestamps
const spamAlertCooldown = new Map<string, number>(); // même clé -> dernier envoi d'alerte
const SPAM_ALERT_COOLDOWN_MS = 10 * 60 * 1000;

async function sendInviteAlert(guild: Guild, config: RaidProtectionConfig, embed: EmbedBuilder): Promise<void> {
  const channelId = config.inviteAlertChannelId ?? config.antiRaidAlertChannelId;
  if (!channelId) return;
  const channel = await guild.channels.fetch(channelId).catch(() => null);
  if (channel?.isTextBased()) {
    await (channel as TextChannel).send({ embeds: [embed] }).catch(() => null);
  }
}

async function notifyCreator(guildId: string, creatorId: string, message: string, locale: BotLocale): Promise<void> {
  await notify({ guildId, userId: creatorId, kind: 'security.invite_update', title: m.x7_inviteguard_notify_title({}, { locale }), message }).catch(() => null);
}

/**
 * Traite la création d'une invitation selon la configuration :
 * urgence → règle unitaire → validation staff → suivi anti-spam.
 */
export async function handleInviteCreate(invite: Invite): Promise<void> {
  const guild = invite.guild;
  if (!guild || !('members' in guild)) return;
  const fullGuild = guild as Guild;
  const client = invite.client as Client;

  const config = await getRaidProtectionConfig(fullGuild.id);
  if (!config?.inviteGuardEnabled) return;

  const o = { locale: await resolveGuildLocale(fullGuild.id, fullGuild.preferredLocale) };
  const creatorId = invite.inviterId;
  // Invitations créées par le bot lui-même (ex. réinvitation honeypot) : toujours autorisées
  if (!creatorId || creatorId === client.user?.id) return;

  // ── 1. Mode urgence : tout est supprimé, sans exception ────────────────────
  if (config.inviteEmergencyEnabled) {
    await invite.delete(m.x7_inviteguard_emergency_active_reason({}, o)).catch(() => null);
    await notifyCreator(fullGuild.id, creatorId,
      m.x7_inviteguard_emergency_notify({}, o), o.locale);
    await sendInviteAlert(fullGuild, config, new EmbedBuilder()
      .setColor(COLORS.danger)
      .setTitle(m.x7_inviteguard_emergency_title({}, o))
      .setDescription(m.x7_inviteguard_emergency_description({ user: creatorId }, o))
      .setTimestamp());
    return;
  }

  // ── Exemptions : admins et rôles bypass ────────────────────────────────────
  const member = await fullGuild.members.fetch(creatorId).catch(() => null);
  const isBypassed = Boolean(
    member &&
    (member.permissions.has(PermissionFlagsBits.Administrator) ||
      config.inviteBypassRoleIds.some((roleId) => member.roles.cache.has(roleId)))
  );

  // ── 2. Suivi anti-spam (même pour les invitations ensuite supprimées) ─────
  if (!isBypassed) {
    await trackInviteSpam(fullGuild, config, creatorId);
  }

  if (isBypassed) return;

  // ── 3. Règle unitaire : seules les invitations à 1 usage sont autorisées ──
  if (config.inviteRequireUnitary && invite.maxUses !== 1) {
    await invite.delete(m.x7_inviteguard_unitary_reason({}, o)).catch(() => null);
    await notifyCreator(fullGuild.id, creatorId,
      m.x7_inviteguard_unitary_notify({ code: invite.code }, o), o.locale);
    await sendInviteAlert(fullGuild, config, new EmbedBuilder()
      .setColor(COLORS.warning)
      .setTitle(m.x7_inviteguard_unitary_title({}, o))
      .setDescription(m.x7_inviteguard_unitary_description({ code: invite.code, user: creatorId, uses: invite.maxUses === 0 ? '∞' : String(invite.maxUses) }, o))
      .setTimestamp());
    return;
  }

  // ── 4. Validation staff : suppression + demande d'approbation ─────────────
  if (config.inviteValidationEnabled) {
    await invite.delete(m.x7_inviteguard_pending_reason({}, o)).catch(() => null);

    const request = await prisma.inviteApprovalRequest.create({
      data: {
        guildId: fullGuild.id,
        creatorId,
        channelId: invite.channelId ?? fullGuild.systemChannelId ?? '',
        inviteCode: invite.code,
        maxUses: invite.maxUses ?? 1,
        maxAgeSec: invite.maxAge ?? 86400,
        temporary: invite.temporary ?? false,
      },
    });

    await notifyCreator(fullGuild.id, creatorId,
      m.x7_inviteguard_pending_notify({}, o), o.locale);

    const embed = new EmbedBuilder()
      .setColor(COLORS.info)
      .setTitle(m.x7_inviteguard_pending_title({}, o))
      .addFields(
        { name: m.x7_inviteguard_field_creator({}, o), value: `<@${creatorId}> (\`${creatorId}\`)`, inline: true },
        { name: m.x7_inviteguard_field_channel({}, o), value: invite.channelId ? `<#${invite.channelId}>` : '-', inline: true },
        { name: m.x7_inviteguard_field_params({}, o), value: m.x7_inviteguard_params_value({ uses: (invite.maxUses ?? 1) === 0 ? '∞' : String(invite.maxUses ?? 1), expires: (invite.maxAge ?? 86400) === 0 ? m.x7_inviteguard_never({}, o) : `${Math.round((invite.maxAge ?? 86400) / 3600)}h` }, o), inline: false },
      )
      .setFooter({ text: m.x7_inviteguard_request_footer({ id: request.id }, o) })
      .setTimestamp();

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`rprot:invite_approve:${request.id}`).setLabel(m.x7_inviteguard_button_approve({}, o)).setStyle(ButtonStyle.Success).setEmoji('✅'),
      new ButtonBuilder().setCustomId(`rprot:invite_reject:${request.id}`).setLabel(m.x7_inviteguard_button_reject({}, o)).setStyle(ButtonStyle.Danger).setEmoji('❌'),
    );

    const channelId = config.inviteAlertChannelId ?? config.antiRaidAlertChannelId;
    if (channelId) {
      const channel = await fullGuild.channels.fetch(channelId).catch(() => null);
      if (channel?.isTextBased()) {
        await (channel as TextChannel).send({ embeds: [embed], components: [row] }).catch(() => null);
      }
    }
    return;
  }
}

async function trackInviteSpam(guild: Guild, config: RaidProtectionConfig, creatorId: string): Promise<void> {
  const key = `${guild.id}:${creatorId}`;
  const now = Date.now();
  const windowMs = config.inviteSpamWindowSec * 1000;
  const timestamps = (inviteCreations.get(key) ?? []).filter((t) => now - t < windowMs);
  timestamps.push(now);
  inviteCreations.set(key, timestamps);

  if (timestamps.length < config.inviteSpamThreshold) return;

  const lastAlert = spamAlertCooldown.get(key) ?? 0;
  if (now - lastAlert < SPAM_ALERT_COOLDOWN_MS) return;
  spamAlertCooldown.set(key, now);

  const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
  logger.warn('InviteGuard', `Spam d'invitations détecté sur ${guild.id} par ${creatorId} (${timestamps.length} en ${config.inviteSpamWindowSec}s)`);
  await sendInviteAlert(guild, config, new EmbedBuilder()
    .setColor(COLORS.danger)
    .setTitle(m.x7_inviteguard_spam_title({}, o))
    .setDescription(m.x7_inviteguard_spam_description({ user: creatorId, count: timestamps.length, seconds: config.inviteSpamWindowSec }, o))
    .setTimestamp());
}

// ── Mode urgence ──────────────────────────────────────────────────────────────

/** Active le mode urgence : supprime toutes les invitations existantes du serveur. */
export async function enableInviteEmergency(guild: Guild): Promise<number> {
  await upsertRaidProtectionConfig(guild.id, { inviteGuardEnabled: true, inviteEmergencyEnabled: true });

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  let deleted = 0;
  const invites = await guild.invites.fetch().catch(() => null);
  if (invites) {
    for (const invite of invites.values()) {
      // On préserve les invitations du bot (réinvitations honeypot) et l'URL vanity
      if (invite.inviterId === guild.client.user?.id) continue;
      const ok = await invite.delete(m.x7_inviteguard_emergency_enabled_reason({}, { locale })).then(() => true).catch(() => false);
      if (ok) deleted++;
    }
  }
  logger.warn('InviteGuard', `Mode urgence activé sur ${guild.id} - ${deleted} invitation(s) supprimée(s)`);
  return deleted;
}

export async function disableInviteEmergency(guild: Guild): Promise<void> {
  await upsertRaidProtectionConfig(guild.id, { inviteEmergencyEnabled: false });
  logger.info('InviteGuard', `Mode urgence désactivé sur ${guild.id}`);
}

// ── Validation staff (boutons) ────────────────────────────────────────────────

/** Tranche la demande si elle attend encore : deux clics simultanés n'en font qu'un. */
async function claimInviteRequest(guildId: string, id: string, status: 'APPROVED' | 'REJECTED', staffId: string): Promise<boolean> {
  const { count } = await prisma.inviteApprovalRequest.updateMany({
    where: { id, guildId, status: 'PENDING' },
    data: { status, handledById: staffId, handledAt: new Date() },
  });
  return count > 0;
}

export async function approveInviteRequest(client: Client, guildId: string, requestId: string, staffId: string): Promise<InviteApprovalRequest | null> {
  const request = await prisma.inviteApprovalRequest.findFirst({ where: { id: requestId, guildId } });
  if (!request || request.status !== 'PENDING') return null;

  const guild = client.guilds.cache.get(request.guildId);
  if (!guild) return null;
  const o = { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };

  if (!(await claimInviteRequest(guildId, requestId, 'APPROVED', staffId))) return null;

  // Recrée l'invitation avec les paramètres d'origine
  let inviteUrl: string | null = null;
  let approvedCode: string | null = null;
  const channel = await guild.channels.fetch(request.channelId).catch(() => null);
  if (channel && 'createInvite' in channel && typeof channel.createInvite === 'function') {
    const invite = await channel.createInvite({
      maxUses: request.maxUses,
      maxAge: request.maxAgeSec,
      temporary: request.temporary,
      unique: true,
      reason: m.x7_inviteguard_approved_reason({ id: request.id }, o),
    }).catch(() => null);
    if (invite) {
      inviteUrl = invite.url;
      approvedCode = invite.code;
      // Recréée par le bot pour le compte du demandeur : on trace l'origine « validation staff ».
      await recordBotInvite(invite, INVITE_SOURCE.inviteApproval());
    }
  }

  const updated = await prisma.inviteApprovalRequest.update({
    where: { id: requestId },
    data: { approvedInviteCode: approvedCode },
  });

  await notifyCreator(request.guildId, request.creatorId,
    inviteUrl
      ? m.x7_inviteguard_approved_notify({ url: inviteUrl }, o)
      : m.x7_inviteguard_approved_failed_notify({}, o), o.locale);

  return updated;
}

export async function rejectInviteRequest(client: Client, guildId: string, requestId: string, staffId: string): Promise<InviteApprovalRequest | null> {
  const request = await prisma.inviteApprovalRequest.findFirst({ where: { id: requestId, guildId } });
  if (!request || !(await claimInviteRequest(guildId, requestId, 'REJECTED', staffId))) return null;

  const rejectLocale = await resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale);
  await notifyCreator(request.guildId, request.creatorId,
    m.x7_inviteguard_rejected_notify({}, { locale: rejectLocale }), rejectLocale);

  return { ...request, status: 'REJECTED', handledById: staffId };
}
