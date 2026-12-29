import type { Prisma } from '@prisma/client';
// ============================================================================
// ADMIN PERMISSION LOCK
// Empêche l'octroi non autorisé de la permission ADMINISTRATOR (défense contre
// un compte staff/admin compromis). Deux voies :
//  - bot-mediated (slash commands, MCP, dashboard) : bloquée avant application,
//    remplacée par une demande d'approbation (owner + rôles "sécurité").
//  - native Discord (hors bot) : impossible à bloquer a priori, détectée via
//    l'audit log puis annulée automatiquement (auto-revert).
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
import { publicErrorMessage } from '../../utils/publicError.js';
import { getOrCreateAutoModConfig, invalidateAutoModCache } from './autoModService.js';
import { mirrorModlogToStaffServer } from '../staff/staffServerService.js';
import { recordAndCheckBurst, type BurstWindow } from '../../utils/burstTracker.js';
import { roleGrantsAdministrator, isAdminLockBypassedCore } from '../../utils/adminLockPermissions.js';
import { resolveEventLogChannel } from '../../utils/logDispatch.js';
import { getEffectiveLocale, resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

export { roleGrantsAdministrator, isAdminLockBypassedCore };

/**
 * Résout le bypass à partir d'un objet Guild réel. Un `actorId` null (ex:
 * appel MCP sans identité Discord fiable) n'est jamais bypassé.
 */
export function isAdminLockBypassed(guild: Guild, actorId: string | null, securityRoleIds: string[]): boolean {
  if (!actorId) return false;
  if (actorId === guild.ownerId) return true;
  const member = guild.members.cache.get(actorId);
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
    params.requestedVia !== 'MCP' && isAdminLockBypassed(params.guild, params.actorId, config.adminLockSecurityRoleIds);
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

async function applyApprovedRequest(guild: Guild, request: AdminPermissionRequest): Promise<string | null> {
  try {
    const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
    const approvedReason = m.y1_adminlock_reason_approved({}, { locale });
    const bits = BigInt(request.requestedPermissionBits);

    if (request.type === 'MEMBER_ROLE_GRANT') {
      if (!request.targetRoleId || !request.targetMemberId) return 'Cible manquante';
      const member = await guild.members.fetch(request.targetMemberId).catch(() => null);
      if (!member) return 'Membre introuvable';
      await member.roles.add(request.targetRoleId, approvedReason);
    } else if (request.type === 'ROLE_PERMISSION_EDIT') {
      if (!request.targetRoleId) return 'Rôle cible manquant';
      const role = await guild.roles.fetch(request.targetRoleId).catch(() => null);
      if (!role) return 'Rôle introuvable';
      await role.setPermissions(bits, approvedReason);
    } else if (request.type === 'ROLE_CREATE') {
      const payload = (request.pendingRoleCreatePayload ?? {}) as Record<string, unknown>;
      await guild.roles.create({ ...payload, permissions: bits, reason: approvedReason } as Parameters<typeof guild.roles.create>[0]);
    }

    return null;
  } catch (e) {
    return publicErrorMessage(e, "La demande n'a pas pu être appliquée.", 'AdminLock');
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
): Promise<{ ok: true; request: AdminPermissionRequest } | { ok: false; error: string }> {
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

  if (guardResult.count === 0) {
    const locale = params.locale ?? (await resolveGuildLocale(params.guildId));
    return { ok: false, error: m.y1_adminlock_already_handled({}, { locale }) };
  }

  const request = await prisma.adminPermissionRequest.findUniqueOrThrow({ where: { id: params.requestId } });

  const guild = client.guilds.cache.get(params.guildId) ?? (await client.guilds.fetch(params.guildId).catch(() => null));
  if (!guild) return { ok: true, request };

  if (params.decision === 'APPROVED') {
    const applyError = await applyApprovedRequest(guild, request);
    if (applyError) {
      logger.error('AdminLockService', `Demande ${request.id} approuvée mais application échouée: ${applyError}`);
    }
  }

  await refreshAdminLockSurfaces(client, guild, request).catch((err) => {
    logger.warn('AdminLockService', 'Erreur lors du rafraîchissement des surfaces admin-lock:', err);
  });

  return { ok: true, request };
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
  if (!isAdminLockBypassed(guild, interaction.user.id, config.adminLockSecurityRoleIds)) {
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
  if (!isAdminLockBypassed(guild, interaction.user.id, config.adminLockSecurityRoleIds)) {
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
    content: action === 'approve' ? m.y1_adminlock_approved_reply({}, { locale }) : m.y1_adminlock_rejected_reply({}, { locale }),
  });
}

// ============================================================================
// DÉTECTION NATIVE + AUTO-REVERT + ANTI-RAFALE
// (un seul listener GuildAuditLogEntryCreate couvre les deux, sans intent
// supplémentaire : RoleCreate/RoleUpdate/MemberRoleUpdate pour le revert,
// ChannelDelete/MemberBanAdd/MemberKick/RoleUpdate/WebhookCreate/InviteCreate
// pour l'anti-rafale)
// ============================================================================

// Garde secondaire anti-boucle (ceinture-bretelles) : la garde primaire est
// `executorId === client.user.id`, suffisante en pratique puisque le revert
// du bot génère lui-même la prochaine entrée d'audit log attribuée au bot.
const recentBotRevertKeys = new Map<string, number>();
const REVERT_SUPPRESS_TTL_MS = 5000;

function markBotRevert(key: string): void {
  recentBotRevertKeys.set(key, Date.now() + REVERT_SUPPRESS_TTL_MS);
}

function wasRecentBotRevert(key: string): boolean {
  const expiry = recentBotRevertKeys.get(key);
  if (!expiry) return false;
  if (expiry < Date.now()) {
    recentBotRevertKeys.delete(key);
    return false;
  }
  return true;
}

const CIRCUIT_BREAKER_WINDOWS: BurstWindow[] = [{ limit: 10, windowMs: 60_000 }];

async function tripCircuitBreakerIfNeeded(client: Client, guild: Guild): Promise<void> {
  const tripped = recordAndCheckBurst(`${guild.id}:revert_circuit_breaker`, Date.now(), CIRCUIT_BREAKER_WINDOWS);
  if (!tripped) return;

  await prisma.autoModConfig
    .update({ where: { guildId: guild.id }, data: { adminLockEnabled: false } })
    .catch((err) => logger.error('AdminLockService', 'Impossible de désactiver adminLockEnabled via le coupe-circuit:', err));
  invalidateAutoModCache(guild.id);

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const embed = new EmbedBuilder()
    .setTitle(m.y1_adminlock_breaker_title({}, { locale }))
    .setColor(0xed4245)
    .setDescription(m.y1_adminlock_breaker_desc({}, { locale }))
    .setTimestamp();

  await notifyAdminLock(guild.id, guild.ownerId, embedToNotice(embed));

  const logChannel = await resolveEventLogChannel(guild, 'security_admin_lock', 'AdminLockService');
  if (logChannel) await logChannel.send({ embeds: [embed] }).catch(() => null);

  logger.warn('AdminLockService', `Coupe-circuit admin-lock déclenché pour la guilde ${guild.id}`);
}

async function notifyNativeRevert(
  client: Client,
  guild: Guild,
  config: { adminLockNotifyChannelId: string | null },
  params: { title: string; executorId: string; details: string; failed: boolean }
): Promise<void> {
  await tripCircuitBreakerIfNeeded(client, guild);
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);

  const embed = new EmbedBuilder()
    .setTitle(params.failed ? m.y1_adminlock_failed_title({}, { locale }) : params.title)
    .setColor(0xed4245)
    .addFields(
      { name: m.y1_adminlock_field_executor({}, { locale }), value: `<@${params.executorId}>`, inline: true },
      { name: m.y1_adminlock_field_action({}, { locale }), value: params.failed ? m.y1_adminlock_field_failed({}, { locale }) : m.y1_adminlock_field_reverted({}, { locale }), inline: true },
      { name: m.y1_adminlock_field_details({}, { locale }), value: params.details, inline: false },
    )
    .setTimestamp();

  const logChannel = await resolveEventLogChannel(guild, 'security_admin_lock', 'AdminLockService', {
    moduleChannelId: config.adminLockNotifyChannelId,
  });
  if (logChannel) {
    await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  }

  await mirrorModlogToStaffServer(client, guild.id, embed).catch(() => null);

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
): Promise<void> {
  const executorId = entry.executorId;
  if (!executorId) return;
  if (isAdminLockBypassed(guild, executorId, config.adminLockSecurityRoleIds)) return;
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);

  if (entry.action === AuditLogEvent.RoleCreate) {
    const roleId = typeof entry.targetId === 'string' ? entry.targetId : null;
    if (!roleId) return;

    const permsChange = findChange(entry, 'permissions');
    const newBits = permsChange?.new != null ? BigInt(String(permsChange.new)) : null;
    if (newBits === null || !roleGrantsAdministrator(newBits)) return;

    const revertKey = `${guild.id}:${roleId}:role_create`;
    if (wasRecentBotRevert(revertKey)) return;

    const role = await guild.roles.fetch(roleId).catch(() => null);
    if (!role) return;

    markBotRevert(revertKey);
    let failed = false;
    await role.delete(m.y1_adminlock_reason_role_created({}, { locale })).catch((err) => {
      failed = true;
      logger.warn('AdminLockService', `Impossible de supprimer le rôle ${roleId} (revert admin-lock):`, err);
    });

    await notifyNativeRevert(client, guild, config, {
      title: m.y1_adminlock_role_created_title({}, { locale }),
      failed,
      executorId,
      details: m.y1_adminlock_details_role({ name: role.name, roleId }, { locale }),
    });
    return;
  }

  if (entry.action === AuditLogEvent.RoleUpdate) {
    const roleId = typeof entry.targetId === 'string' ? entry.targetId : null;
    if (!roleId) return;

    const permsChange = findChange(entry, 'permissions');
    if (!permsChange) return;
    const oldBits = permsChange.old != null ? BigInt(String(permsChange.old)) : 0n;
    const newBits = permsChange.new != null ? BigInt(String(permsChange.new)) : 0n;
    // Seul un octroi NOUVEAU d'Administrator déclenche le revert (pas déjà admin avant).
    if (roleGrantsAdministrator(oldBits) || !roleGrantsAdministrator(newBits)) return;

    const revertKey = `${guild.id}:${roleId}:role_update`;
    if (wasRecentBotRevert(revertKey)) return;

    const role = await guild.roles.fetch(roleId).catch(() => null);
    if (!role) return;

    markBotRevert(revertKey);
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
    return;
  }

  if (entry.action === AuditLogEvent.MemberRoleUpdate) {
    const memberId = typeof entry.targetId === 'string' ? entry.targetId : null;
    if (!memberId) return;

    const addedChange = findChange(entry, '$add');
    const addedRoles = Array.isArray(addedChange?.new) ? (addedChange!.new as { id: string; name: string }[]) : [];
    if (addedRoles.length === 0) return;

    const adminRoles = addedRoles.filter((r) => {
      const role = guild.roles.cache.get(r.id);
      return role ? roleGrantsAdministrator(role.permissions.bitfield) : false;
    });
    if (adminRoles.length === 0) return;

    const member = await guild.members.fetch(memberId).catch(() => null);
    if (!member) return;

    const revertedRoleNames: string[] = [];
    let failed = false;
    for (const r of adminRoles) {
      const revertKey = `${guild.id}:${memberId}:${r.id}:member_role_update`;
      if (wasRecentBotRevert(revertKey)) continue;

      markBotRevert(revertKey);
      await member.roles.remove(r.id, m.y1_adminlock_reason_member_grant({}, { locale })).catch((err) => {
        failed = true;
        logger.warn('AdminLockService', `Impossible de retirer le rôle ${r.id} de ${memberId} (revert admin-lock):`, err);
      });
      revertedRoleNames.push(r.name);
    }

    if (revertedRoleNames.length === 0) return;

    await notifyNativeRevert(client, guild, config, {
      title: m.y1_adminlock_member_grant_title({}, { locale }),
      failed,
      executorId,
      details: m.y1_adminlock_details_member({ userId: memberId, roles: revertedRoleNames.join(', ') }, { locale }),
    });
  }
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
  if (isAdminLockBypassed(guild, executorId, config.adminLockSecurityRoleIds)) return;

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
  if (!member) return;

  const adminRoles = [...member.roles.cache.filter((r) => roleGrantsAdministrator(r.permissions.bitfield)).values()];
  if (adminRoles.length === 0) return;

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  let failed = false;
  for (const role of adminRoles) {
    await member.roles.remove(role.id, m.y1_adminlock_reason_burst({}, { locale })).catch((err) => {
      failed = true;
      logger.warn('AdminLockService', `Impossible de retirer le rôle ${role.id} de ${executorId} (anti-rafale):`, err);
    });
  }

  const embed = new EmbedBuilder()
    .setTitle(failed ? m.y1_adminlock_failed_title({}, { locale }) : m.y1_adminlock_burst_title({}, { locale }))
    .setColor(0xed4245)
    .addFields(
      { name: m.y1_adminlock_burst_field_member({}, { locale }), value: `<@${executorId}>`, inline: true },
      { name: m.y1_adminlock_burst_field_roles({}, { locale }), value: adminRoles.map((r) => r.name).join(', '), inline: true },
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

export function registerAdminLockAuditListener(client: Client): void {
  client.on(Events.GuildAuditLogEntryCreate, async (entry, guild) => {
    try {
      const executorId = entry.executorId;
      if (!executorId) return;
      // Garde primaire anti-boucle - le revert du bot génère lui-même une nouvelle entrée d'audit log attribuée au bot.
      if (executorId === client.user?.id) return;

      const config = await getOrCreateAutoModConfig(guild.id);

      if (config.adminLockEnabled) {
        await handleNativeAdminChange(client, guild, entry, config).catch((err) => {
          logger.error('AdminLockService', 'Erreur détection native admin-lock:', err);
        });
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

  logger.info('Modules', 'Listener admin-lock (GuildAuditLogEntryCreate) enregistré.');
}
