import type { Prisma } from '@prisma/client';
// ============================================================================
// ADMIN PERMISSION LOCK
// Empêche l'octroi non autorisé de la permission ADMINISTRATOR (défense contre
// un compte staff/admin compromis). Deux voies :
//  - bot-mediated (slash commands, MCP, dashboard) : bloquée avant application,
//    remplacée par une demande d'approbation (owner + rôles "sécurité").
//  - native Discord (hors bot) : impossible à bloquer a priori, détectée via
//    l'audit log puis annulée automatiquement (auto-revert). Ce qui échappe au
//    direct (bot sans droits, hors ligne, échec) est rejoué depuis le journal
//    d'audit, à partir d'un repère gardé en base (`adminLockAuditCursor`).
// Sous-fonctionnalité additionnelle : suspension automatique des rôles admin
// d'un exécutant en cas de rafale d'actions destructrices (signe de raid).
// ============================================================================

import { type GuildMember,
  ActionRowBuilder,
  AuditLogEvent,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  Events,
  MessageFlags,
  ModalBuilder,
  LabelBuilder,
  PermissionsBitField,
  SnowflakeUtil,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Client,
  type Guild,
  type GuildAuditLogsEntry,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { AdminPermissionRequest, AdminPermissionRequestType } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { notify } from '../notifications/notifyService.js';
import { localizedErrorMessage } from '../../utils/publicError.js';
import { fetchOrGone } from '../../utils/fetchOrGone.js';
import { truncate, EMBED_FIELD_VALUE_MAX } from '../../utils/embeds.js';
import { getOrCreateAutoModConfig, handleAntiBotAdd } from './autoModService.js';
import { mirrorModlogToStaffServer } from '../staff/staffServerService.js';
import { recordAndCheckBurst, type BurstWindow } from '../../utils/burstTracker.js';
import { roleGrantsAdministrator, isAdminLockBypassedCore, isTrustedGrant } from '../../utils/adminLockPermissions.js';
import { servesGuild } from '../../utils/guildOwnership.js';
import { getCurrentInstance } from '../../utils/instanceContext.js';
import { resolveEventLogChannel } from '../../utils/logDispatch.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

export { roleGrantsAdministrator, isAdminLockBypassedCore };

/**
 * Résout le bypass à partir d'un objet Guild réel. Un `actorId` null (ex:
 * appel MCP sans identité Discord fiable) n'est jamais bypassé.
 */
export async function isAdminLockBypassed(guild: Guild, actorId: string | null, securityRoleIds: string[]): Promise<boolean> {
  if (!actorId) return false;
  if (actorId === guild.ownerId) return true;
  // Hors cache, il serait jugé sans rôle ; en cas de panne on lève plutôt que de trancher.
  const member = await fetchOrGone(guild.members.fetch(actorId));
  const actorRoleIds = member ? [...member.roles.cache.keys()] : [];
  return isAdminLockBypassedCore(actorId, guild.ownerId, actorRoleIds, securityRoleIds);
}

// ============================================================================
// DEMANDE D'APPROBATION - création + fan-out (DM + salon + dashboard)
// ============================================================================

export type RequestedVia = 'SLASH_COMMAND' | 'MCP' | 'DASHBOARD';

export type GuardAdminGrantParams = {
  client: Client;
  guild: Guild;
  actorId: string | null;
  requestedByTag?: string;
  requestedVia: RequestedVia;
  type: AdminPermissionRequestType;
  permissionBits: bigint;
  targetRoleId?: string;
  targetRoleName?: string;
  targetMemberId?: string;
  pendingRoleCreatePayload?: Record<string, unknown>;
  requestReason?: string;
};

export type GuardAdminGrantResult = { blocked: false } | { blocked: true; requestId: string };

/**
 * Point de passage unique pour toute mutation bot-mediated pouvant accorder
 * ADMINISTRATOR. Si la permission demandée n'inclut pas Administrator, ou si
 * la fonctionnalité est désactivée, ou si l'acteur est bypass (owner / rôle
 * sécurité), retourne { blocked: false } et l'appelant applique la mutation
 * normalement. Sinon crée une demande d'approbation et retourne son ID.
 */
export async function guardAdminGrant(params: GuardAdminGrantParams): Promise<GuardAdminGrantResult> {
  if (!roleGrantsAdministrator(params.permissionBits)) return { blocked: false };

  const config = await getOrCreateAutoModConfig(params.guild.id);
  if (!config.adminLockEnabled) return { blocked: false };

  // Un appel MCP n'a pas d'identité Discord fiable : jamais de bypass.
  const bypassed =
    params.requestedVia !== 'MCP' && await isAdminLockBypassed(params.guild, params.actorId, config.adminLockSecurityRoleIds);
  if (bypassed) return { blocked: false };

  const request = await prisma.adminPermissionRequest.create({
    data: {
      guildId: params.guild.id,
      type: params.type,
      targetRoleId: params.targetRoleId ?? null,
      targetRoleName: params.targetRoleName ?? null,
      targetMemberId: params.targetMemberId ?? null,
      requestedPermissionBits: params.permissionBits.toString(),
      pendingRoleCreatePayload: (params.pendingRoleCreatePayload ?? undefined) as Prisma.InputJsonValue | undefined,
      requestedByUserId: params.actorId ?? 'mcp',
      requestedByTag: params.requestedByTag ?? null,
      requestedVia: params.requestedVia,
      requestReason: params.requestReason ?? null,
    },
  });

  await notifyAdminLockRequest(params.client, params.guild, request, config).catch((err) => {
    logger.error('AdminLockService', 'Erreur lors de la notification de la demande admin-lock:', err);
  });

  return { blocked: true, requestId: request.id };
}

const TYPE_LABELS: Record<AdminPermissionRequestType, (locale: BotLocale) => string> = {
  ROLE_CREATE: (locale) => m.y1_adminlock_type_role_create({}, { locale }),
  ROLE_PERMISSION_EDIT: (locale) => m.y1_adminlock_type_permission_edit({}, { locale }),
  MEMBER_ROLE_GRANT: (locale) => m.y1_adminlock_type_member_grant({}, { locale }),
};

const STATUS_COLORS: Record<string, number> = {
  PENDING: 0xf59e0b,
  APPROVED: 0x22c55e,
  REJECTED: 0xef4444,
  EXPIRED: 0x7f1d1d,
};

function buildRequestEmbed(guild: Guild, request: AdminPermissionRequest, locale: BotLocale): EmbedBuilder {
  const perms = new PermissionsBitField(BigInt(request.requestedPermissionBits)).toArray();
  const lines = [
    m.y1_adminlock_line_type({ type: TYPE_LABELS[request.type](locale) }, { locale }),
    request.targetRoleName
      ? m.y1_adminlock_line_role({ role: `${request.targetRoleName}${request.targetRoleId ? ` (\`${request.targetRoleId}\`)` : ''}` }, { locale })
      : null,
    request.targetMemberId ? m.y1_adminlock_line_target({ userId: request.targetMemberId }, { locale }) : null,
    m.y1_adminlock_line_requested_by({
      who: request.requestedByUserId === 'mcp'
        ? m.y1_adminlock_mcp_agent({}, { locale })
        : `<@${request.requestedByUserId}>${request.requestedByTag ? ` (${request.requestedByTag})` : ''}`,
    }, { locale }),
    m.y1_adminlock_line_via({ via: request.requestedVia }, { locale }),
    request.requestReason ? m.y1_adminlock_line_reason({ reason: request.requestReason }, { locale }) : null,
    m.y1_adminlock_line_permissions({ permissions: perms.slice(0, 15).join(', ') }, { locale }),
  ].filter((l): l is NonNullable<typeof l> => Boolean(l)) as string[];

  if (request.status !== 'PENDING' && request.decidedByUserId) {
    lines.push(`${m.y1_adminlock_line_decision({ status: request.status, userId: request.decidedByUserId }, { locale })}${request.decisionReason ? ` - ${request.decisionReason}` : ''}`);
  }

  return new EmbedBuilder()
    .setTitle(m.y1_adminlock_request_title({}, { locale }))
    .setDescription(lines.join('\n'))
    .setColor(STATUS_COLORS[request.status] ?? 0xf59e0b)
    .setFooter({ text: m.y1_adminlock_request_footer({ id: request.id, guild: guild.name }, { locale }) })
    .setTimestamp(request.createdAt);
}

function buildRequestButtons(requestId: string, status: string, locale: BotLocale): ActionRowBuilder<ButtonBuilder>[] {
  const decided = status !== 'PENDING';
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`adminlock:approve:${requestId}`).setLabel(m.y1_adminlock_button_approve({}, { locale })).setEmoji('✅').setStyle(ButtonStyle.Success).setDisabled(decided),
    new ButtonBuilder().setCustomId(`adminlock:reject:${requestId}`).setLabel(m.y1_adminlock_button_reject({}, { locale })).setEmoji('❌').setStyle(ButtonStyle.Danger).setDisabled(decided),
  );
  return [row];
}

// Les messages DM (potentiellement plusieurs approbateurs) ne sont pas
// persistés en base - un redémarrage du bot entre l'envoi et la décision
// laisse des boutons DM obsolètes non désactivés, mais le guard atomique de
// decideAdminLockRequest empêche tout double-traitement.
const dmMessagesByRequestId = new Map<string, { userId: string; messageId: string }[]>();

async function resolveApprovers(guild: Guild, securityRoleIds: string[]) {
  const approvers = new Map<string, GuildMember>();
  const owner = await guild.members.fetch(guild.ownerId).catch(() => guild.members.cache.get(guild.ownerId) ?? null);
  if (owner) approvers.set(owner.id, owner);
  for (const roleId of securityRoleIds) {
    const role = guild.roles.cache.get(roleId);
    if (!role) continue;
    for (const member of role.members.values()) approvers.set(member.id, member);
  }
  return [...approvers.values()];
}

async function notifyAdminLockRequest(
  client: Client,
  guild: Guild,
  request: AdminPermissionRequest,
  config: { adminLockNotifyChannelId: string | null; adminLockSecurityRoleIds: string[] }
): Promise<void> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const embed = buildRequestEmbed(guild, request, locale);
  const components = buildRequestButtons(request.id, request.status, locale);

  const channel = await resolveEventLogChannel(guild, 'security_admin_lock', 'AdminLockService', {
    moduleChannelId: config.adminLockNotifyChannelId,
  });
  if (channel) {
    const message = await channel.send({ embeds: [embed], components }).catch(() => null);
    if (message) {
      await prisma.adminPermissionRequest
        .update({ where: { id: request.id }, data: { staffChannelId: channel.id, staffMessageId: message.id } })
        .catch(() => null);
    }
  }

  const approvers = await resolveApprovers(guild, config.adminLockSecurityRoleIds);
  const dmEntries: { userId: string; messageId: string }[] = [];
  for (const approver of approvers) {
    const message = (await approver.send({ embeds: [embed], components }).catch(() => null)) as { id: string } | null;
    if (message) dmEntries.push({ userId: approver.id, messageId: message.id });
  }
  if (dmEntries.length > 0) dmMessagesByRequestId.set(request.id, dmEntries);
}

async function refreshAdminLockSurfaces(client: Client, guild: Guild, request: AdminPermissionRequest): Promise<void> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const embed = buildRequestEmbed(guild, request, locale);
  const components = buildRequestButtons(request.id, request.status, locale);

  if (request.staffChannelId && request.staffMessageId) {
    const channel = guild.channels.cache.get(request.staffChannelId);
    if (channel?.isTextBased()) {
      const message = await channel.messages.fetch(request.staffMessageId).catch(() => null);
      await message?.edit({ embeds: [embed], components }).catch(() => null);
    }
  }

  const dmEntries = dmMessagesByRequestId.get(request.id) ?? [];
  for (const entry of dmEntries) {
    try {
      const user = await client.users.fetch(entry.userId);
      const dm = await user.createDM();
      const message = await dm.messages.fetch(entry.messageId).catch(() => null);
      await message?.edit({ embeds: [embed], components }).catch(() => null);
    } catch {
      // DM inaccessible entre-temps, tant pis
    }
  }
  dmMessagesByRequestId.delete(request.id);
}

// ============================================================================
// DÉCISION (approbation / rejet) - race-safe
// ============================================================================

export type AdminLockDecision = 'APPROVED' | 'REJECTED';

async function applyApprovedRequest(guild: Guild, request: AdminPermissionRequest, replyLocale: BotLocale): Promise<string | null> {
  const targetGone = m.y1_adminlock_apply_target_gone({}, { locale: replyLocale });
  try {
    const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
    const approvedReason = m.y1_adminlock_reason_approved({}, { locale });
    const bits = BigInt(request.requestedPermissionBits);

    if (request.type === 'MEMBER_ROLE_GRANT') {
      if (!request.targetRoleId || !request.targetMemberId) return targetGone;
      const member = await fetchOrGone(guild.members.fetch(request.targetMemberId));
      if (!member) return targetGone;
      await member.roles.add(request.targetRoleId, approvedReason);
    } else if (request.type === 'ROLE_PERMISSION_EDIT') {
      if (!request.targetRoleId) return targetGone;
      const role = await fetchOrGone(guild.roles.fetch(request.targetRoleId));
      if (!role) return targetGone;
      await role.setPermissions(bits, approvedReason);
    } else if (request.type === 'ROLE_CREATE') {
      const payload = (request.pendingRoleCreatePayload ?? {}) as Record<string, unknown>;
      await guild.roles.create({ ...payload, permissions: bits, reason: approvedReason } as Parameters<typeof guild.roles.create>[0]);
    }

    return null;
  } catch (e) {
    return localizedErrorMessage(e, replyLocale, m.y1_adminlock_apply_failed({}, { locale: replyLocale }), 'AdminLock');
  }
}

export async function decideAdminLockRequest(
  client: Client,
  params: {
    requestId: string;
    guildId: string;
    decision: AdminLockDecision;
    staffUserId: string;
    staffTag?: string;
    reason?: string;
    locale?: BotLocale;
  }
): Promise<{ ok: true; request: AdminPermissionRequest; applyError?: string } | { ok: false; error: string }> {
  const guardResult = await prisma.adminPermissionRequest.updateMany({
    where: { id: params.requestId, guildId: params.guildId, status: 'PENDING' },
    data: {
      status: params.decision,
      decidedByUserId: params.staffUserId,
      decidedByTag: params.staffTag ?? null,
      decisionReason: params.reason ?? null,
      decidedAt: new Date(),
    },
  });

  const locale = params.locale ?? (await resolveGuildLocale(params.guildId));
  if (guardResult.count === 0) {
    return { ok: false, error: m.y1_adminlock_already_handled({}, { locale }) };
  }

  const request = await prisma.adminPermissionRequest.findUniqueOrThrow({ where: { id: params.requestId } });

  const guild = client.guilds.cache.get(params.guildId) ?? (await client.guilds.fetch(params.guildId).catch(() => null));

  let applyError: string | undefined;
  if (params.decision === 'APPROVED') {
    const cause = guild ? await applyApprovedRequest(guild, request, locale) : m.y1_adminlock_apply_failed({}, { locale });
    if (cause) {
      applyError = m.y1_adminlock_approved_not_applied({ error: cause }, { locale });
      logger.error('AdminLockService', `Demande ${request.id} approuvée mais application échouée: ${cause}`);
    }
  }
  if (!guild) return { ok: true, request, applyError };

  const shown = applyError ? { ...request, decisionReason: [request.decisionReason, applyError].filter(Boolean).join(' - ') } : request;
  await refreshAdminLockSurfaces(client, guild, shown).catch((err) => {
    logger.warn('AdminLockService', 'Erreur lors du rafraîchissement des surfaces admin-lock:', err);
  });

  return { ok: true, request, applyError };
}

// ============================================================================
// INTERACTIONS DISCORD (boutons + modals du salon staff / DM)
// ============================================================================

export async function handleAdminLockButton(client: Client, customId: string, interaction: ButtonInteraction): Promise<void> {
  const [, action, requestId] = customId.split(':');
  if (!requestId || (action !== 'approve' && action !== 'reject')) return;
  const locale = await getEffectiveLocale(interaction);

  const request = await prisma.adminPermissionRequest.findUnique({ where: { id: requestId } });
  if (!request) {
    await interaction.reply({ content: m.y1_adminlock_not_found_restart({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const guild = client.guilds.cache.get(request.guildId) ?? (await client.guilds.fetch(request.guildId).catch(() => null));
  if (!guild) {
    await interaction.reply({ content: m.y1_adminlock_guild_not_found({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const config = await getOrCreateAutoModConfig(guild.id);
  if (!await isAdminLockBypassed(guild, interaction.user.id, config.adminLockSecurityRoleIds)) {
    await interaction.reply({ content: m.y1_adminlock_not_allowed({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  if (request.status !== 'PENDING') {
    await interaction.reply({ content: m.y1_adminlock_already_handled_info({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const input = new TextInputBuilder()
    .setCustomId('adminlock_input')
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(500)
    .setRequired(action === 'reject');

  const modal = new ModalBuilder()
    .setCustomId(`adminlock_modal:${action}:${requestId}`)
    .setTitle(action === 'approve' ? m.y1_adminlock_modal_approve_title({}, { locale }) : m.y1_adminlock_modal_reject_title({}, { locale }))
    .addLabelComponents(new LabelBuilder().setLabel(action === 'approve' ? m.y1_adminlock_modal_note_label({}, { locale }) : m.y1_adminlock_modal_reason_label({}, { locale })).setTextInputComponent(input));

  await interaction.showModal(modal);
}

export async function handleAdminLockModalSubmit(client: Client, customId: string, interaction: ModalSubmitInteraction): Promise<void> {
  const [, action, requestId] = customId.split(':');
  if (!requestId) return;
  const locale = await getEffectiveLocale(interaction);

  const request = await prisma.adminPermissionRequest.findUnique({ where: { id: requestId } });
  if (!request) {
    await interaction.reply({ content: m.y1_adminlock_not_found({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const guild = client.guilds.cache.get(request.guildId) ?? (await client.guilds.fetch(request.guildId).catch(() => null));
  if (!guild) {
    await interaction.reply({ content: m.y1_adminlock_guild_not_found({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const config = await getOrCreateAutoModConfig(guild.id);
  if (!await isAdminLockBypassed(guild, interaction.user.id, config.adminLockSecurityRoleIds)) {
    await interaction.reply({ content: m.y1_adminlock_forbidden({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const text = interaction.fields.getTextInputValue('adminlock_input') || undefined;

  const result = await decideAdminLockRequest(client, {
    requestId,
    guildId: request.guildId,
    decision: action === 'approve' ? 'APPROVED' : 'REJECTED',
    staffUserId: interaction.user.id,
    staffTag: interaction.user.tag,
    reason: text,
    locale,
  });

  if (!result.ok) {
    await interaction.editReply({ content: `❌ ${result.error}` });
    return;
  }

  await interaction.editReply({
    content: result.applyError ? `⚠️ ${result.applyError}` : action === 'approve' ? m.y1_adminlock_approved_reply({}, { locale }) : m.y1_adminlock_rejected_reply({}, { locale }),
  });
}

// ============================================================================
// DÉTECTION NATIVE + AUTO-REVERT + ANTI-RAFALE
// (un seul listener GuildAuditLogEntryCreate couvre les deux, sans intent
// supplémentaire : RoleCreate/RoleUpdate/MemberRoleUpdate pour le revert,
// ChannelDelete/MemberBanAdd/MemberKick/RoleUpdate/WebhookCreate/InviteCreate
// pour l'anti-rafale)
// ============================================================================

const FAILED_NOTICE_WINDOWS: BurstWindow[] = [{ limit: 1, windowMs: 6 * 60 * 60_000 }];
const DM_WINDOWS: BurstWindow[] = [{ limit: 5, windowMs: 60_000 }];

async function notifyNativeRevert(
  client: Client,
  guild: Guild,
  config: { adminLockNotifyChannelId: string | null },
  params: { title: string; executorId: string; details: string; failed: boolean }
): Promise<void> {
  // Une annulation impossible est retentée à chaque recontrôle : signalée une fois.
  if (params.failed && recordAndCheckBurst(`${guild.id}:failed_notice:${params.details}`, Date.now(), FAILED_NOTICE_WINDOWS)) return;
  // En rafale, le salon de log garde tout mais les MP s'arrêtent.
  const flooded = recordAndCheckBurst(`${guild.id}:${params.executorId}:revert_notice`, Date.now(), DM_WINDOWS);
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);

  const embed = new EmbedBuilder()
    .setTitle(params.failed ? m.y1_adminlock_failed_title({}, { locale }) : params.title)
    .setColor(0xed4245)
    .addFields(
      { name: m.y1_adminlock_field_executor({}, { locale }), value: `<@${params.executorId}>`, inline: true },
      { name: m.y1_adminlock_field_action({}, { locale }), value: params.failed ? m.y1_adminlock_field_failed({}, { locale }) : m.y1_adminlock_field_reverted({}, { locale }), inline: true },
      { name: m.y1_adminlock_field_details({}, { locale }), value: truncate(params.details, EMBED_FIELD_VALUE_MAX), inline: false },
    )
    .setTimestamp();

  const logChannel = await resolveEventLogChannel(guild, 'security_admin_lock', 'AdminLockService', {
    moduleChannelId: config.adminLockNotifyChannelId,
  });
  if (logChannel) {
    await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  }

  await mirrorModlogToStaffServer(client, guild.id, embed).catch(() => null);
  if (flooded) return;

  if (!params.failed) {
    await notifyAdminLock(guild.id, params.executorId, {
      title: m.y1_adminlock_reverted_dm_title({}, { locale }),
      message: m.y1_adminlock_reverted_dm({ guild: guild.name }, { locale }),
    });
  }

  // Un échec se signale toujours au propriétaire : personne d'autre ne peut le rattraper.
  if (params.failed || guild.ownerId !== params.executorId) {
    const values = { userId: params.executorId, details: params.details };
    await notifyAdminLock(guild.id, guild.ownerId, {
      title: 'Admin Permission Lock',
      message: params.failed ? m.y1_adminlock_failed_owner(values, { locale }) : m.y1_adminlock_reverted_owner(values, { locale }),
    });
  }
}

function embedToNotice(embed: EmbedBuilder): { title: string; message: string } {
  const fields = (embed.data.fields ?? []).map((f) => `**${f.name}** : ${f.value}`);
  return { title: embed.data.title ?? 'Admin Permission Lock', message: [embed.data.description ?? '', ...fields].filter(Boolean).join('\n') };
}

async function notifyAdminLock(guildId: string, userId: string, notice: { title: string; message: string }): Promise<void> {
  await notify({ guildId, userId, kind: 'security.admin_lock', severity: 'CRITICAL', ...notice }).catch(() => null);
}

function findChange(entry: GuildAuditLogsEntry, key: string): { old?: unknown; new?: unknown } | undefined {
  return entry.changes?.find((c) => (c as { key: string }).key === key) as { old?: unknown; new?: unknown } | undefined;
}

async function handleNativeAdminChange(
  client: Client,
  guild: Guild,
  entry: GuildAuditLogsEntry,
  config: { adminLockSecurityRoleIds: string[]; adminLockNotifyChannelId: string | null }
): Promise<boolean> {
  const executorId = entry.executorId;
  if (!executorId) return true;

  const addedChange = entry.action === AuditLogEvent.MemberRoleUpdate ? findChange(entry, '$add') : undefined;
  const addedRoles = Array.isArray(addedChange?.new) ? (addedChange.new as { id: string; name: string }[]) : [];
  // Au rejeu l'exécutant n'est pas forcément en cache : ses rôles décident du bypass.
  // Une panne de Discord lève : le changement est rejugé au recontrôle au lieu d'être tranché à l'aveugle.
  const executor = await fetchOrGone(guild.members.fetch(executorId));
  if (isTrustedGrant({
    executorId,
    targetId: typeof entry.targetId === 'string' ? entry.targetId : null,
    ownerId: guild.ownerId,
    executorRoleIds: executor ? [...executor.roles.cache.keys()] : [],
    securityRoleIds: config.adminLockSecurityRoleIds,
    addedRoleIds: addedRoles.map((r) => r.id),
  })) return true;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);

  if (entry.action === AuditLogEvent.RoleCreate) {
    const roleId = typeof entry.targetId === 'string' ? entry.targetId : null;
    if (!roleId) return true;

    const permsChange = findChange(entry, 'permissions');
    const newBits = permsChange?.new != null ? BigInt(String(permsChange.new)) : null;
    if (newBits === null || !roleGrantsAdministrator(newBits)) return true;

    const role = await fetchOrGone(guild.roles.fetch(roleId));
    if (!role || !roleGrantsAdministrator(role.permissions.bitfield)) return true;

    let failed = false;
    const reason = m.y1_adminlock_reason_role_created({}, { locale });
    // Un rôle géré (celui d'un bot) ne se supprime pas : on lui retire la permission.
    const revert = role.managed
      ? role.setPermissions(role.permissions.bitfield & ~PermissionsBitField.Flags.Administrator, reason)
      : role.delete(reason);
    await revert.catch((err) => {
      failed = true;
      logger.warn('AdminLockService', `Impossible de supprimer le rôle ${roleId} (revert admin-lock):`, err);
    });

    await notifyNativeRevert(client, guild, config, {
      title: m.y1_adminlock_role_created_title({}, { locale }),
      failed,
      executorId,
      details: m.y1_adminlock_details_role({ name: role.name, roleId }, { locale }),
    });
    return !failed;
  }

  if (entry.action === AuditLogEvent.RoleUpdate) {
    const roleId = typeof entry.targetId === 'string' ? entry.targetId : null;
    if (!roleId) return true;

    const permsChange = findChange(entry, 'permissions');
    if (!permsChange) return true;
    const oldBits = permsChange.old != null ? BigInt(String(permsChange.old)) : 0n;
    const newBits = permsChange.new != null ? BigInt(String(permsChange.new)) : 0n;
    // Seul un octroi NOUVEAU d'Administrator déclenche le revert (pas déjà admin avant).
    if (roleGrantsAdministrator(oldBits) || !roleGrantsAdministrator(newBits)) return true;

    const role = await fetchOrGone(guild.roles.fetch(roleId));
    // Déjà annulé (en direct ou à un passage précédent) : rien à refaire.
    if (!role || !roleGrantsAdministrator(role.permissions.bitfield)) return true;

    let failed = false;
    await role
      .setPermissions(oldBits, m.y1_adminlock_reason_restore({}, { locale }))
      .catch((err) => {
        failed = true;
        logger.warn('AdminLockService', `Impossible de restaurer les permissions du rôle ${roleId} (revert admin-lock):`, err);
      });

    await notifyNativeRevert(client, guild, config, {
      title: m.y1_adminlock_role_updated_title({}, { locale }),
      failed,
      executorId,
      details: m.y1_adminlock_details_role({ name: role.name, roleId }, { locale }),
    });
    return !failed;
  }

  if (entry.action === AuditLogEvent.MemberRoleUpdate) {
    const memberId = typeof entry.targetId === 'string' ? entry.targetId : null;
    if (!memberId) return true;

    // Un rôle sécurité donne le bypass : il se protège comme un rôle Administrateur.
    const adminRoles = addedRoles.filter((r) => {
      const role = guild.roles.cache.get(r.id);
      return !!role && (roleGrantsAdministrator(role.permissions.bitfield) || config.adminLockSecurityRoleIds.includes(r.id));
    });
    if (adminRoles.length === 0) return true;

    const member = await fetchOrGone(guild.members.fetch(memberId));
    if (!member) return true;

    const revertedRoleNames: string[] = [];
    let failed = false;
    for (const r of adminRoles) {
      if (!member.roles.cache.has(r.id)) continue;
      await member.roles.remove(r.id, m.y1_adminlock_reason_member_grant({}, { locale })).catch((err) => {
        failed = true;
        logger.warn('AdminLockService', `Impossible de retirer le rôle ${r.id} de ${memberId} (revert admin-lock):`, err);
      });
      revertedRoleNames.push(r.name);
    }

    if (revertedRoleNames.length === 0) return true;

    await notifyNativeRevert(client, guild, config, {
      title: m.y1_adminlock_member_grant_title({}, { locale }),
      failed,
      executorId,
      details: m.y1_adminlock_details_member({ userId: memberId, roles: revertedRoleNames.join(', ') }, { locale }),
    });
    return !failed;
  }
  return true;
}

const BURST_ACTION_TYPES = new Set<AuditLogEvent>([
  AuditLogEvent.ChannelDelete,
  AuditLogEvent.MemberBanAdd,
  AuditLogEvent.MemberKick,
  AuditLogEvent.RoleUpdate,
  AuditLogEvent.WebhookCreate,
  AuditLogEvent.InviteCreate,
]);

const burstSuspendCooldown = new Map<string, number>();

async function handleBurstSuspendCheck(
  client: Client,
  guild: Guild,
  executorId: string,
  config: {
    adminLockSecurityRoleIds: string[];
    adminLockNotifyChannelId: string | null;
    burstSuspendFastLimit: number;
    burstSuspendFastWindowSec: number;
    burstSuspendSlowLimit: number;
    burstSuspendSlowWindowSec: number;
  }
): Promise<void> {
  if (await isAdminLockBypassed(guild, executorId, config.adminLockSecurityRoleIds)) return;

  const windows: BurstWindow[] = [
    { limit: config.burstSuspendFastLimit, windowMs: config.burstSuspendFastWindowSec * 1000 },
    { limit: config.burstSuspendSlowLimit, windowMs: config.burstSuspendSlowWindowSec * 1000 },
  ];
  const tripped = recordAndCheckBurst(`${guild.id}:${executorId}:burst_suspend`, Date.now(), windows);
  if (!tripped) return;

  const cooldownKey = `${guild.id}:${executorId}`;
  const nextAllowed = burstSuspendCooldown.get(cooldownKey) ?? 0;
  if (Date.now() < nextAllowed) return;
  burstSuspendCooldown.set(cooldownKey, Date.now() + 5 * 60 * 1000);

  const member = await guild.members.fetch(executorId).catch(() => null);
  const adminRoles = member ? [...member.roles.cache.filter((r) => roleGrantsAdministrator(r.permissions.bitfield)).values()] : [];
  if (!member || adminRoles.length === 0) {
    // Rien n'a été retiré : la rafale reste surveillée.
    burstSuspendCooldown.delete(cooldownKey);
    return;
  }

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  let failures = 0;
  for (const role of adminRoles) {
    await member.roles.remove(role.id, m.y1_adminlock_reason_burst({}, { locale })).catch((err) => {
      failures++;
      logger.warn('AdminLockService', `Impossible de retirer le rôle ${role.id} de ${executorId} (anti-rafale):`, err);
    });
  }
  const failed = failures > 0;
  // Aucun rôle retiré : on retente vite, sans pour autant alerter à chaque action de la rafale.
  if (failures === adminRoles.length) burstSuspendCooldown.set(cooldownKey, Date.now() + 15_000);

  const embed = new EmbedBuilder()
    .setTitle(failed ? m.y1_adminlock_failed_title({}, { locale }) : m.y1_adminlock_burst_title({}, { locale }))
    .setColor(0xed4245)
    .addFields(
      { name: m.y1_adminlock_burst_field_member({}, { locale }), value: `<@${executorId}>`, inline: true },
      { name: m.y1_adminlock_burst_field_roles({}, { locale }), value: truncate(adminRoles.map((r) => r.name).join(', '), EMBED_FIELD_VALUE_MAX), inline: true },
    )
    .setDescription(failed ? m.y1_adminlock_field_failed({}, { locale }) : m.y1_adminlock_burst_desc({}, { locale }))
    .setTimestamp();

  const channel = await resolveEventLogChannel(guild, 'security_admin_lock', 'AdminLockService', {
    moduleChannelId: config.adminLockNotifyChannelId,
  });
  await channel?.send({ embeds: [embed] }).catch(() => null);
  await mirrorModlogToStaffServer(client, guild.id, embed).catch(() => null);

  if (guild.ownerId !== executorId) await notifyAdminLock(guild.id, guild.ownerId, embedToNotice(embed));
}

// ============================================================================
// RECONTRÔLE - rejoue le journal d'audit depuis le dernier passage réussi
// ============================================================================

const REPLAY_ACTIONS = [AuditLogEvent.RoleCreate, AuditLogEvent.RoleUpdate, AuditLogEvent.MemberRoleUpdate, AuditLogEvent.BotAdd] as const;
const RECHECK_DELAY_MS = 60_000;
const RECHECK_MAX_WAIT_MS = 5 * 60_000;

/** Un seul traitement à la fois par serveur : direct et rejeu ne se marchent pas dessus. */
const guildQueues = new Map<string, Promise<unknown>>();
function serialize<T>(guildId: string, task: () => Promise<T>): Promise<T> {
  const next = (guildQueues.get(guildId) ?? Promise.resolve()).then(task, task);
  guildQueues.set(guildId, next.catch(() => null));
  return next;
}

export function auditCursorAt(timestamp: number): string {
  return SnowflakeUtil.generate({ timestamp }).toString();
}

async function entriesSince(guild: Guild, since: bigint): Promise<GuildAuditLogsEntry[]> {
  const entries: GuildAuditLogsEntry[] = [];
  for (const type of REPLAY_ACTIONS) {
    let before: string | undefined;
    for (;;) {
      const batch = [...(await guild.fetchAuditLogs({ type, limit: 100, before })).entries.values()];
      entries.push(...batch.filter((e) => BigInt(e.id) > since));
      const oldest = batch.at(-1);
      if (!oldest || batch.length < 100 || BigInt(oldest.id) <= since) break;
      before = oldest.id;
    }
  }
  return entries.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
}

/**
 * Annule ce qui a échappé au direct. Le repère n'avance pas au-delà d'un échec,
 * ni quand le journal est illisible : on retentera au passage suivant.
 */
export async function recheckGuildSecurity(client: Client, guild: Guild): Promise<void> {
  await serialize(guild.id, async () => {
    const config = await prisma.autoModConfig.findUnique({
      where: { guildId: guild.id },
      select: {
        adminLockEnabled: true, antiBotEnabled: true, adminLockSecurityRoleIds: true,
        adminLockNotifyChannelId: true, adminLockAuditCursor: true,
      },
    });
    if (!config || (!config.adminLockEnabled && !config.antiBotEnabled)) return;

    let cursor = auditCursorAt(Date.now() - 10_000);
    if (config.adminLockAuditCursor) {
      let retryFrom: bigint | null = null;
      for (const entry of await entriesSince(guild, BigInt(config.adminLockAuditCursor))) {
        if (entry.executorId === client.user?.id) continue;
        let done = true;
        try {
          if (entry.action === AuditLogEvent.BotAdd) {
            if (config.antiBotEnabled && typeof entry.targetId === 'string') {
              const bot = await fetchOrGone(guild.members.fetch(entry.targetId));
              if (bot) done = await handleAntiBotAdd(bot, client, entry.executorId);
            }
          } else if (config.adminLockEnabled) {
            done = await handleNativeAdminChange(client, guild, entry, config);
          }
        } catch (err) {
          done = false;
          logger.warn('AdminLockService', `Entrée d'audit ${entry.id} non traitée sur ${guild.id}, retentée au prochain passage:`, err);
        }
        if (!done) retryFrom ??= BigInt(entry.id) - 1n;
      }
      if (retryFrom !== null) cursor = retryFrom.toString();
    }

    await prisma.autoModConfig.update({ where: { guildId: guild.id }, data: { adminLockAuditCursor: cursor } });
  });
}

function runRecheck(client: Client, guild: Guild): void {
  void recheckGuildSecurity(client, guild).catch((err) => {
    logger.warn('AdminLockService', `Recontrôle impossible sur ${guild.id}, retenté au prochain passage:`, err);
  });
}

const pendingRechecks = new Map<string, { timer: ReturnType<typeof setTimeout>; since: number }>();

/** Recontrôle une minute après le dernier changement, sans qu'un spam puisse le repousser indéfiniment. */
function scheduleRecheck(client: Client, guild: Guild): void {
  const pending = pendingRechecks.get(guild.id);
  if (pending) {
    if (Date.now() - pending.since > RECHECK_MAX_WAIT_MS - RECHECK_DELAY_MS) return;
    clearTimeout(pending.timer);
  }
  const timer = setTimeout(() => {
    pendingRechecks.delete(guild.id);
    runRecheck(client, guild);
  }, RECHECK_DELAY_MS);
  timer.unref?.();
  pendingRechecks.set(guild.id, { timer, since: pending?.since ?? Date.now() });
}

const botHadAdmin = new Map<string, boolean>();
const PERMISSION_NOTICE_WINDOWS: BurstWindow[] = [{ limit: 1, windowMs: 5 * 60_000 }];

/** Prévient le propriétaire quand Kotbo perd ou retrouve Administrateur, et recontrôle au retour. */
async function watchBotPermission(client: Client, guild: Guild): Promise<void> {
  const hasAdmin = guild.members.me?.permissions.has(PermissionsBitField.Flags.Administrator);
  if (hasAdmin === undefined) return;
  const before = botHadAdmin.get(guild.id);
  botHadAdmin.set(guild.id, hasAdmin);
  if (before === undefined || before === hasAdmin) return;

  const config = await getOrCreateAutoModConfig(guild.id);
  if (!config.adminLockEnabled && !config.antiBotEnabled) return;

  if (hasAdmin) runRecheck(client, guild);
  scheduleRecheck(client, guild);

  if (recordAndCheckBurst(`${guild.id}:bot_admin:${hasAdmin}`, Date.now(), PERMISSION_NOTICE_WINDOWS)) return;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const embed = new EmbedBuilder()
    .setTitle(hasAdmin ? m.y1_adminlock_bot_restored_title({}, { locale }) : m.y1_adminlock_bot_lost_title({}, { locale }))
    .setColor(hasAdmin ? 0x22c55e : 0xed4245)
    .setDescription(hasAdmin
      ? m.y1_adminlock_bot_restored_desc({ guild: guild.name }, { locale })
      : m.y1_adminlock_bot_lost_desc({ guild: guild.name }, { locale }))
    .setTimestamp();

  await notifyAdminLock(guild.id, guild.ownerId, embedToNotice(embed));
  const channel = await resolveEventLogChannel(guild, 'security_admin_lock', 'AdminLockService', {
    moduleChannelId: config.adminLockNotifyChannelId,
  });
  await channel?.send({ embeds: [embed] }).catch(() => null);
}

/** Passage de démarrage et horaire : repère les droits du bot et rattrape le journal. */
export async function sweepGuildSecurity(client: Client): Promise<void> {
  // Protection coupée : le repère est oublié, pour ne pas rejouer cette période à la réactivation.
  await prisma.autoModConfig.updateMany({
    where: { adminLockEnabled: false, antiBotEnabled: false, adminLockAuditCursor: { not: null } },
    data: { adminLockAuditCursor: null },
  });
  const configs = await prisma.autoModConfig.findMany({
    where: { OR: [{ adminLockEnabled: true }, { antiBotEnabled: true }] },
    select: { guildId: true },
  });
  for (const { guildId } of configs) {
    const guild = client.guilds.cache.get(guildId);
    if (!guild || !servesGuild(guildId, getCurrentInstance())) continue;
    await watchBotPermission(client, guild).catch(() => null);
    await recheckGuildSecurity(client, guild).catch((err) => {
      logger.warn('AdminLockService', `Recontrôle impossible sur ${guildId}:`, err);
    });
  }
}

export function registerAdminLockAuditListener(client: Client): void {
  client.on(Events.GuildAuditLogEntryCreate, async (entry, guild) => {
    try {
      const executorId = entry.executorId;
      if (!executorId) return;
      // Garde primaire anti-boucle - le revert du bot génère lui-même une nouvelle entrée d'audit log attribuée au bot.
      if (executorId === client.user?.id) return;

      const config = await getOrCreateAutoModConfig(guild.id);

      if (config.adminLockEnabled) {
        await serialize(guild.id, () => handleNativeAdminChange(client, guild, entry, config)).catch((err) => {
          logger.error('AdminLockService', 'Erreur détection native admin-lock:', err);
        });
      }

      if ((config.adminLockEnabled || config.antiBotEnabled) && (REPLAY_ACTIONS as readonly AuditLogEvent[]).includes(entry.action)) {
        scheduleRecheck(client, guild);
      }

      if (config.burstSuspendEnabled && BURST_ACTION_TYPES.has(entry.action)) {
        await handleBurstSuspendCheck(client, guild, executorId, config).catch((err) => {
          logger.error('AdminLockService', 'Erreur anti-rafale admin-lock:', err);
        });
      }
    } catch (err) {
      logger.error('AdminLockService', 'Erreur listener admin-lock GuildAuditLogEntryCreate:', err);
    }
  });

  // Ces événements arrivent même sans « Voir les logs », contrairement au journal d'audit.
  const watch = (guild: Guild) => {
    void watchBotPermission(client, guild).catch((err) => {
      logger.warn('AdminLockService', 'Surveillance des droits du bot en échec:', err);
    });
  };
  client.on(Events.GuildRoleUpdate, (_old, role) => watch(role.guild));
  client.on(Events.GuildRoleDelete, (role) => watch(role.guild));
  client.on(Events.GuildMemberUpdate, (_old, member) => {
    if (member.id === client.user?.id) watch(member.guild);
  });

  logger.info('Modules', 'Listener admin-lock (GuildAuditLogEntryCreate) enregistré.');
}
