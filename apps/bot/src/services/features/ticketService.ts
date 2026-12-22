import { staffOnly } from '../staff/staffScope.js';
import { canOpenTicketType, resolveTicketRoles, roleMentions, ticketAccessRoleIds, type TicketRoleRef } from './ticketRoles.js';
import { ticketTypeLook } from './ticketTypeLook.js';
import type { Guild as GuildConfig, Ticket, TicketMacro } from '@prisma/client';
import type { ColorResolvable, GuildTextBasedChannel, MessageComponentInteraction, MessageMentionOptions, OverwriteResolvable, User } from 'discord.js';
import { AuditLogEvent } from 'discord.js';
import { type Client, type APIInteractionGuildMember, type ButtonInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction, TextChannel, ChannelType, PermissionFlagsBits, PermissionsBitField, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder, LabelBuilder, TextInputBuilder, TextInputStyle, MessageFlags, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SeparatorSpacingSize, type Guild, type GuildMember, type ThreadChannel, Message, ComponentType } from 'discord.js';
import { kotboEventBus } from '@kotbo/core';
import { buildOpeningSuggestion, takePendingOpening } from './ticketKbService.js';
import { formatSupportHours, outOfHoursNotice, outOfHoursRefusal } from './ticketSupportHours.js';
import { notPausedWhere, RESET_AUTOMATIONS } from './ticketCloseRequestService.js';
import { approvalsComplete, normalizeApprovalsRequired } from './ticketHelpdesk.js';
import { fieldVisible } from './ticketTypeInput.js';
import { ticketGuildChannelId } from './ticketGuildChannel.js';
import { ensureBotCanPost } from '../../utils/channelAccess.js';
import prisma from '../../utils/db.js';
import { notify, notifyMany } from '../notifications/notifyService.js';
import { mayBeTicketChannel } from './ticketChannelLookup.js';
import { logger } from '../../utils/logger.js';
import { resolveLogChannel } from '../../utils/logChannel.js';
import { broadcastDashboardStateChange } from '../../api/shared/sharding.js';
import { COLORS, COLORS_RAW, successEmbed, errorEmbed, v2 } from '../../utils/embeds.js';
import { resolveEmojiShortcodes } from '../../utils/emojis.js';
import { generateTranscript } from './transcriptService.js';
import { ticketTranscriptFilter, transcriptDmRecipients, withClosedSpan } from './ticketTranscriptOptions.js';
import { beginTicketOpening, endTicketOpening, showRecordingNotice } from './ticketRecordingNotice.js';
import { resolveExecutor } from '../analytics/auditDiffService.js';
import { buildMemberCasePanel } from '../moderation/memberCaseService.js';
import { handleTicketTrigger } from './autoResponseService.js';
import { embedToV2 } from '../../utils/patchV2.js';
import { type BotLocale, resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import {
  applyMacroActions,
  getStaffSignature,
  listUsableMacros,
  MACRO_SELECT_LIMIT,
  markMacroUsed,
  renderMacroContent,
  sendAutoMacros,
  SIGNATURE_MAX_LENGTH,
  suggestMacros,
  withSignature,
} from './ticketMacroService.js';
import {
  ACTIVE_TICKET_STATUSES,
  checkMemberTicketQuota,
  checkStaffTicketLoad,
  relativeTimestamp,
  resolveTicketQuotas,
  resolveReopenMax,
} from './ticketQuotaService.js';
import {
  archiveTicket,
  checkRestoreEligibility,
  deletionLockMessage,
  DELETION_LOCK_DURATIONS,
  lockDurationLabel,
  lockTicketDeletion,
  nextRestoreAvailableAt,
  resolveDeletionLock,
  resolveLockDuration,
  restoreTicketFromTranscript,
  unarchiveTicket,
  unlockTicketDeletion,
} from './ticketLifecycleService.js';
import { UserFacingError } from '../../utils/userFacingError.js';
import { publicErrorMessage } from '../../utils/publicError.js';
import { guardTicketCapacity, TicketCapacityError } from './ticketCapacity.js';

function ticketLocale(client: Client, guildId: string): Promise<BotLocale> {
  return resolveGuildLocale(guildId, client.guilds?.cache.get(guildId)?.preferredLocale).catch(() => 'fr');
}

function capacityLimitLabel(limit: TicketCapacityError['limit'], locale: BotLocale): string {
  switch (limit) {
    case 'GUILD_CHANNELS': return m.y3_ticket_capacity_guild({}, { locale });
    case 'CATEGORY_CHANNELS': return m.y3_ticket_capacity_category({}, { locale });
    case 'ACTIVE_THREADS': return m.y3_ticket_capacity_threads({}, { locale });
  }
}

function sanitizeTicketChannelName(input: string): string {
  const cleaned = input
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!cleaned) return '';
  return cleaned.slice(0, 100);
}

export function buildTicketChannelName(input: string, fallbackSeed: string): string {
  const sanitizedInput = sanitizeTicketChannelName(input);
  const sanitizedFallback = sanitizeTicketChannelName(fallbackSeed) || 'ticket';
  const baseName = sanitizedInput || sanitizedFallback;
  const prefixedName = baseName.startsWith('ticket-') ? baseName : `ticket-${baseName}`;
  return prefixedName.slice(0, 100);
}

/** Question d'un formulaire de ticket, telle que relue du JSON de configuration (non validee). */
export type TicketFormField = {
  id: string;
  label: string;
  style?: string;
  required?: boolean;
  placeholder?: string;
  choices?: string[];
  /** Question posée seulement si la réponse à `fieldId` (menu ou boutons plus haut) est l'une de `equals`. */
  showIf?: { fieldId: string; equals: string[] } | null;
  // Les questions personnalisees ecrivent `maxLength`, les champs d'un type `max_length`.
  maxLength?: number;
  minLength?: number;
  max_length?: number;
  min_length?: number;
};

export type TicketPanelTypeConfig = {
  id: string;
  label: string;
  description?: string | null;
  emoji?: string | null;
  categoryId?: string | null;
  staffRoleId?: string | null;
  buttonStyle?: 'PRIMARY' | 'SECONDARY' | 'SUCCESS' | 'DANGER';
  // Rôles du type : voir `ticketRoles.ts`.
  staffRoleIds?: string[];
  supervisorRoleIds?: string[];
  pingRoleIds?: string[];
  openerRoleIds?: string[];
  // Message d'accueil propre au type ; vide = celui du serveur.
  welcomeTitle?: string | null;
  welcomeDesc?: string | null;
  // Apparence propre au type : voir `ticketTypeLook.ts`.
  embedColor?: string | null;
  embedThumbnail?: string | null;
  embedImage?: string | null;
  embedFooter?: string | null;
  // Panneau d'ouverture réservé à ce type, en plus du panneau général.
  panelChannelId?: string | null;
  panelTitle?: string | null;
  panelDesc?: string | null;
  mode?: 'CHANNEL' | 'DM' | 'THREAD' | null;
  anonymous?: boolean;
  staffServerRelay?: boolean;
  // Tickets internes : le salon du ticket est créé sur le serveur staff lié
  staffServerChannel?: boolean;
  staffServerCategoryId?: string | null;
  // Tri-etat : `null` signifie « suivre la configuration du serveur ».
  lockUntilClaim?: boolean | null;
  requireApproval?: boolean | null;
  fields?: TicketFormField[] | null;
  // Lus a l'ouverture, mais `normalizeTicketPanelTypes` ne les recopie pas.
  formEnabled?: unknown;
  formCustomFields?: unknown;
  // Surcharges de quota, meme convention tri-etat que ci-dessus.
  quotaOpenMax?: number | null;
  quotaCooldownMinutes?: number | null;
  quotaPeriodMax?: number | null;
  quotaReopenMax?: number | null;
};

/** Lit un reglage tri-etat d'un type de ticket : `null` = herite du serveur. */
function inheritedFlag(value: unknown): boolean | null {
  if (value === true) return true;
  if (value === false) return false;
  return null;
}

/** Meme convention que `inheritedFlag`, pour les surcharges numeriques. */
function inheritedNumber(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.floor(value);
  return rounded >= 1 ? rounded : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

function normalizeTicketPanelTypes(rawTypes: unknown, fallback: {
  label: string;
  description: string;
  categoryId: string | null;
  staffRoleId: string | null;
  buttonStyle?: TicketPanelTypeConfig['buttonStyle'];
  emoji?: string | null;
}): TicketPanelTypeConfig[] {
  if (Array.isArray(rawTypes) && rawTypes.length > 0) {
    return rawTypes
      .filter(isRecord)
      .map((item, index) => {
        const buttonStyle: TicketPanelTypeConfig['buttonStyle'] = item.buttonStyle === 'SECONDARY' || item.buttonStyle === 'SUCCESS' || item.buttonStyle === 'DANGER'
          ? item.buttonStyle
          : 'PRIMARY';

        const mode = item.mode === 'CHANNEL' || item.mode === 'DM' || item.mode === 'THREAD'
          ? item.mode as 'CHANNEL' | 'DM' | 'THREAD'
          : null;

        return {
          id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `ticket-type-${index + 1}`,
          label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : `Ticket ${index + 1}`,
          description: typeof item.description === 'string' ? item.description.trim().slice(0, 200) : null,
          emoji: typeof item.emoji === 'string' ? item.emoji.trim().slice(0, 64) : null,
          categoryId: typeof item.categoryId === 'string' && item.categoryId.trim() ? item.categoryId.trim() : null,
          staffRoleId: typeof item.staffRoleId === 'string' && item.staffRoleId.trim() ? item.staffRoleId.trim() : null,
          buttonStyle,
          welcomeTitle: text(item.welcomeTitle),
          welcomeDesc: text(item.welcomeDesc),
          ...ticketTypeLook(item),
          panelChannelId: text(item.panelChannelId),
          panelTitle: text(item.panelTitle),
          panelDesc: text(item.panelDesc),
          mode,
          anonymous: item.anonymous === true,
          staffServerRelay: item.staffServerRelay === true,
          staffServerChannel: item.staffServerChannel === true,
          staffServerCategoryId: typeof item.staffServerCategoryId === 'string' && item.staffServerCategoryId.trim() ? item.staffServerCategoryId.trim() : null,
          lockUntilClaim: inheritedFlag(item.lockUntilClaim),
          requireApproval: inheritedFlag(item.requireApproval),
          fields: Array.isArray(item.fields) ? item.fields : null,
          quotaOpenMax: inheritedNumber(item.quotaOpenMax),
          quotaCooldownMinutes: inheritedNumber(item.quotaCooldownMinutes),
          quotaPeriodMax: inheritedNumber(item.quotaPeriodMax),
          quotaReopenMax: inheritedNumber(item.quotaReopenMax),
        };
      })
      .filter((item) => item.label.length > 0);
  }

  return [{
    id: 'legacy',
    label: fallback.label,
    description: fallback.description,
    emoji: fallback.emoji ?? '📩',
    categoryId: fallback.categoryId,
    staffRoleId: fallback.staffRoleId,
    buttonStyle: fallback.buttonStyle ?? 'PRIMARY',
    lockUntilClaim: null,
    requireApproval: null,
    fields: null,
  }];
}

/** Libelle « reouvertures utilisees », sans denominateur quand rien ne plafonne. */
function reopenCapLabel(used: number, max: number | null, locale: BotLocale): string {
  return max === null
    ? m.y3_ticket_reopen_used({ used }, { locale })
    : m.y3_ticket_reopen_used_max({ used, max }, { locale });
}

/**
 * Refuse l'ouverture si un quota s'y oppose, et repond au membre. Renvoie
 * `true` quand l'interaction a ete traitee (donc que l'appelant doit s'arreter).
 *
 * Le message de refus nomme la limite atteinte : un membre qui ne sait pas
 * pourquoi il est refuse reessaie, ou ouvre un ticket ailleurs pour demander.
 */
async function refuseIfQuotaExceeded(
  client: Client,
  interaction: ButtonInteraction | StringSelectMenuInteraction,
  guildConfig: Record<string, unknown>,
  ticketType: TicketPanelTypeConfig,
  guildId: string,
  userId: string,
): Promise<boolean> {
  // Hors horaires : refusé avant le formulaire, sauf pour un administrateur.
  if (!(interaction.member as GuildMember | null)?.permissions.has(PermissionFlagsBits.Administrator)) {
    const refusal = outOfHoursRefusal(guildConfig, await resolveGuildLocale(guildId, interaction.guild?.preferredLocale ?? null));
    if (refusal) {
      await interaction.reply({ content: refusal, flags: [MessageFlags.Ephemeral] });
      return true;
    }
  }

  const quotas = resolveTicketQuotas(guildConfig, ticketType);
  const verdict = await checkMemberTicketQuota({ guildId, userId, quotas });
  if (verdict.ok) return false;

  const locale = await resolveGuildLocale(guildId, interaction.guild?.preferredLocale);
  let content: string;

  if (verdict.kind === 'COOLDOWN') {
    content = m.y3_ticket_quota_cooldown({ when: relativeTimestamp(verdict.retryAtMs) }, { locale });
  } else if (verdict.kind === 'PERIOD') {
    content = m.y3_ticket_quota_period({ max: verdict.max, hours: verdict.hours, when: relativeTimestamp(verdict.retryAtMs) }, { locale });
  } else if (verdict.blocking?.status === 'PENDING') {
    content = m.y3_ticket_quota_pending({}, { locale });
  } else if (verdict.blocking?.status === 'QUEUED') {
    content = m.y3_ticket_quota_queued({}, { locale });
  } else if (verdict.blocking?.channelId) {
    // client.channels.fetch : le ticket peut vivre sur le serveur staff lié.
    // Salon introuvable = ticket fantome en base : on laisse passer plutot que
    // de bloquer le membre sur un salon qui n'existe plus.
    const channel = await client.channels.fetch(verdict.blocking.channelId).catch(() => null);
    if (!channel) return false;

    const ticketRef = verdict.blocking.staffServerGuildId
      ? `https://discord.com/channels/${verdict.blocking.staffServerGuildId}/${verdict.blocking.channelId}`
      : `<#${verdict.blocking.channelId}>`;
    content = verdict.max === 1
      ? m.y3_ticket_quota_open_one({ ticket: ticketRef }, { locale })
      : m.y3_ticket_quota_open_many({ max: verdict.max, ticket: ticketRef }, { locale });
  } else {
    content = m.y3_ticket_quota_open({ max: verdict.max }, { locale });
  }

  await interaction.reply({ content, flags: [MessageFlags.Ephemeral] });
  return true;
}

/**
 * Verrouillage jusqu'a la prise en charge et validation prealable se reglent
 * pour tout le serveur, et un type de ticket peut trancher differemment. Le
 * reglage du type ne compte que s'il a ete decide (`true`/`false`) : laisse a
 * « heriter », il rend la main a la configuration du serveur.
 */
export function resolveLockUntilClaim(ticketType: TicketPanelTypeConfig, guildConfig: Record<string, unknown>): boolean {
  if (ticketType.lockUntilClaim !== null && ticketType.lockUntilClaim !== undefined) return ticketType.lockUntilClaim;
  return guildConfig.ticketLockUntilClaim === true;
}

export function resolveRequireApproval(ticketType: TicketPanelTypeConfig, guildConfig: Record<string, unknown>): boolean {
  if (ticketType.requireApproval !== null && ticketType.requireApproval !== undefined) return ticketType.requireApproval;
  return guildConfig.ticketApprovalEnabled === true;
}

/** Types de ticket du serveur, avec le type par défaut quand aucun n'est configuré. */
export function listTicketPanelTypes(guildConfig: Record<string, unknown>, locale: BotLocale = 'fr'): TicketPanelTypeConfig[] {
  const asText = (value: unknown, fallback: string) => (typeof value === 'string' && value ? value : fallback);
  const asId = (value: unknown) => (typeof value === 'string' ? value : null);

  return normalizeTicketPanelTypes(guildConfig.ticketTypes, {
    label: asText(guildConfig.ticketEmbedButtonText, m.y3_ticket_open_ticket({}, { locale })),
    description: asText(guildConfig.ticketEmbedDesc, m.y3_ticket_default_type_desc({}, { locale })),
    categoryId: asId(guildConfig.ticketCategoryId),
    staffRoleId: asId(guildConfig.ticketStaffRoleId),
    emoji: '📩',
    buttonStyle: 'PRIMARY',
  });
}

export function resolveTicketPanelType(guildConfig: Record<string, unknown>, typeId?: string | null, locale: BotLocale = 'fr'): TicketPanelTypeConfig {
  const ticketTypes = listTicketPanelTypes(guildConfig, locale);

  if (!typeId) {
    return ticketTypes[0];
  }

  return ticketTypes.find((type) => type.id === typeId) ?? ticketTypes[0];
}

function resolveButtonStyle(style?: TicketPanelTypeConfig['buttonStyle']): ButtonStyle {
  switch (style) {
    case 'SECONDARY': return ButtonStyle.Secondary;
    case 'SUCCESS': return ButtonStyle.Success;
    case 'DANGER': return ButtonStyle.Danger;
    default: return ButtonStyle.Primary;
  }
}

/**
 * Rebuilds the welcome message's V2 container with an updated status line.
 * The welcome message is Components V2 only (no embeds), so status updates
 * (claim/close/reopen) must edit the container directly instead of touching
 * a non-existent `.embeds[0]`.
 */
function buildTicketStatusContainer(
  ticket: { id: string; ticketTypeLabel?: string | null },
  bodyText: string,
  color: number,
  locale: BotLocale,
): ContainerBuilder {
  return new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(m.y3_ticket_status_title({ type: ticket.ticketTypeLabel || 'Ticket' }, { locale })))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(bodyText))
    .addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Kotbo · Ticket ID: ${ticket.id}`));
}

export async function renameTicketChannel(
  client: Client,
  ticket: { id: string; guildId: string; channelId: string | null; userId: string; username: string; reason: string; description: string },
  guildConfig: Record<string, unknown>,
  executor: { id: string; username: string },
  newName: string,
): Promise<string> {
  const locale = await ticketLocale(client, ticket.guildId);
  if (!ticket.channelId) {
    throw new Error(m.y3_ticket_rename_no_channel({}, { locale }));
  }

  const channel = await client.channels.fetch(ticket.channelId).catch(() => null);
  if (!channel || !(channel instanceof TextChannel)) {
    throw new Error(m.y3_ticket_rename_missing_channel({}, { locale }));
  }

  const finalName = buildTicketChannelName(newName, ticket.username || ticket.userId);

  // L'heure est prise AVANT le renommage : Discord le plafonne a deux par
  // tranche de dix minutes et par salon, et `@discordjs/rest` ne rejette pas
  // sur un 429 — il attend la fin de la fenetre. Sans cette capture, le log
  // porterait l'heure a laquelle l'attente s'est terminee.
  const renommeA = new Date();
  await channel.setName(finalName, m.y3_ticket_rename_reason({ user: executor.username }, { locale }));

  await logTicketEvent(client, guildConfig, 'RENAMED', ticket, executor, finalName, renommeA);

  await channel.send({
    embeds: [successEmbed(m.y3_ticket_renamed_title({}, { locale }), m.y3_ticket_renamed_desc({ name: finalName, id: executor.id }, { locale }))],
  }).catch(() => null);

  return finalName;
}

/**
 * Checks if a member has permission to moderate/manage tickets.
 */
export function canManageTicket(member: GuildMember | APIInteractionGuildMember | null | undefined, guildConfig: Record<string, unknown>, ticket?: TicketRoleRef | null): boolean {
  if (!member) return false;

  const permissionBits = (member as GuildMember | APIInteractionGuildMember).permissions;
  const permissions = typeof permissionBits === 'string'
    ? new PermissionsBitField(BigInt(permissionBits))
    : new PermissionsBitField(permissionBits ?? 0n);
  if (permissions.has(PermissionFlagsBits.Administrator)) return true;

  const guildMemberRoles = (member as GuildMember).roles as { cache?: Map<string, unknown> } | undefined;
  const roleIds = guildMemberRoles?.cache
    ? Array.from(guildMemberRoles.cache.keys())
    : Array.isArray((member as APIInteractionGuildMember).roles)
      ? (member as APIInteractionGuildMember).roles
      : [];

  return ticketAccessRoleIds(guildConfig, ticket ?? {}).some((id) => roleIds.includes(id));
}

// ─── Blacklist d'ouverture ────────────────────────────────────────────────────

export type TicketBlacklistEntry = {
  reason: string | null;
  expiresAt: Date | null;
  /**
   * La blacklist ferme la creation de nouveaux tickets. Ce drapeau decide si
   * elle ferme aussi la reouverture d'un dossier deja traite : un membre exclu
   * peut avoir un litige en cours qu'on ne veut pas enterrer avec lui.
   */
  allowReopen: boolean;
};

/**
 * Renvoie l'entree de blacklist qui bloque encore ce membre, ou `null`.
 *
 * Une entree arrivee a echeance est supprimee au passage plutot que filtree a
 * chaque lecture : sans cela, la liste affichee au staff se remplirait de
 * sanctions eteintes qu'il faudrait nettoyer a la main.
 */
export async function findActiveTicketBlacklist(guildId: string, userId: string): Promise<TicketBlacklistEntry | null> {
  const entry = await prisma.ticketBlacklist.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { id: true, reason: true, expiresAt: true, allowReopen: true },
  }).catch(() => null);
  if (!entry) return null;

  if (entry.expiresAt && entry.expiresAt.getTime() <= Date.now()) {
    await prisma.ticketBlacklist.delete({ where: { id: entry.id } }).catch(() => null);
    return null;
  }

  return { reason: entry.reason, expiresAt: entry.expiresAt, allowReopen: entry.allowReopen };
}

/** Message ephemere affiche au membre blacklisté qui tente d'ouvrir un ticket. */
export function ticketBlacklistMessage(entry: TicketBlacklistEntry, locale: BotLocale = 'fr'): string {
  const reasonLine = entry.reason ? `\n${m.y3_ticket_blacklist_reason({ reason: entry.reason }, { locale })}` : '';
  const untilLine = entry.expiresAt
    ? `\n${m.y3_ticket_blacklist_until({ ts: Math.floor(entry.expiresAt.getTime() / 1000) }, { locale })}`
    : '';
  return `${m.y3_ticket_blacklisted({}, { locale })}${reasonLine}${untilLine}`;
}

/**
 * Repond a l'interaction et renvoie `true` si le membre est blackliste.
 * Regroupe ici pour que les quatre points d'entree d'ouverture (boutons, menu,
 * commande, MP) appliquent exactement la meme regle.
 */
async function rejectIfBlacklisted(
  guildId: string,
  userId: string,
  locale: BotLocale,
  reply: (content: string) => Promise<unknown>,
): Promise<boolean> {
  const entry = await findActiveTicketBlacklist(guildId, userId);
  if (!entry) return false;
  await reply(ticketBlacklistMessage(entry, locale)).catch(() => null);
  return true;
}

// ─── Verrouillage jusqu'a la prise en charge ─────────────────────────────────

/**
 * Ouvre ou ferme l'ecriture dans le salon d'un ticket sans toucher a sa
 * visibilite : l'auteur et le staff continuent de tout voir, personne ne peut
 * ecrire tant que le ticket n'est pas pris en charge.
 */
export async function applyTicketLockState(
  client: Client,
  ticket: { channelId: string | null; threadId: string | null; mode: string; userId: string; staffRoleId: string | null; ticketTypeId?: string | null },
  guildConfig: Record<string, unknown>,
  locked: boolean,
): Promise<void> {
  const channelId = ticket.channelId || ticket.threadId;
  if (!channelId) return;

  const channel = client.channels.cache.get(channelId) || await client.channels.fetch(channelId).catch(() => null);
  if (!channel) return;

  // Un fil n'a pas d'overwrites propres : Discord expose le verrou directement.
  if (channel.isThread()) {
    const thread = channel as ThreadChannel;
    const locale = await resolveGuildLocale(thread.guildId, thread.guild?.preferredLocale).catch(() => 'fr' as const);
    await thread.setLocked(locked, locked ? m.y3_ticket_lock_wait_reason({}, { locale }) : m.y3_ticket_claimed_reason({}, { locale })).catch(() => null);
    return;
  }

  if (!(channel instanceof TextChannel)) return;

  const targets = [ticket.userId, ...ticketAccessRoleIds(guildConfig, ticket)];

  // `true` et non `null` au deverrouillage : c'est ce que pose la creation du
  // salon. Rendre le droit a l'heritage laisserait la categorie decider.
  for (const targetId of new Set(targets)) {
    await channel.permissionOverwrites.edit(targetId, { SendMessages: !locked }).catch(() => null);
  }
}

/**
 * Sends the ticket opening embed in the configured channel using V2 components.
 * Buttons or dropdown are embedded directly inside the container.
 */
/**
 * Textes que le bot compose lui-meme quand l'admin n'en a pas ecrit. Exposes
 * plutot qu'ecrits deux fois : la mise en route les depose dans la
 * configuration pour qu'ils soient visibles et modifiables, et l'envoi s'en
 * sert quand le champ est reste vide.
 *
 * Les jetons `{user}`, `{type_label}` et compagnie traversent la traduction
 * tels quels, ils sont remplaces au moment de l'envoi.
 */
export function ticketDefaultTexts(locale: BotLocale) {
  return {
    ticketEmbedTitle: m.ticket_default_panel_title({}, { locale }),
    ticketEmbedDesc: m.ticket_default_panel_desc({}, { locale }),
    ticketEmbedButtonText: m.ticket_default_panel_button({}, { locale }),
    ticketWelcomeTitle: m.ticket_default_welcome_title({ type_label: '{type_label}' }, { locale }),
    ticketWelcomeDesc: m.ticket_default_welcome_desc(
      { user: '{user}', staff_mention: '{staff_mention}', description: '{description}' },
      { locale },
    ),
    ticketWelcomeFooter: m.ticket_default_welcome_footer({ ticket_id: '{ticket_id}' }, { locale }),
    ticketInactivityMessage: m.ticket_default_inactivity({ user: '{user}' }, { locale }),
  };
}

/**
 * Les panneaux d'ouverture deja en place dans le salon, retires avant le notre.
 *
 * Reprendre un serveur habite, c'est presque toujours reprendre un salon de
 * tickets qui en porte deja un - celui du bot qu'on remplace. Sans ce menage,
 * le salon finissait avec deux panneaux empiles : l'ancien, dont les boutons ne
 * repondent plus une fois l'autre bot parti, et le notre en dessous. Les
 * membres cliquaient sur le premier.
 *
 * Trois garde-fous, parce qu'on efface chez quelqu'un d'autre : seuls les
 * messages de bots sont regardes - jamais ceux d'un humain, quoi qu'ils
 * contiennent -, il leur faut des composants pour compter comme un panneau, ce
 * qui laisse tranquille une annonce ou un embed de presentation, et le nombre
 * comme la fenetre de lecture sont bornes. Un echec ne fait rien echouer : un
 * panneau en trop se supprime a la main, un panneau jamais publie ne se
 * rattrape pas.
 */
async function clearPreviousTicketPanels(channel: TextChannel): Promise<number> {
  const SCAN = 50;
  const MAX_DELETIONS = 10;

  const recent = await channel.messages.fetch({ limit: SCAN }).catch(() => null);
  if (!recent) return 0;

  const panels = [...recent.values()]
    .filter((message) => message.author?.bot && message.components.length > 0)
    .slice(0, MAX_DELETIONS);

  let removed = 0;
  for (const message of panels) {
    // Supprimer le message d'un autre bot demande « Gerer les messages ». Sans
    // la permission, on garde le sien et on publie quand meme.
    const done = await message.delete().then(() => true).catch(() => false);
    if (done) removed += 1;
  }

  if (removed > 0) {
    logger.info('Ticket', `${removed} ancien(s) panneau(x) retire(s) de #${channel.name} (${channel.guild.id})`);
  }
  return removed;
}

export async function sendTicketSetupEmbed(client: Client, guildId: string, typeId?: string): Promise<void> {
  const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });
  const ownType = typeId && guildConfig
    ? listTicketPanelTypes(guildConfig as unknown as Record<string, unknown>).find((type) => type.id === typeId)
    : undefined;
  if (typeId && !ownType?.panelChannelId) {
    throw new UserFacingError("Choisis le salon du panneau de ce type et enregistre avant de l'envoyer.");
  }
  const panelChannelId = ownType?.panelChannelId ?? guildConfig?.ticketChannelId;
  if (!guildConfig || !panelChannelId) {
    throw new UserFacingError("Le salon d'embed des tickets n'est pas configuré.");
  }

  // Repli sur un appel REST : le cache peut ne pas porter un salon cree a
  // l'instant, et l'absence du cache ne veut pas dire que le salon n'existe pas.
  //
  // Tout salon de serveur ou l'on peut ecrire convient, y compris un salon
  // d'annonces : c'est un choix legitime pour un panneau, et la mise en route
  // accepte deja d'en reprendre un.
  const channel = client.channels.cache.get(panelChannelId)
    ?? await client.channels.fetch(panelChannelId).catch(() => null);
  // Le salon doit être sur ce serveur : l'identifiant vient du formulaire.
  if (!channel || !channel.isTextBased() || channel.isDMBased() || channel.guildId !== guildId) {
    throw new UserFacingError("Le salon d'embed des tickets est introuvable ou n'est pas un salon textuel.");
  }

  const colorHex = ownType?.embedColor || guildConfig.ticketEmbedColor || '#5865F2';
  const color = typeof colorHex === 'string' ? parseInt(colorHex.replace('#', ''), 16) : COLORS_RAW.primary;

  // Un texte ecrit par l'admin est republie tel quel, sans traduction : il lui
  // appartient. La langue du serveur ne sert qu'aux textes que le bot compose
  // lui-meme, defauts compris.
  const discordGuild = client.guilds.cache.get(guildId);
  const locale = await resolveGuildLocale(guildId, discordGuild?.preferredLocale ?? null);

  // Le salon du panneau vient du service de tickets, pas de la mise en place :
  // sur un serveur ferme a @everyone, le bot peut ne pas y avoir acces.
  if (channel.guild) await ensureBotCanPost(channel.guild, channel, m.y3_ticket_panel_access_reason({}, { locale }));

  // Un champ vide veut dire « le texte par defaut », compose ici dans la langue
  // du serveur : le figer en base le laisserait dans la langue du jour ou la
  // configuration est nee.
  const defaults = ticketDefaultTexts(locale);
  const panelTitle = guildConfig.ticketEmbedTitle?.trim() || defaults.ticketEmbedTitle;
  const panelDesc = guildConfig.ticketEmbedDesc?.trim() || defaults.ticketEmbedDesc;
  const panelButton = guildConfig.ticketEmbedButtonText?.trim() || defaults.ticketEmbedButtonText;

  const ticketTypes = ownType ? [ownType] : normalizeTicketPanelTypes(guildConfig.ticketTypes, {
    label: panelButton,
    description: panelDesc,
    categoryId: guildConfig.ticketCategoryId ?? null,
    staffRoleId: guildConfig.ticketStaffRoleId ?? null,
    emoji: '📩',
    buttonStyle: 'PRIMARY',
  });

  const title = resolveEmojiShortcodes(ownType ? ownType.panelTitle || ownType.label : panelTitle);
  let desc = resolveEmojiShortcodes(ownType ? ownType.panelDesc || ownType.description || panelDesc : panelDesc);
  if (!ownType && ticketTypes.length > 0 && guildConfig.ticketPanelShowTypes !== false) {
    desc += `\n\n${m.panel_tickets_types_heading({}, { locale })}\n`;
    ticketTypes.forEach(t => {
      desc += `${t.emoji || '📩'} **${t.label}** - ${t.description}\n`;
    });
  }

  // Les horaires gardent leur place même quand la description est longue.
  const hours = formatSupportHours(guildConfig, locale);
  const embed = new EmbedBuilder()
    .setTitle(title.substring(0, 256))
    .setDescription(hours ? `${desc.substring(0, 3998 - hours.length)}\n\n${hours}` : desc.substring(0, 4000))
    .setColor(color);

  const panelThumbnail = ownType?.embedThumbnail || guildConfig.ticketEmbedThumbnail;
  const panelImage = ownType?.embedImage || guildConfig.ticketEmbedImage;
  const panelFooter = ownType?.embedFooter || guildConfig.ticketEmbedFooter;
  if (panelThumbnail) {
    embed.setThumbnail(panelThumbnail);
  }
  if (panelImage) {
    embed.setImage(panelImage);
  }
  if (panelFooter) {
    embed.setFooter({ text: resolveEmojiShortcodes(panelFooter).substring(0, 2048) });
  } else {
    embed.setFooter({ text: m.panel_tickets_default_footer({}, { locale }) });
  }
  if (guildConfig.ticketEmbedAuthorName) {
    embed.setAuthor({
      name: resolveEmojiShortcodes(guildConfig.ticketEmbedAuthorName).substring(0, 256),
      iconURL: guildConfig.ticketEmbedAuthorIcon || undefined
    });
  }

  const container = embedToV2(embed);

  const embedType = guildConfig.ticketEmbedType || 'BUTTONS';

  if (embedType === 'DROPDOWN' && !ownType) {
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId('ticket:select_type')
      .setPlaceholder(m.panel_tickets_select_placeholder({}, { locale }))
      .addOptions(
        ticketTypes.map((type) => ({
          label: type.label.slice(0, 80),
          description: type.description?.slice(0, 100) || undefined,
          value: type.id,
          emoji: type.emoji || undefined,
        }))
      );

    container.addActionRowComponents(
      new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu)
    );
  } else {
    const buttons = ticketTypes.map((type) => new ButtonBuilder()
      .setCustomId(`ticket:open_modal:${type.id}`)
      .setLabel(type.label.slice(0, 80))
      .setStyle(resolveButtonStyle(type.buttonStyle))
      .setEmoji(type.emoji || '📩'));

    for (let index = 0; index < buttons.length; index += 5) {
      container.addActionRowComponents(
        new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(index, index + 5))
      );
    }
  }

  // Accès à ses propres tickets clos, sur une ligne à part pour ne pas se
  // confondre avec les types d'ouverture : le panneau qui s'ouvre est éphémère,
  // personne d'autre ne voit l'historique du membre.
  if (guildConfig.ticketHistoryPanelEnabled && !ownType) {
    container.addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId('ticket:history')
          .setLabel(m.panel_tickets_history_button({}, { locale }))
          .setStyle(ButtonStyle.Secondary)
          .setEmoji('🗂️'),
      )
    );
  }

  // Avant l'envoi, pas apres : publier puis nettoyer laisserait, si la
  // suppression echoue, le nouveau panneau sous l'ancien - l'ordre exact qu'on
  // cherche a eviter.
  // Un panneau de type s'ajoute : il ne retire pas ceux déjà publiés dans le salon.
  if (!ownType && channel instanceof TextChannel) await clearPreviousTicketPanels(channel);

  await channel.send(v2(container));
  logger.success('Ticket', `Embed d'ouverture envoyé avec succès dans #${channel.name} (${guildId})`);
}

function buildTicketWelcomeContainer(
  guildConfig: GuildConfig,
  ticketType: TicketPanelTypeConfig,
  ticket: Pick<Ticket, 'id'>,
  user: { id: string; username: string },
  staffMention: string | null,
  reason: string,
  description: string,
  locale: BotLocale
): ContainerBuilder {
  const replaceTemplates = (str: string) => {
    if (!str) return '';
    return str
      .replace(/{user}/g, `<@${user.id}>`)
      .replace(/{username}/g, user.username)
      .replace(/{staff_mention}/g, staffMention || '')
      .replace(/{type_label}/g, ticketType.label || 'Ticket')
      .replace(/{ticket_id}/g, ticket.id)
      .replace(/{reason}/g, reason)
      .replace(/{description}/g, description);
  };

  // Les jetons `{user}`, `{type_label}` et compagnie traversent la traduction
  // tels quels : `replaceTemplates` les remplace juste apres.
  const defaults = ticketDefaultTexts(locale);
  const title = replaceTemplates(ticketType.welcomeTitle || guildConfig.ticketWelcomeTitle?.trim() || defaults.ticketWelcomeTitle);
  const desc = replaceTemplates(ticketType.welcomeDesc || guildConfig.ticketWelcomeDesc?.trim() || defaults.ticketWelcomeDesc);
  const footerText = replaceTemplates(ticketType.embedFooter || guildConfig.ticketWelcomeFooter?.trim() || defaults.ticketWelcomeFooter);
  
  const welcomeColorHex = ticketType.embedColor || guildConfig.ticketWelcomeColor || '#5865F2';
  const color = typeof welcomeColorHex === 'string' ? parseInt(welcomeColorHex.replace('#', ''), 16) : COLORS_RAW.primary;

  const notice = outOfHoursNotice(guildConfig, locale);
  const embed = new EmbedBuilder()
    .setTitle(title.substring(0, 256))
    .setDescription(notice ? `${desc.substring(0, 3998 - notice.length)}\n\n${notice}` : desc.substring(0, 4000))
    .setColor(color);

  if (footerText) {
    embed.setFooter({ text: footerText.substring(0, 2048) });
  }

  const thumbnail = ticketType.embedThumbnail || guildConfig.ticketWelcomeThumbnail;
  if (thumbnail) {
    embed.setThumbnail(thumbnail);
  }

  const image = ticketType.embedImage || guildConfig.ticketWelcomeImage;
  if (image) {
    embed.setImage(image);
  }

  return embedToV2(embed);
}

/**
 * Styles qu'un modal Discord ne sait pas afficher : ils sont poses dans le
 * ticket apres son ouverture. Un style absent ou inconnu vaut du texte court.
 */
const INTERACTIVE_FIELD_STYLES = new Set(['SELECT', 'RADIO', 'FILE']);

/** Questions personnalisees configurees pour ce type, sinon celles du serveur. */
function resolveCustomFormFields(ticketType: TicketPanelTypeConfig, guildConfig: GuildConfig): TicketFormField[] {
  const fields: unknown = ticketType?.formCustomFields ?? guildConfig?.ticketFormCustomFields;
  return Array.isArray(fields) ? fields.filter((f): f is TicketFormField => !!f && typeof f === 'object') : [];
}

/**
 * Questions a poser dans le modal d'ouverture. Les menus, boutons et fichiers
 * en sont exclus : Discord ne sait pas les afficher dans un modal, c'est
 * `setupInteractiveTicketQuestions` qui les pose dans le ticket. On ecarte
 * aussi les champs sans identifiant, sans intitule ou en doublon, qu'un modal
 * refuse en bloc - un seul champ invalide empechait toute ouverture.
 */
function resolveModalFormFields(ticketType: TicketPanelTypeConfig, guildConfig: GuildConfig): TicketFormField[] {
  const seenIds = new Set<string>();
  return resolveCustomFormFields(ticketType, guildConfig)
    .filter((f) => {
      if (INTERACTIVE_FIELD_STYLES.has(f.style ?? '')) return false;
      const id = typeof f.id === 'string' ? f.id.trim() : '';
      const label = typeof f.label === 'string' ? f.label.trim() : '';
      if (!id || !label || seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    })
    .slice(0, 5);
}

async function showTicketOpeningModal(
  client: Client,
  interaction: StringSelectMenuInteraction | ButtonInteraction,
  ticketType: TicketPanelTypeConfig,
  guildConfig: GuildConfig
): Promise<void> {
  const locale = await resolveGuildLocale(interaction.guildId, interaction.guild?.preferredLocale);
  const member = interaction.member as GuildMember;
  if (!member.permissions.has(PermissionFlagsBits.Administrator) && !canOpenTicketType(guildConfig, ticketType.id, [...member.roles.cache.keys()])) {
    await interaction.reply({ content: m.y3_ticket_opener_refusal({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const isFormEnabled = ticketType.formEnabled !== undefined
    ? ticketType.formEnabled
    : (guildConfig.ticketFormEnabled !== undefined ? guildConfig.ticketFormEnabled : true);

  if (isFormEnabled === false) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const reason = ticketType.label || 'Ticket';
    const description = m.y3_ticket_no_desc_form_disabled({}, { locale });
    await executeTicketCreation(client, interaction, ticketType, reason, description);
    return;
  }

  const customFields = resolveCustomFormFields(ticketType, guildConfig);
  const modalFields = resolveModalFormFields(ticketType, guildConfig);

  // Formulaire compose uniquement de questions interactives : il n'y a rien a
  // mettre dans le modal, on ouvre directement et les questions sont posees
  // dans le ticket. Sans ce cas, Discord rejetait un modal sans composant.
  if (customFields.length > 0 && modalFields.length === 0) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    await executeTicketCreation(
      client,
      interaction,
      ticketType,
      ticketType.label || 'Ticket',
      m.y3_ticket_questions_in_ticket({}, { locale }),
    );
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(`modal:ticket:open:${ticketType.id}`)
    .setTitle((ticketType.label || guildConfig.ticketEmbedTitle || m.y3_ticket_open_ticket({}, { locale })).substring(0, 45));

  if (modalFields.length > 0) {
    const rows = modalFields.map((f) => {
      const input = new TextInputBuilder()
        .setCustomId(f.id)
        .setStyle(f.style === 'PARAGRAPH' ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setRequired(f.required !== false);

      if (f.placeholder) {
        input.setPlaceholder(f.placeholder.substring(0, 100));
      }
      if (typeof f.maxLength === 'number') {
        input.setMaxLength(f.maxLength);
      }
      if (typeof f.minLength === 'number') {
        input.setMinLength(f.minLength);
      }
      return new LabelBuilder().setLabel(f.label.substring(0, 45)).setTextInputComponent(input);
    });
    modal.addLabelComponents(...rows);
  } else {
    // Rétrocompatibilité avec les champs par défaut du type
    const fieldsToUse = Array.isArray(ticketType.fields) && ticketType.fields.length > 0
      ? ticketType.fields.slice(0, 5)
      : null;

    if (fieldsToUse) {
      const rows = fieldsToUse.map((f) => {
        const input = new TextInputBuilder()
          .setCustomId(f.id)
          .setStyle(f.style === 'PARAGRAPH' ? TextInputStyle.Paragraph : TextInputStyle.Short)
          .setRequired(f.required !== false);

        if (f.placeholder) {
          input.setPlaceholder(f.placeholder.substring(0, 100));
        }
        if (typeof f.max_length === 'number') {
          input.setMaxLength(f.max_length);
        }
        if (typeof f.min_length === 'number') {
          input.setMinLength(f.min_length);
        }
        return new LabelBuilder().setLabel(f.label.substring(0, 45)).setTextInputComponent(input);
      });
      modal.addLabelComponents(...rows);
    } else {
      const isSalon = ticketType.label.toLowerCase().includes('salon');

      const reasonInput = new TextInputBuilder()
        .setCustomId('reason')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder(m.y3_ticket_modal_reason_ph({}, { locale }))
        .setRequired(true)
        .setMaxLength(100);

      if (isSalon) {
        reasonInput.setValue(m.y3_ticket_modal_channel_request({}, { locale }));
      }

      const descInput = new TextInputBuilder()
        .setCustomId('description')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder(m.y3_ticket_modal_desc_ph({}, { locale }))
        .setRequired(true)
        .setMaxLength(1000);

      if (isSalon) {
        descInput.setValue(m.y3_ticket_modal_channel_desc({}, { locale }));
      }

      modal.addLabelComponents(
        new LabelBuilder().setLabel(m.y3_ticket_modal_reason_label({}, { locale })).setTextInputComponent(reasonInput),
        new LabelBuilder().setLabel(m.y3_ticket_modal_desc_label({}, { locale })).setTextInputComponent(descInput)
      );
    }
  }

  await interaction.showModal(modal);
}

/**
 * Handles select menu interactions for ticket type selection
 */
export async function handleTicketSelectMenu(client: Client, customId: string, interaction: StringSelectMenuInteraction): Promise<void> {
  const { guildId, user, member, guild } = interaction;
  if (!guildId || !guild || !member) return;

  const isMacroSend = customId.startsWith('ticket:macro_send:');
  if (customId !== 'ticket:select_type' && customId !== 'ticket:history_select' && !isMacroSend) return;

  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
  const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guildConfig) {
    await interaction.reply({ content: m.y3_ticket_no_config({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  if (isMacroSend) {
    await sendChosenMacro(
      client,
      interaction,
      customId.split(':')[2] ?? '',
      guildId,
      guild,
      member as GuildMember,
      guildConfig,
    );
    return;
  }

  // Fiche d'un ticket choisi dans l'historique personnel du membre.
  if (customId === 'ticket:history_select') {
    const [selected] = await fetchTicketHistory(guildId, user.id)
      .then((tickets) => tickets.filter((t) => t.id === interaction.values[0]));
    if (!selected) {
      await interaction.reply({ content: m.y3_ticket_not_viewable({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const blacklist = await findActiveTicketBlacklist(guildId, user.id);
    const view = buildTicketHistoryDetail(selected, guildConfig, blacklist, locale);
    await interaction.update({ embeds: view.embeds, components: view.components });
    return;
  }

  const typeId = interaction.values[0];
  const ticketType = resolveTicketPanelType(guildConfig, typeId, locale);

  const isBlacklisted = await rejectIfBlacklisted(guildId, user.id, locale, (content) =>
    interaction.reply({ content, flags: [MessageFlags.Ephemeral] }));
  if (isBlacklisted) return;

  // Quotas d'ouverture : nombre de tickets simultanes, cooldown, quota sur
  // periode. Chacun est desactive par defaut ; sans aucun quota actif, rien ne
  // limite plus l'ouverture.
  const quotaRefusal = await refuseIfQuotaExceeded(client, interaction, guildConfig, ticketType, guildId, user.id);
  if (quotaRefusal) return;

  await showTicketOpeningModal(client, interaction, ticketType, guildConfig);
}

// ─── Macros ──────────────────────────────────────────────────────────────────

/**
 * Panneau ephemere du staff dans un ticket : ses macros, une reponse libre et
 * sa signature. Envoye a la prise en charge et rouvert par le bouton Macros.
 *
 * Le selecteur ne montre que ce que ce membre du staff peut envoyer ici : les
 * macros restreintes a d'autres types de ticket ou a d'autres roles n'y
 * apparaissent pas, plutot que d'echouer au moment du clic.
 */
async function buildStaffPanel(ticket: Ticket, member: GuildMember) {
  const [macros, signature] = await Promise.all([
    listUsableMacros({
      guildId: ticket.guildId,
      ticketTypeId: ticket.ticketTypeId,
      staffRoleIds: [...member.roles.cache.keys()],
    }),
    getStaffSignature(ticket.guildId, member.id),
  ]);

  // Les macros suggerees remontent en tete : c'est tout l'interet de la
  // suggestion, qui ne sert a rien si elle reste noyee au milieu du menu.
  const suggested = new Set(suggestMacros(macros, `${ticket.reason} ${ticket.description}`).map((macro) => macro.id));
  const ordered = [...macros].sort((a, b) => Number(suggested.has(b.id)) - Number(suggested.has(a.id)));

  const locale = await resolveGuildLocale(ticket.guildId, member.guild?.preferredLocale);
  const lines = [
    m.y3_ticket_panel_title({}, { locale }),
    macros.length === 0
      ? m.y3_ticket_panel_no_macro({}, { locale })
      : suggested.size > 0
        ? m.y3_ticket_panel_macros_suggested({ count: macros.length, suggested: suggested.size }, { locale })
        : m.y3_ticket_panel_macros({ count: macros.length }, { locale }),
    signature.content
      ? m.y3_ticket_panel_signature({}, { locale })
      : m.y3_ticket_panel_no_signature({}, { locale }),
    signature.sendAsMe
      ? m.y3_ticket_panel_as_me({}, { locale })
      : m.y3_ticket_panel_as_bot({}, { locale }),
  ];

  const components: ActionRowBuilder<StringSelectMenuBuilder | ButtonBuilder>[] = [];
  if (macros.length > 0) {
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId(`ticket:macro_send:${ticket.id}`)
        .setPlaceholder(m.y3_ticket_panel_select({}, { locale }))
        .addOptions(
          ordered.slice(0, MACRO_SELECT_LIMIT).map((macro) => ({
            label: macro.name.slice(0, 100),
            value: macro.id,
            description: [suggested.has(macro.id) ? m.y3_ticket_panel_suggested({}, { locale }) : null, macro.category]
              .filter(Boolean)
              .join(' · ')
              .slice(0, 100) || undefined,
            emoji: macro.emoji || undefined,
          })),
        ),
    ));
  }
  components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`ticket:reply:${ticket.id}`).setLabel(m.y3_ticket_btn_reply({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('✍️'),
    new ButtonBuilder().setCustomId(`ticket:signature:${ticket.id}`).setLabel(m.y3_ticket_btn_signature({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🖋️'),
    new ButtonBuilder()
      .setCustomId(`ticket:sendas:${ticket.id}`)
      .setLabel(signature.sendAsMe ? m.y3_ticket_btn_send_bot({}, { locale }) : m.y3_ticket_btn_send_me({}, { locale }))
      .setStyle(ButtonStyle.Secondary)
      .setEmoji(signature.sendAsMe ? '🤖' : '👤'),
  ));

  return { content: lines.join('\n'), components };
}

/**
 * Poste un message du staff dans un ticket : signature collee dessous, envoi a
 * son nom par webhook s'il l'a choisi, et tour de parole enregistre. Le suivi
 * des messages ignore bots et webhooks, comme pour la reponse du dashboard.
 */
export async function postStaffMessage(params: {
  channel: { send: (options: { content: string; allowedMentions?: MessageMentionOptions }) => Promise<{ id: string }> };
  ticket: Ticket;
  staff: GuildMember;
  /** Texte deja rendu. */
  content: string;
  vars: Parameters<typeof renderMacroContent>[1];
  allowedMentions?: MessageMentionOptions;
  /** Profil d'equipe choisi : il remplace le nom et l'avatar du staff, et sa signature personnelle. */
  profile?: { name: string; avatarUrl: string | null };
}): Promise<string> {
  const settings = await getStaffSignature(params.ticket.guildId, params.staff.id);
  const signature = settings.content && !params.profile ? renderMacroContent(settings.content, params.vars) : null;
  const identity = params.profile
    ? { username: params.profile.name, avatarURL: params.profile.avatarUrl ?? undefined }
    : settings.sendAsMe
      ? { username: params.staff.displayName, avatarURL: params.staff.displayAvatarURL() }
      : null;

  let messageId = '';
  for (const part of withSignature(params.content, signature)) {
    const options = { content: part, allowedMentions: params.allowedMentions };
    const viaWebhook = identity ? await sendAsStaff(params.channel, identity, options) : null;
    const sent = viaWebhook ?? await params.channel.send(options);
    messageId ||= sent.id;
  }

  const now = new Date();
  await prisma.ticket.update({
    where: { id: params.ticket.id },
    data: { lastStaffMessageAt: now, ...(params.ticket.firstResponseAt ? {} : { firstResponseAt: now, firstResponderId: params.staff.id }) },
  }).catch(() => null);

  return messageId;
}

/**
 * Envoie au nom du staff via un webhook du salon (celui du parent pour un fil).
 * Null quand c'est impossible (permission, type de salon, pseudo refuse par
 * Discord) : l'appelant retombe alors sur un envoi par le bot.
 */
async function sendAsStaff(
  channel: unknown,
  identity: { username: string; avatarURL?: string },
  options: { content: string; allowedMentions?: MessageMentionOptions },
): Promise<{ id: string } | null> {
  const target = channel as GuildTextBasedChannel;
  const thread = target.isThread() ? target : null;
  const parent = thread ? thread.parent : target;
  if (!parent || !('fetchWebhooks' in parent)) return null;

  const me = parent.guild.members.me;
  if (!me?.permissionsIn(parent).has(PermissionFlagsBits.ManageWebhooks)) return null;

  // Discord ne rend le jeton que des webhooks crees par le bot : rien a stocker.
  const hooks = await parent.fetchWebhooks().catch(() => null);
  const hook = hooks?.find((h) => h.owner?.id === me.id && h.token !== null)
    ?? await parent.createWebhook({
      name: 'Kotbo · tickets',
      reason: m.y3_ticket_webhook_reason({}, { locale: await resolveGuildLocale(parent.guild.id, parent.guild.preferredLocale) }),
    }).catch(() => null);
  if (!hook?.token) return null;

  return hook.send({
    ...options,
    username: identity.username.slice(0, 80),
    avatarURL: identity.avatarURL,
    ...(thread ? { threadId: thread.id } : {}),
  }).catch(() => null);
}

async function showMacroPicker(
  interaction: ButtonInteraction,
  ticketId: string,
  member: GuildMember,
  guildConfig: Record<string, unknown>,
): Promise<void> {
  const locale = await resolveGuildLocale(interaction.guildId, interaction.guild?.preferredLocale);
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) {
    await interaction.reply({ content: m.y3_ticket_not_found_db({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  if (!canManageTicket(member, guildConfig, ticket)) {
    await interaction.reply({ content: m.y3_ticket_macros_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  await interaction.reply({ ...(await buildStaffPanel(ticket, member)), flags: [MessageFlags.Ephemeral] });
}

/**
 * Poste une macro dans le salon d'un ticket, applique ses actions puis le
 * ferme si elle le demande.
 *
 * Le selecteur du staff et l'outil MCP `send_ticket_macro` passent tous deux
 * par ici : une macro doit produire le meme effet quel que soit qui la lance.
 */
export async function postMacroInTicket(params: {
  client: Client;
  guild: Guild;
  macro: TicketMacro;
  ticket: Ticket;
  channel: { send: (options: { content: string }) => Promise<{ id: string }> };
  actor: { id: string; username: string };
  staffTag: string;
  /** Staff qui envoie : sa signature et son choix d'expediteur s'appliquent. Absent pour le MCP. */
  staff?: GuildMember;
}): Promise<{ content: string; messageId: string; applied: string[]; closed: boolean }> {
  const { client, guild, macro, ticket, actor } = params;

  const vars = { ticket, staffTag: params.staffTag, guildName: guild.name };
  const content = renderMacroContent(macro.content, vars);
  const messageId = params.staff
    ? await postStaffMessage({ channel: params.channel, ticket, staff: params.staff, content, vars })
    : (await params.channel.send({ content })).id;
  await markMacroUsed(macro.id);

  const applied = await applyMacroActions({ client, guild, macro, ticket, actor });

  // La fermeture vient apres les autres actions : elles ont besoin d'un ticket
  // encore ouvert, et le message de confirmation doit pouvoir la mentionner.
  let closed = false;
  if (macro.closeTicket) {
    try {
      await closeTicket(client, ticket.id, actor.id, actor.username);
      const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
      applied.push(m.y3_ticket_macro_closed({}, { locale }));
      closed = true;
    } catch (err) {
      logger.error('TicketMacro', `Fermeture par macro impossible (${macro.id})`, err);
    }
  }

  return { content, messageId, applied, closed };
}

/** Poste la macro choisie dans le salon du ticket, puis applique ses actions. */
async function sendChosenMacro(
  client: Client,
  interaction: StringSelectMenuInteraction,
  ticketId: string,
  guildId: string,
  guild: Guild,
  member: GuildMember,
  guildConfig: Record<string, unknown>,
): Promise<void> {
  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (!ticket) {
    await interaction.update({ content: m.y3_ticket_not_found_db({}, { locale }), components: [] });
    return;
  }

  if (!canManageTicket(member, guildConfig, ticket)) {
    await interaction.update({ content: m.y3_ticket_macros_staff_only({}, { locale }), components: [] });
    return;
  }

  const macro = await prisma.ticketMacro.findFirst({
    where: { id: interaction.values[0], guildId, enabled: true },
  });
  if (!macro) {
    await interaction.update({ content: m.y3_ticket_macro_gone({}, { locale }), components: [] });
    return;
  }

  const channel = interaction.channel;
  if (!channel || !channel.isTextBased() || !('send' in channel)) {
    await interaction.update({ content: m.y3_ticket_macro_channel({}, { locale }), components: [] });
    return;
  }

  const { applied } = await postMacroInTicket({
    client,
    guild,
    macro,
    ticket,
    channel,
    actor: { id: member.id, username: member.user.username },
    staffTag: `<@${member.id}>`,
    staff: member,
  });

  await interaction.update({
    content: applied.length > 0
      ? m.y3_ticket_macro_sent_actions({ name: macro.name, actions: applied.join(', ') }, { locale })
      : m.y3_ticket_macro_sent({ name: macro.name }, { locale }),
    components: [],
  });
}

// ─── Panneau « Mes anciens tickets » ─────────────────────────────────────────

/** Statuts qui font entrer un ticket dans l'historique consultable du membre. */
const HISTORY_STATUSES = ['CLOSED', 'ARCHIVED'] as const;

/** Nombre d'entrées tenables dans un sélecteur Discord. */
const HISTORY_PAGE_SIZE = 25;

function transcriptUrl(transcriptId: string): string {
  const dashboardUrl = (process.env.DASHBOARD_URL || 'http://localhost:5173').replace(/\/$/, '');
  return `${dashboardUrl}/transcripts/${transcriptId}`;
}

function historyStatusBadge(status: string, locale: BotLocale): string {
  return status === 'ARCHIVED' ? m.y3_ticket_badge_archived({}, { locale }) : m.y3_ticket_badge_closed({}, { locale });
}

type HistoryTicket = Pick<Ticket,
  'id' | 'reason' | 'description' | 'status' | 'createdAt' | 'closedAt' | 'transcriptId'
  | 'restoreCount' | 'lastRestoredAt' | 'ticketTypeId' | 'ticketTypeLabel' | 'channelId'
  | 'deletionLocked' | 'deletionLockedUntil' | 'deletionLockReason' | 'deletionLockedById' | 'deletionLockedByName'
>;

async function fetchTicketHistory(guildId: string, userId: string): Promise<HistoryTicket[]> {
  return prisma.ticket.findMany({
    where: { guildId, userId, status: { in: [...HISTORY_STATUSES] } },
    orderBy: { closedAt: 'desc' },
    take: HISTORY_PAGE_SIZE,
    select: {
      id: true, reason: true, description: true, status: true, createdAt: true, closedAt: true,
      transcriptId: true, restoreCount: true, lastRestoredAt: true, ticketTypeId: true, ticketTypeLabel: true, channelId: true,
      deletionLocked: true, deletionLockedUntil: true, deletionLockReason: true,
      deletionLockedById: true, deletionLockedByName: true,
    },
  });
}

/**
 * Liste éphémère des tickets clos d'un membre.
 *
 * Un embed plus un sélecteur, et non un embed qui détaille chaque ticket : au
 * delà de quelques dossiers l'embed déborderait, alors que le sélecteur tient
 * vingt-cinq entrées et mène à une fiche complète.
 */
function buildTicketHistoryList(tickets: HistoryTicket[], locale: BotLocale): { embeds: EmbedBuilder[]; components: ActionRowBuilder<StringSelectMenuBuilder>[] } {
  const embed = new EmbedBuilder()
    .setTitle(m.panel_tickets_history_title({}, { locale }))
    .setColor(COLORS.primary as ColorResolvable);

  if (tickets.length === 0) {
    embed.setDescription(m.panel_tickets_history_empty({}, { locale }));
    return { embeds: [embed], components: [] };
  }

  embed.setDescription(m.panel_tickets_history_desc({}, { locale }));
  embed.addFields(tickets.slice(0, 10).map((ticket) => ({
    name: `${historyStatusBadge(ticket.status, locale)} · ${(ticket.ticketTypeLabel || 'Ticket').slice(0, 40)}`,
    value: `${(ticket.reason || m.panel_tickets_history_no_reason({}, { locale })).slice(0, 120)}\n<t:${Math.floor((ticket.closedAt ?? ticket.createdAt).getTime() / 1000)}:D>`,
    inline: true,
  })));
  if (tickets.length > 10) {
    embed.setFooter({ text: m.panel_tickets_history_footer({ n: tickets.length }, { locale }) });
  }

  const select = new StringSelectMenuBuilder()
    .setCustomId('ticket:history_select')
    .setPlaceholder(m.panel_tickets_history_select({}, { locale }))
    .addOptions(tickets.map((ticket) => {
      const date = new Date(ticket.closedAt ?? ticket.createdAt).toLocaleDateString(locale);
      return {
        label: `${date} · ${(ticket.reason || m.panel_tickets_history_no_reason({}, { locale })).slice(0, 60)}`.slice(0, 100),
        description: `${historyStatusBadge(ticket.status, locale)} · ${(ticket.ticketTypeLabel || 'Ticket')}`.slice(0, 100),
        value: ticket.id,
      };
    }));

  return { embeds: [embed], components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select)] };
}

/**
 * Fiche d'un ticket clos vue par son auteur : ce qu'il contenait, sa
 * transcription, et les deux gestes qu'on lui laisse - demander la réouverture,
 * demander la suppression - chacun affiché avec la raison qui l'empêche quand
 * c'est le cas, plutôt que simplement absent.
 */
function buildTicketHistoryDetail(
  ticket: HistoryTicket,
  guildConfig: Record<string, unknown> & { ticketSelfReopenEnabled: boolean; ticketSelfDeleteEnabled: boolean },
  blacklist: TicketBlacklistEntry | null,
  locale: BotLocale,
): { embeds: EmbedBuilder[]; components: ActionRowBuilder<ButtonBuilder>[] } {
  // `null` quand le serveur n'active pas le quota : le nombre de reouvertures
  // n'est alors plus plafonne, seuls les delais entre deux subsistent.
  const maxRestores = resolveReopenMax(guildConfig, ticket.ticketTypeId);
  const eligibility = checkRestoreEligibility(ticket, maxRestores, locale);
  const lock = resolveDeletionLock(ticket);
  const nextRestore = nextRestoreAvailableAt(ticket);

  const embed = new EmbedBuilder()
    .setTitle(`${historyStatusBadge(ticket.status, locale)} · ${(ticket.ticketTypeLabel || 'Ticket').slice(0, 200)}`)
    .setColor(ticket.status === 'ARCHIVED' ? (COLORS.warning as ColorResolvable) : (COLORS.primary as ColorResolvable))
    .addFields([
      { name: m.panel_tickets_history_f_reason({}, { locale }), value: (ticket.reason || m.panel_tickets_history_none_m({}, { locale })).slice(0, 1024), inline: false },
      { name: m.panel_tickets_history_f_description({}, { locale }), value: (ticket.description || m.panel_tickets_history_none_f({}, { locale })).slice(0, 1024), inline: false },
      { name: m.panel_tickets_history_f_opened({}, { locale }), value: `<t:${Math.floor(ticket.createdAt.getTime() / 1000)}:D>`, inline: true },
      { name: m.panel_tickets_history_f_closed({}, { locale }), value: ticket.closedAt ? `<t:${Math.floor(ticket.closedAt.getTime() / 1000)}:D>` : '-', inline: true },
      {
        name: m.panel_tickets_history_f_reopenings({}, { locale }),
        value: maxRestores === null
          ? `${ticket.restoreCount ?? 0}`
          : m.panel_tickets_history_reopen_quota({ used: ticket.restoreCount ?? 0, max: maxRestores }, { locale }),
        inline: true,
      },
    ])
    .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });

  const notices: string[] = [];
  if (!ticket.transcriptId) {
    notices.push(m.y3_ticket_hist_no_transcript({}, { locale }));
  }
  if (lock.locked) {
    notices.push(lock.until
      ? m.y3_ticket_hist_locked_until({ ts: Math.floor(lock.until.getTime() / 1000) }, { locale })
      : m.y3_ticket_hist_locked({}, { locale }));
  }
  if (blacklist && !blacklist.allowReopen) {
    notices.push(m.y3_ticket_hist_restricted({}, { locale }));
  }
  if (!eligibility.ok) {
    notices.push(`⏳ ${eligibility.error}`);
  } else if (nextRestore) {
    notices.push(m.y3_ticket_hist_next_reopen({ ts: Math.floor(nextRestore.getTime() / 1000) }, { locale }));
  }
  if (notices.length > 0) embed.setDescription(notices.join('\n'));

  const buttons: ButtonBuilder[] = [];
  if (ticket.transcriptId) {
    buttons.push(new ButtonBuilder().setLabel(m.y3_ticket_transcript({}, { locale })).setStyle(ButtonStyle.Link).setEmoji('📄').setURL(transcriptUrl(ticket.transcriptId)));
  }
  if (guildConfig.ticketSelfReopenEnabled) {
    const blocked = !eligibility.ok || (blacklist !== null && !blacklist.allowReopen);
    buttons.push(new ButtonBuilder()
      .setCustomId(`ticket:hist_reopen:${ticket.id}`)
      .setLabel(m.y3_ticket_btn_reopen({}, { locale }))
      .setStyle(ButtonStyle.Success)
      .setEmoji('🔓')
      .setDisabled(blocked));
  }
  if (guildConfig.ticketSelfDeleteEnabled) {
    buttons.push(new ButtonBuilder()
      .setCustomId(`ticket:hist_delete:${ticket.id}`)
      .setLabel(m.y3_ticket_btn_delete_forever({}, { locale }))
      .setStyle(ButtonStyle.Danger)
      .setEmoji('🗑️')
      .setDisabled(lock.locked));
  }
  buttons.push(new ButtonBuilder().setCustomId('ticket:hist_back').setLabel(m.y3_ticket_btn_back({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('◀️'));

  return { embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] };
}

/** Ouvre (ou rafraîchit) la liste éphémère des anciens tickets du membre. */
async function showTicketHistory(
  interaction: ButtonInteraction,
  guildId: string,
  userId: string,
  locale: BotLocale,
  mode: 'reply' | 'update',
): Promise<void> {
  const tickets = await fetchTicketHistory(guildId, userId);
  const view = buildTicketHistoryList(tickets, locale);
  if (mode === 'update') {
    await interaction.update({ embeds: view.embeds, components: view.components });
  } else {
    await interaction.reply({ embeds: view.embeds, components: view.components, flags: [MessageFlags.Ephemeral] });
  }
}

/**
 * Réouverture et suppression demandées par l'auteur du ticket depuis son
 * historique.
 *
 * Les mêmes garde-fous que côté staff s'appliquent - quota de réouvertures,
 * verrou anti-suppression - plus deux propres au membre : la blacklist peut lui
 * fermer la réouverture, et chaque geste doit être activé par le serveur.
 */
async function handleTicketHistoryAction(
  client: Client,
  interaction: ButtonInteraction,
  action: 'hist_reopen' | 'hist_delete' | 'hist_delconf',
  ticket: Ticket,
  guildConfig: GuildConfig,
): Promise<void> {
  const { user } = interaction;
  const locale = await resolveGuildLocale(ticket.guildId, interaction.guild?.preferredLocale);

  if (action === 'hist_reopen') {
    if (!guildConfig.ticketSelfReopenEnabled) {
      await interaction.reply({ content: m.y3_ticket_self_reopen_off({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    // La blacklist ferme la création de tickets ; elle ne ferme le suivi d'un
    // dossier déjà traité que si le staff l'a explicitement voulu.
    const blacklist = await findActiveTicketBlacklist(ticket.guildId, user.id);
    if (blacklist && !blacklist.allowReopen) {
      await interaction.reply({ content: ticketBlacklistMessage(blacklist, locale), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const eligibility = checkRestoreEligibility(ticket, resolveReopenMax(guildConfig, ticket.ticketTypeId), locale);
    if (!eligibility.ok) {
      await interaction.reply({ content: `⏳ ${eligibility.error}`, flags: [MessageFlags.Ephemeral] });
      return;
    }

    // Une reouverture consomme une place comme une ouverture : elle passe donc
    // par le meme quota, plutot que par une regle « un seul ticket » a part.
    const reopenQuota = await checkMemberTicketQuota({
      guildId: ticket.guildId,
      userId: user.id,
      quotas: resolveTicketQuotas(guildConfig),
    });
    if (!reopenQuota.ok) {
      const ref = reopenQuota.kind === 'OPEN' && reopenQuota.blocking?.channelId
        ? `<#${reopenQuota.blocking.channelId}>`
        : m.y3_ticket_pending_request_ref({}, { locale });
      await interaction.reply({
        content: reopenQuota.kind === 'OPEN'
          ? m.y3_ticket_reopen_busy({ ref }, { locale })
          : m.y3_ticket_reopen_later({ when: relativeTimestamp(reopenQuota.retryAtMs) }, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferUpdate();
    try {
      const result = await restoreTicketFromTranscript(client, ticket.id, { id: user.id, username: user.username }, 'MEMBER');
      await logTicketEvent(client, guildConfig, 'REOPENED', result.ticket, user);
      await interaction.editReply({
        embeds: [successEmbed(
          m.y3_ticket_reopened_title({}, { locale }),
          `${m.y3_ticket_self_reopened_desc({ channelId: result.channelId ?? '' }, { locale })}\n\n`
          + reopenCapLabel(result.ticket.restoreCount, resolveReopenMax(guildConfig, ticket.ticketTypeId), locale),
        )],
        components: [],
      });
    } catch (err) {
      logger.error('Ticket', 'Error on member-side ticket reopen:', err);
      await interaction.editReply({
        embeds: [errorEmbed(m.y3_ticket_reopen_failed({}, { locale }), publicErrorMessage(err, m.y3_ticket_generic_error({}, { locale })))],
        components: [],
      });
    }
    return;
  }

  if (!guildConfig.ticketSelfDeleteEnabled) {
    await interaction.reply({ content: m.y3_ticket_self_delete_off({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  const lock = resolveDeletionLock(ticket);
  if (lock.locked) {
    await interaction.reply({ content: deletionLockMessage(lock, locale), flags: [MessageFlags.Ephemeral] });
    return;
  }

  if (action === 'hist_delete') {
    // Effacement irréversible d'une pièce que le staff peut vouloir consulter :
    // une confirmation explicite s'impose avant de la détruire.
    const embed = new EmbedBuilder()
      .setTitle(m.y3_ticket_delete_confirm_title({}, { locale }))
      .setDescription(
        `**${ticket.reason || m.y3_ticket_no_reason({}, { locale })}**\n\n`
        + m.y3_ticket_delete_confirm_desc({}, { locale }),
      )
      .setColor(COLORS.danger as ColorResolvable);

    await interaction.update({
      embeds: [embed],
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`ticket:hist_delconf:${ticket.id}`).setLabel(m.y3_ticket_btn_confirm_delete({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🗑️'),
        new ButtonBuilder().setCustomId('ticket:hist_back').setLabel(m.y3_ticket_btn_cancel({}, { locale })).setStyle(ButtonStyle.Secondary),
      )],
    });
    return;
  }

  // hist_delconf : confirmation reçue
  await interaction.deferUpdate();
  try {
    if (ticket.channelId) {
      const channel = await client.channels.fetch(ticket.channelId).catch(() => null);
      if (channel instanceof TextChannel) {
        await channel.delete(m.y3_ticket_delete_by_author_reason({ user: user.username }, { locale })).catch(() => null);
      }
    }
    if (ticket.transcriptId) {
      await prisma.transcript.delete({ where: { id: ticket.transcriptId } }).catch(() => null);
    }
    await prisma.ticket.delete({ where: { id: ticket.id } });
    await logTicketEvent(client, guildConfig, 'DELETED', ticket, user);

    await interaction.editReply({
      embeds: [successEmbed(m.y3_ticket_deleted_title({}, { locale }), m.y3_ticket_deleted_desc({}, { locale }))],
      components: [],
    });
  } catch (err) {
    logger.error('Ticket', 'Error on member-side ticket delete:', err);
    await interaction.editReply({
      embeds: [errorEmbed(m.y3_ticket_delete_failed({}, { locale }), m.y3_ticket_delete_failed_desc({}, { locale }))],
      components: [],
    });
  }
}

/**
 * Handles all button interactions starting with "ticket:"
 */
export async function handleTicketButton(client: Client, customId: string, interaction: ButtonInteraction): Promise<void> {
  const { guildId, user, member, guild } = interaction;
  if (!guildId || !guild || !member) return;

  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
  const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guildConfig) {
    await interaction.reply({ content: m.y3_ticket_no_config({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  // 1. Clic sur "Ouvrir un ticket" -> Afficher le modal
  if (customId === 'ticket:open_modal' || customId.startsWith('ticket:open_modal:')) {
    const typeId = customId.startsWith('ticket:open_modal:') ? customId.split(':')[2] : null;
    const ticketType = resolveTicketPanelType(guildConfig, typeId, locale);

    const isBlacklisted = await rejectIfBlacklisted(guildId, user.id, locale, (content) =>
      interaction.reply({ content, flags: [MessageFlags.Ephemeral] }));
    if (isBlacklisted) return;

    // Memes quotas que par le selecteur de type : les deux chemins menent au
    // meme modal, ils doivent refuser dans les memes cas.
    const quotaRefusal = await refuseIfQuotaExceeded(client, interaction, guildConfig, ticketType, guildId, user.id);
    if (quotaRefusal) return;

    await showTicketOpeningModal(client, interaction, ticketType, guildConfig);
    return;
  }

  // 1 ter bis. Base de connaissances : le membre a lu les articles proposes.
  if (customId.startsWith('ticket:kbres:') || customId.startsWith('ticket:kbopen:')) {
    const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
    const pending = await takePendingOpening(guildId, user.id, customId.split(':')[2] ?? '');
    if (!pending) {
      await interaction.update({ content: m.tkb_expired({}, { locale }), embeds: [], components: [] });
      return;
    }
    if (customId.startsWith('ticket:kbres:')) {
      await prisma.ticketKbArticle.updateMany({ where: { id: { in: pending.articleIds } }, data: { resolvedCount: { increment: 1 } } });
      await interaction.update({ content: m.tkb_solved_thanks({}, { locale }), embeds: [], components: [] });
      return;
    }
    // Le salon, le quota et la liste noire se revérifient à la création : l'attente a pu changer la donne.
    await interaction.update({ content: m.tkb_opening({}, { locale }), embeds: [], components: [] });
    await executeTicketCreation(client, interaction, resolveTicketPanelType(guildConfig, pending.typeId), pending.reason, pending.description);
    return;
  }

  // 1 ter. Macros : selecteur ephemere des reponses pre-ecrites du serveur.
  if (customId.startsWith('ticket:macros:')) {
    await showMacroPicker(interaction, customId.split(':')[2] ?? '', member as GuildMember, guildConfig);
    return;
  }

  // 1 bis. Historique personnel : panneau éphémère, sans identifiant de ticket
  // dans le customId puisqu'il s'agit d'ouvrir la liste, pas d'agir sur un
  // dossier précis.
  if (customId === 'ticket:history' || customId === 'ticket:hist_back') {
    if (!guildConfig.ticketHistoryPanelEnabled) {
      await interaction.reply({ content: m.y3_ticket_history_off({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    await showTicketHistory(interaction, guildId, user.id, locale, customId === 'ticket:hist_back' ? 'update' : 'reply');
    return;
  }

  // Autres boutons requièrent de décoder l'ID
  const parts = customId.split(':');
  const action = parts[1];
  const ticketId = parts[2];

  if (!action || !ticketId) return;

  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  // Un ticket d'un autre serveur n'est pas pilotable d'ici : les droits qui suivent
  // sont ceux de ce serveur-ci, pas ceux du serveur propriétaire du ticket.
  if (!ticket || ticket.guildId !== guildId) {
    await interaction.reply({ content: m.y3_ticket_not_found_db({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  // Helper to fetch staff level
  async function getStaffLevel(guildId: string, userId: string): Promise<number> {
    const staff = await prisma.staffMember.findUnique({
      where: { guildId_userId: { guildId, userId }, ...(await staffOnly(guildId)) }
    });
    if (!staff) return 0;
    const role = await prisma.staffRole.findFirst({
      where: { guildId, name: staff.grade, enabled: true }
    });
    return role ? role.level : 0;
  }

  // 1 quater. Demande de fermeture : réponse de l'auteur (ou du staff).
  if (action === 'closereq_accept' || action === 'closereq_keep') {
    const { handleCloseRequestButton } = await import('./ticketCloseRequestService.js');
    await handleCloseRequestButton(client, interaction, action, ticket, canManageTicket(member as GuildMember, guildConfig, ticket));
    return;
  }

  if (action === 'aisolved' || action === 'aihuman') {
    const { handleAutoReplyButton } = await import('./ticketAutoReplyService.js');
    await handleAutoReplyButton(client, interaction, action, ticket, guildConfig, canManageTicket(member as GuildMember, guildConfig, ticket));
    return;
  }

  // 2. Action: Claim
  if (action === 'claim') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_claim_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const allowOverclaim = guildConfig.ticketAllowOverclaim ?? true;
    const overclaimPermission = guildConfig.ticketOverclaimPermission || 'ANY';

    if (ticket.status === 'CLAIMED') {
      if (!allowOverclaim || overclaimPermission === 'NONE') {
        await interaction.reply({ content: m.y3_ticket_claim_locked({ id: ticket.claimedById ?? '' }, { locale }), flags: [MessageFlags.Ephemeral] });
        return;
      }

      if (ticket.claimedById === user.id) {
        await interaction.reply({ content: m.y3_ticket_claim_already_yours({}, { locale }), flags: [MessageFlags.Ephemeral] });
        return;
      }

      if (overclaimPermission === 'SUPERIOR_OR_EQUAL') {
        const claimantIsAdmin = (member as GuildMember).permissions.has(PermissionFlagsBits.Administrator);
        if (!claimantIsAdmin) {
          const claimantLevel = await getStaffLevel(guildId, user.id);
          const currentLevel = ticket.claimedById ? await getStaffLevel(guildId, ticket.claimedById) : 0;

          if (claimantLevel < currentLevel) {
            await interaction.reply({
              content: m.y3_ticket_overclaim_rank({}, { locale }),
              flags: [MessageFlags.Ephemeral]
            });
            return;
          }
        }
      }
    }

    // Plafond de charge : le staff deja au maximum de tickets en cours est
    // prevenu (WARN) ou refuse (BLOCK). Les roles de contournement ramenent le
    // mode a OFF, sans quoi un serveur ou tout le monde est plein se bloquerait.
    const staffLoad = await checkStaffTicketLoad({
      guildId,
      staffUserId: user.id,
      staffRoleIds: [...((member as GuildMember).roles?.cache?.keys() ?? [])],
      quotas: resolveTicketQuotas(guildConfig),
    });

    if (staffLoad.exceeded && staffLoad.mode === 'BLOCK') {
      await interaction.reply({
        content: m.y3_ticket_staff_load_block({ current: staffLoad.current, max: staffLoad.max ?? 0 }, { locale }),
        flags: [MessageFlags.Ephemeral],
      });
      return;
    }

    await interaction.deferUpdate();

    // Mettre à jour en base de données
    const _updated = await prisma.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'CLAIMED',
        claimedById: user.id,
        claimedByName: user.username
      }
    });

    if (staffLoad.exceeded && staffLoad.mode === 'WARN') {
      // Apres le `deferUpdate`, seul un followUp reste possible : la prise en
      // charge a bien eu lieu, l'avertissement ne fait que la commenter.
      await interaction.followUp({
        content: m.y3_ticket_staff_load_warn({ count: staffLoad.current + 1, max: staffLoad.max ?? 0 }, { locale }),
        flags: [MessageFlags.Ephemeral],
      }).catch(() => null);
    }

    // Le verrou d'attente tombe a la prise en charge : c'est tout son objet.
    if (ticket.lockUntilClaim) {
      await applyTicketLockState(client, ticket, guildConfig, false);
      await prisma.ticket.update({ where: { id: ticketId }, data: { lockUntilClaim: false } });
    }

    // Mettre à jour le container V2 du message de bienvenue (Components V2 uniquement, pas d'embeds)
    const ticketChannel = interaction.channel as TextChannel;
    if (ticketChannel) {
      try {
        const bodyText = m.y3_ticket_body_claimed({ id: user.id, author: ticket.userId, reason: ticket.reason, description: ticket.description }, { locale });
        const updatedContainer = buildTicketStatusContainer(ticket, bodyText, COLORS_RAW.warning, locale);

        const componentsList: ButtonBuilder[] = [];

        if (allowOverclaim && overclaimPermission !== 'NONE') {
          componentsList.push(
            new ButtonBuilder().setCustomId(`ticket:claim:${ticketId}`).setLabel(m.y3_ticket_btn_overclaim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️')
          );
        }

        componentsList.push(
          new ButtonBuilder().setCustomId(`ticket:info:${ticketId}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
          new ButtonBuilder().setCustomId(`ticket:macros:${ticketId}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
          new ButtonBuilder().setCustomId(`ticket:close:${ticketId}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒')
        );

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(componentsList);

        await interaction.message.edit({
          components: [updatedContainer, row],
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { users: [user.id, ticket.userId] },
        });
      } catch (err) {
        logger.error('Ticket', 'Error updating welcome message container:', err);
      }

      await announceTicketClaim(ticketChannel, successEmbed(m.y3_ticket_claimed_title({}, { locale }), m.y3_ticket_claimed_desc({ id: user.id }, { locale })), { mentionUserIds: [user.id] });
    }

    // Panneau personnel du staff qui vient de prendre le ticket.
    await interaction.followUp({ ...(await buildStaffPanel(ticket, member as GuildMember)), flags: [MessageFlags.Ephemeral] })
      .catch((err) => logger.error('Ticket', 'Panneau staff non envoyé après prise en charge:', err));

    // Logger
    await logTicketEvent(client, guildConfig, 'CLAIMED', ticket, user);
    return;
  }

  // 2 ter. Panneau staff : réponse libre signée, signature et expéditeur.
  if (action === 'reply' || action === 'signature' || action === 'sendas') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_panel_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    if (action === 'sendas') {
      const { sendAsMe } = await getStaffSignature(guildId, user.id);
      await prisma.ticketStaffSignature.upsert({
        where: { guildId_userId: { guildId, userId: user.id } },
        create: { guildId, userId: user.id, sendAsMe: !sendAsMe },
        update: { sendAsMe: !sendAsMe },
      });
      await interaction.update(await buildStaffPanel(ticket, member as GuildMember));
      return;
    }

    if (action === 'reply') {
      await interaction.showModal(new ModalBuilder()
        .setCustomId(`modal:ticket:reply:${ticketId}`)
        .setTitle(m.y3_ticket_reply_modal_title({}, { locale }))
        .addLabelComponents(new LabelBuilder().setLabel(m.y3_ticket_reply_modal_label({}, { locale })).setTextInputComponent(new TextInputBuilder()
          .setCustomId('content')
          .setStyle(TextInputStyle.Paragraph)
          .setMaxLength(2000)
          .setRequired(true))));
      return;
    }

    const current = (await getStaffSignature(guildId, user.id)).content;
    const input = new TextInputBuilder()
      .setCustomId('signature')
      .setStyle(TextInputStyle.Paragraph)
      .setMaxLength(SIGNATURE_MAX_LENGTH)
      .setRequired(false)
      .setPlaceholder(m.y3_ticket_signature_ph({ staff: '{staff}', server: '{server}' }, { locale }));
    if (current) input.setValue(current);

    await interaction.showModal(new ModalBuilder()
      .setCustomId('modal:ticket:signature')
      .setTitle(m.y3_ticket_signature_modal_title({}, { locale }))
      .addLabelComponents(new LabelBuilder().setLabel(m.y3_ticket_signature_modal_label({}, { locale })).setTextInputComponent(input)));
    return;
  }

  // 2 bis. Validation préalable : accepter la demande et créer le ticket
  if (action === 'approve') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_approve_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    if (ticket.status !== 'PENDING') {
      await interaction.reply({ content: m.y3_ticket_already_handled({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const result = await approvePendingTicket(client, guild, guildConfig, ticket, { id: user.id, username: user.username });
      await interaction.editReply({ content: result.complete ? m.y3_ticket_approved_reply({ message: result.userMessage }, { locale }) : result.userMessage });
    } catch (err) {
      await interaction.editReply({ content: approvalErrorMessage(err, locale) });
    }
    return;
  }

  // 2 ter. Validation préalable : refuser la demande (motif saisi dans un modal)
  if (action === 'reject') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_reject_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    if (ticket.status !== 'PENDING') {
      await interaction.reply({ content: m.y3_ticket_already_handled({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const modal = new ModalBuilder()
      .setCustomId(`modal:ticket:reject:${ticket.id}`)
      .setTitle(m.y3_ticket_reject_modal_title({}, { locale }))
      .addLabelComponents(
        new LabelBuilder().setLabel(m.y3_ticket_reject_modal_label({}, { locale })).setTextInputComponent(new TextInputBuilder()
          .setCustomId('reason')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder(m.y3_ticket_reject_modal_ph({}, { locale }))
          .setRequired(false)
          .setMaxLength(500)),
      );

    await interaction.showModal(modal);
    return;
  }

  // 3. Action: Info / Casier de la personne
  if (action === 'info') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_no_permission({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      const panel = await buildMemberCasePanel(guild, ticket.userId, 'resume', 0, locale);
      await interaction.editReply({
        components: panel.components,
        files: panel.files,
        flags: [MessageFlags.IsComponentsV2],
      });
    } catch (err) {
      logger.error('Ticket', 'Error building member profile card for ticket:', err);
      await interaction.editReply({ content: m.y3_ticket_profile_failed({}, { locale }) });
    }
    return;
  }

  // 4. Action: Fermer
  if (action === 'close') {
    // Le créateur ou le staff peut fermer
    const isOpener = ticket.userId === user.id;
    const isStaff = canManageTicket(member as GuildMember, guildConfig, ticket);

    if (!isOpener && !isStaff) {
      await interaction.reply({ content: m.y3_ticket_close_no_permission({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    if (ticket.status === 'CLOSED') {
      await interaction.reply({ content: m.y3_ticket_already_closed({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferUpdate();
    await closeTicket(client, ticketId, user.id, user.username);
    return;
  }

  // 5. Action: Réouvrir
  if (action === 'reopen') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_reopen_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferUpdate();

    // Un ticket archivé sort d'abord des archives : sans cela le salon restait
    // rangé et muet pendant que le ticket, lui, repassait ouvert.
    if (ticket.status === 'ARCHIVED') {
      await unarchiveTicket(client, ticketId, { id: user.id, username: user.username }).catch((err) => {
        logger.error('Ticket', 'Error unarchiving before reopen:', err);
      });
      await logTicketEvent(client, guildConfig, 'UNARCHIVED', ticket, user);
    }

    // Mettre à jour en BDD
    await prisma.ticket.update({
      where: { id: ticketId },
      data: {
        status: 'OPEN',
        closedById: null,
        closedByName: null,
        closedAt: null,
        closedSpans: withClosedSpan(ticket),
        archivedById: null,
        archivedByName: null,
        archivedAt: null,
        archivedFromCategoryId: null
      }
    });

    // Meme raison qu'au renommage : le log qui suit part apres un appel que
    // Discord peut faire attendre plusieurs minutes.
    const reouvertA = new Date();

    const ticketChannel = interaction.channel as TextChannel;
    if (ticketChannel) {
      // Le renommage est plafonne par Discord (2 / 10 min) et peut attendre des
      // minutes : en arriere-plan, pour ne pas figer l'embed et les boutons.
      void renameChannelToOpen(client, ticketChannel.id).catch(() => null);

      // Restaurer les permissions de l'opener
      try {
        await ticketChannel.permissionOverwrites.edit(ticket.userId, {
          ViewChannel: true,
          // Un ticket clos sans avoir jamais été pris en charge repart
          // verrouillé : la réouverture ne doit pas contourner l'attente.
          SendMessages: !ticket.lockUntilClaim,
          ReadMessageHistory: true
        });
      } catch (err) {
        logger.error('Ticket', 'Error restoring opener permissions:', err);
      }

      if (ticket.lockUntilClaim) {
        await applyTicketLockState(client, ticket, guildConfig, true);
      }

      // Restaurer le container V2 du message de bienvenue (ré-active les boutons désactivés à la fermeture)
      try {
        const welcomeMessage = await findTicketWelcomeMessage(ticketChannel, ticketId);
        if (welcomeMessage) {
          const bodyText = m.y3_ticket_body_reopened({ id: user.id, author: ticket.userId, reason: ticket.reason, description: ticket.description }, { locale });
          const updatedContainer = buildTicketStatusContainer(ticket, bodyText, COLORS_RAW.primary, locale);

          const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(`ticket:claim:${ticketId}`).setLabel(m.y3_ticket_btn_claim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️'),
            new ButtonBuilder().setCustomId(`ticket:info:${ticketId}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
            new ButtonBuilder().setCustomId(`ticket:macros:${ticketId}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
            new ButtonBuilder().setCustomId(`ticket:close:${ticketId}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒')
          );

          await welcomeMessage.edit({
            components: [updatedContainer, row],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { users: [user.id, ticket.userId] },
          }).catch(() => null);
        }
      } catch (err) {
        logger.error('Ticket', 'Error restoring welcome message container on reopen:', err);
      }

      // Supprimer le message d'interaction précédent ou juste en envoyer un nouveau
      await ticketChannel.send({
        embeds: [successEmbed(m.y3_ticket_reopened_title({}, { locale }), m.y3_ticket_staff_reopened_desc({ id: user.id }, { locale }))],
        allowedMentions: { users: [user.id, ticket.userId] },
      });
    }

    // Logger
    await logTicketEvent(client, guildConfig, 'REOPENED', ticket, user, undefined, reouvertA);
    return;
  }

  // 5 bis. Action: Archiver / Désarchiver - le salon survit, rien n'est perdu
  if (action === 'archive' || action === 'unarchive') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: action === 'archive'
        ? m.y3_ticket_archive_staff_only({}, { locale })
        : m.y3_ticket_unarchive_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    try {
      if (action === 'archive') {
        const result = await archiveTicket(client, ticketId, { id: user.id, username: user.username });
        await logTicketEvent(
          client, guildConfig, 'ARCHIVED', result.ticket, user,
          result.transcriptId ? transcriptUrl(result.transcriptId) : undefined,
        );
        await interaction.editReply({
          content: guildConfig.ticketArchiveCategoryId
            ? m.y3_ticket_archived_in_category({}, { locale })
            : m.y3_ticket_archived_no_category({}, { locale }),
        });
      } else {
        const updated = await unarchiveTicket(client, ticketId, { id: user.id, username: user.username });
        await logTicketEvent(client, guildConfig, 'UNARCHIVED', updated, user);
        await interaction.editReply({ content: m.y3_ticket_unarchived_reply({}, { locale }) });
      }
    } catch (err) {
      logger.error('Ticket', `Error on ticket ${action}:`, err);
      await interaction.editReply({ content: `❌ ${publicErrorMessage(err, m.y3_ticket_operation_failed({}, { locale }))}` });
    }
    return;
  }

  // 5 ter. Action: Verrou anti-suppression
  if (action === 'lock') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_lock_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    // La durée et le motif passent par un modal : un simple bouton poserait un
    // verrou muet, impossible à justifier pour qui le trouve des semaines après.
    const modal = new ModalBuilder()
      .setCustomId(`modal:ticket:lock:${ticketId}`)
      .setTitle(m.y3_ticket_lock_modal_title({}, { locale }))
      .addLabelComponents(
        new LabelBuilder().setLabel(m.y3_ticket_lock_modal_duration({}, { locale })).setTextInputComponent(new TextInputBuilder()
          .setCustomId('duration')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder(m.y3_ticket_lock_modal_duration_ph({ values: DELETION_LOCK_DURATIONS.map((d) => d.value).join(', ') }, { locale }))
          .setValue('30d')
          .setRequired(true)
          .setMaxLength(16)),
        new LabelBuilder().setLabel(m.y3_ticket_lock_modal_reason({}, { locale })).setTextInputComponent(new TextInputBuilder()
          .setCustomId('reason')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder(m.y3_ticket_lock_modal_reason_ph({}, { locale }))
          .setRequired(false)
          .setMaxLength(400)),
      );

    await interaction.showModal(modal);
    return;
  }

  if (action === 'unlock') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_unlock_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    const updated = await unlockTicketDeletion(ticketId);
    await refreshClosedTicketButtons(client, updated);
    await logTicketEvent(client, guildConfig, 'UNLOCKED', updated, user);
    await interaction.editReply({ content: m.y3_ticket_unlocked_reply({}, { locale }) });
    return;
  }

  // 5 quater. Historique du membre : réouverture et suppression de son propre ticket
  if (action === 'hist_reopen' || action === 'hist_delete' || action === 'hist_delconf') {
    if (ticket.userId !== user.id) {
      await interaction.reply({ content: m.y3_ticket_not_yours({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }
    await handleTicketHistoryAction(client, interaction, action, ticket, guildConfig);
    return;
  }

  // 6. Action: Supprimer (avec transcription obligatoire !)
  if (action === 'delete') {
    if (!canManageTicket(member as GuildMember, guildConfig, ticket)) {
      await interaction.reply({ content: m.y3_ticket_delete_staff_only({}, { locale }), flags: [MessageFlags.Ephemeral] });
      return;
    }

    // Le verrou prime sur la permission : c'est tout son objet. Il est relu ici
    // et pas seulement reflété dans le bouton, un message ancien pouvant porter
    // des composants antérieurs à la pose du verrou.
    const lock = resolveDeletionLock(ticket);
    if (lock.locked) {
      await interaction.reply({ content: deletionLockMessage(lock, locale), flags: [MessageFlags.Ephemeral] });
      return;
    }

    const ticketChannel = interaction.channel as TextChannel;
    if (!ticketChannel) return;

    await interaction.reply({ content: m.y3_ticket_transcribing({}, { locale }) });

    try {
      // 1. Générer la transcription
      const transcriptData = await generateTranscript(ticketChannel, ticketTranscriptFilter(ticket, guildConfig), 'ticket');

      // 2. Enregistrer la transcription et fermer le ticket en BDD
      await prisma.ticket.update({
        where: { id: ticketId },
        data: {
          channelId: null, // Plus de salon actif
          status: 'CLOSED',
          transcriptId: transcriptData.id
        }
      });

      // 3. Logger l'événement avec le lien de transcription
      const dashboardUrl = process.env.DASHBOARD_URL || 'http://localhost:5173';
      const publicLink = `${dashboardUrl}/transcripts/${transcriptData.id}`;
      
      await logTicketEvent(client, guildConfig, 'DELETED', ticket, user, publicLink);

      // 4. Envoyer en MP selon les réglages (créateur, staff claim / close / delete), sans doublons
      const usersToDm = transcriptDmRecipients(ticket, guildConfig, user.id);

      if (usersToDm.size > 0) await notifyMany(usersToDm, {
        guildId: guild.id,
        kind: 'tickets.update',
        title: m.y3_ticket_transcript_dm_title({}, { locale }),
        message: m.y3_ticket_transcript_dm_body({ reason: ticket.reason, guild: guild.name, url: publicLink }, { locale }),
        link: publicLink,
      });

      // 5. Supprimer le salon Discord après 3 secondes
      setTimeout(async () => {
        try {
          await ticketChannel.delete(m.y3_ticket_delete_reason({ user: user.username, id: transcriptData.id }, { locale }));
        } catch (delErr) {
          logger.error('Ticket', 'Error deleting ticket channel:', delErr);
        }
      }, 3000);

    } catch (err) {
      logger.error('Ticket', 'Error deleting ticket and generating transcript:', err);
      await interaction.followUp({ content: m.y3_ticket_transcribe_failed({}, { locale }), flags: [MessageFlags.Ephemeral] });
    }
    return;
  }
}

export type TicketWorkspaceParams = {
  guild: Guild;
  user: { id: string; username: string };
  ticketType: TicketPanelTypeConfig;
  guildConfig: GuildConfig;
  reason: string;
  description: string;
  locale: BotLocale;
  /**
   * Demande deja enregistree (validation prealable) : la ligne existe en base
   * au statut PENDING et doit etre completee, pas dupliquee.
   */
  existingTicketId?: string | null;
  /**
   * `false` quand l'appelant a besoin du salon tout de suite (entretien de
   * recrutement) : une limite Discord leve alors une erreur au lieu de mettre
   * le ticket en file d'attente.
   */
  queueWhenFull?: boolean;
};

type TicketWorkspaceResult = {
  ticketId: string;
  /** Message de confirmation destine a l'auteur du ticket. */
  userMessage: string;
  /** Le ticket attend une place : aucun salon ni fil n'existe encore. */
  queued?: boolean;
  /** Limite qui bloque le ticket, renseignee quand `queued` l'est. */
  queueScope?: string;
};

/**
 * Annonce l'ouverture sur le bus, une fois l'espace du ticket en place : un
 * abonne qui veut y ecrire doit trouver le salon deja cree.
 *
 * `channelId` reste nul quand la conversation ne vit pas dans un salon du
 * serveur du ticket - mode MP, ou salon heberge sur le serveur staff lie.
 * Annoncer un identifiant introuvable cote guilde ferait echouer les abonnes
 * qui le resolvent.
 */
/** Attribution automatique à l'ouverture, si le serveur l'a activée. Une panne ne doit jamais empêcher le ticket d'exister. */
async function autoAssign(client: Client, ticket: Ticket): Promise<void> {
  const { autoAssignTicket } = await import('./ticketAutoAssignService.js');
  await autoAssignTicket(client, ticket).catch((err: unknown) => logger.error('Ticket', `Attribution automatique impossible (${ticket.id})`, err));
}

function publishTicketCreated(ticket: Ticket, channelId: string | null): void {
  kotboEventBus.publish('ticket:created', {
    guildId: ticket.guildId,
    ticketId: ticket.id,
    userId: ticket.userId,
    userTag: ticket.username,
    channelId,
    ticketTypeId: ticket.ticketTypeId,
    ticketTypeLabel: ticket.ticketTypeLabel,
    subject: ticket.reason,
    anonymous: ticket.isAnonymous,
    timestamp: Date.now(),
  });
  broadcastDashboardStateChange(ticket.guildId, 'tickets_updated');
}

const LIFECYCLE_EVENTS = {
  CLAIMED: 'ticket:claimed',
  REOPENED: 'ticket:reopened',
  DELETED: 'ticket:deleted',
  ARCHIVED: 'ticket:archived',
  UNCLAIMED: 'ticket:unclaimed',
  UPDATED: 'ticket:updated',
  TRANSFERRED: 'ticket:updated',
  RENAMED: 'ticket:updated',
} as const;

/** Relaie aux abonnés (webhooks sortants, workflows) les changements d'état que `logTicketEvent` journalise. */
export function publishTicketLifecycle(action: string, ticket: Record<string, unknown>, actorId: string): void {
  const event = LIFECYCLE_EVENTS[action as keyof typeof LIFECYCLE_EVENTS];
  if (!event || typeof ticket.guildId !== 'string') return;
  const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
  kotboEventBus.publish(event, {
    guildId: ticket.guildId,
    ticketId: String(ticket.id),
    userId: str(ticket.userId) ?? '',
    userTag: str(ticket.username) ?? '',
    actorId,
    claimedById: str(ticket.claimedById),
    channelId: ticketGuildChannelId(ticket as unknown as Ticket),
    ticketTypeId: str(ticket.ticketTypeId),
    ticketTypeLabel: str(ticket.ticketTypeLabel),
    subject: str(ticket.reason) ?? '',
    anonymous: ticket.isAnonymous === true,
    priority: str(ticket.priority) ?? undefined,
    tags: Array.isArray(ticket.tags) ? (ticket.tags as string[]) : undefined,
    timestamp: Date.now(),
  });
}

/** `ticket.updated` pour un appelant qui n'a que l'identifiant : relit le ticket après l'écriture. */
export async function publishTicketUpdated(ticketId: string, actorId: string): Promise<void> {
  const ticket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (ticket) publishTicketLifecycle('UPDATED', { ...ticket }, actorId);
}

export function publishTicketMessage(ticket: Ticket, messageId: string, authorId: string): void {
  kotboEventBus.publish('ticket:message', {
    guildId: ticket.guildId,
    ticketId: ticket.id,
    messageId,
    authorId,
    userId: ticket.userId,
    anonymous: ticket.isAnonymous,
    channelId: ticketGuildChannelId(ticket),
    timestamp: Date.now(),
  });
}

/**
 * Cree le salon, le fil ou la conversation MP d'un ticket puis y depose le
 * message d'accueil.
 *
 * Separee de `executeTicketCreation` parce qu'elle sert aussi a la validation
 * prealable : une demande acceptee des heures plus tard n'a plus d'interaction
 * a repondre, seulement un ticket a materialiser. Elle leve donc une erreur
 * porteuse d'un message lisible au lieu de repondre elle-meme.
 *
 * Quand une limite Discord bloque la creation (salons, categorie, fils
 * actifs), le ticket part en file d'attente : le resultat porte `queued` et un
 * message qui l'explique au membre.
 */
export async function createTicketWorkspace(
  client: Client,
  params: TicketWorkspaceParams,
): Promise<TicketWorkspaceResult> {
  try {
    return await buildTicketWorkspace(client, params);
  } catch (err) {
    if (!(err instanceof TicketCapacityError)) throw err;
    if (params.queueWhenFull === false) {
      // Le mode fil enregistre la ligne avant de creer le fil : sans place,
      // elle resterait OPEN sans espace ou ecrire.
      if (err.ticketId && err.ticketId !== params.existingTicketId) {
        await prisma.ticket.delete({ where: { id: err.ticketId } }).catch(() => null);
      }
      throw err;
    }
    return queueTicketWorkspace(client, params, err);
  }
}

/**
 * Met le ticket en file d'attente. La ligne existante est reprise (mode fil,
 * demande validee, nouvelle tentative depuis la file) ; sinon une ligne neuve
 * est ouverte. Un ticket deja en file garde sa date d'entree, donc sa place.
 */
async function queueTicketWorkspace(
  client: Client,
  params: TicketWorkspaceParams,
  err: TicketCapacityError,
): Promise<TicketWorkspaceResult> {
  const { guild, user, ticketType, guildConfig, reason, description, locale } = params;
  const rowId = err.ticketId ?? params.existingTicketId ?? null;
  const existing = rowId
    ? await prisma.ticket.findUnique({ where: { id: rowId }, select: { id: true, queuedAt: true } })
    : null;

  const queueData = {
    status: 'QUEUED' as const,
    queueScope: err.scope,
    queuedAt: existing?.queuedAt ?? new Date(),
    channelId: null,
    threadId: null,
  };

  const ticketMode = ticketType.mode || guildConfig.ticketMode || 'CHANNEL';
  const ticket = existing
    ? await prisma.ticket.update({ where: { id: existing.id }, data: queueData })
    : await prisma.ticket.create({
      data: {
        guildId: guild.id,
        mode: ticketMode,
        ticketTypeId: ticketType.id || null,
        ticketTypeLabel: ticketType.label,
        staffRoleId: resolveTicketRoles(guildConfig, { ticketTypeId: ticketType.id }).staff[0] ?? null,
        categoryId: null,
        userId: user.id,
        username: user.username,
        reason,
        description,
        lockUntilClaim: ticketMode !== 'DM' && resolveLockUntilClaim(ticketType, guildConfig),
        ...queueData,
      },
    });

  const position = await prisma.ticket.count({
    where: { guildId: guild.id, status: 'QUEUED', queuedAt: { lte: queueData.queuedAt } },
  });

  // Une nouvelle tentative qui echoue encore n'est pas une nouvelle entree :
  // ni journal, ni alerte.
  if (!existing?.queuedAt) {
    logger.warn('Ticket', `Limite Discord atteinte sur ${guild.id} (${err.scope}) : ticket ${ticket.id} en file d'attente, position ${position}.`);
    if (position === 1) await alertStaffQueueStarted(client, guildConfig, err, locale).catch(() => null);
  }
  broadcastDashboardStateChange(guild.id, 'tickets_updated');

  return {
    ticketId: ticket.id,
    queued: true,
    queueScope: err.scope,
    userMessage: m.y3_ticket_queued_message({ limit: capacityLimitLabel(err.limit, locale), position }, { locale }),
  };
}

/**
 * Previent le staff qu'une file d'attente vient de se former. Une seule
 * alerte, au premier ticket : c'est au staff de liberer de la place, et un
 * message par ticket noierait le salon de logs.
 */
async function alertStaffQueueStarted(client: Client, guildConfig: GuildConfig, err: TicketCapacityError, locale: BotLocale): Promise<void> {
  const logChannelId = guildConfig.ticketLogChannelId;
  if (!logChannelId) return;
  const channel = await client.channels.fetch(logChannelId).catch(() => null);
  if (!(channel instanceof TextChannel)) return;

  await channel.send({
    embeds: [
      new EmbedBuilder()
        .setTitle(m.y3_ticket_queue_alert_title({}, { locale }))
        .setDescription(
          `${m.y3_ticket_queue_alert_desc({ limit: capacityLimitLabel(err.limit, locale) }, { locale })}\n\n` +
          (err.limit === 'ACTIVE_THREADS'
            ? m.y3_ticket_queue_alert_threads({}, { locale })
            : m.y3_ticket_queue_alert_channels({}, { locale })),
        )
        .setColor(COLORS.warning as ColorResolvable)
        .setTimestamp(),
    ],
    allowedMentions: { parse: [] },
  });
}

async function buildTicketWorkspace(
  client: Client,
  params: TicketWorkspaceParams,
): Promise<TicketWorkspaceResult> {
  const { guild, user, ticketType, guildConfig, reason, description, locale, existingTicketId } = params;
  const guildId = guild.id;

  const ticketMode = ticketType.mode || guildConfig.ticketMode || 'CHANNEL';
  const isAnonymous = ticketType.anonymous === true && ticketMode === 'DM';
  const useStaffServerRelay = ticketType.staffServerRelay === true;
  // Un ticket MP n'a pas de salon a verrouiller : le reglage ne s'y applique pas.
  const lockUntilClaim = ticketMode !== 'DM' && resolveLockUntilClaim(ticketType, guildConfig);

  /** Complete la demande deja validee, ou ouvre une ligne neuve. */
  const persistTicket = async (data: Record<string, unknown>) => {
    if (existingTicketId) {
      return prisma.ticket.update({
        where: { id: existingTicketId },
        data: { ...data, rejectionReason: null, queueScope: null },
      });
    }
    return prisma.ticket.create({ data: data as never });
  };

  const roles = resolveTicketRoles(guildConfig, { ticketTypeId: ticketType.id });
  const ticketStaffRoleId = roles.staff[0] ?? null;
  const staffMention = roleMentions(roles.ping);

  if (ticketMode === 'DM') {
    // ─── Mode DM : ticket via messages privés ───────────────────────
    let relayChannel: TextChannel | null = null;
    let staffServerGuildId: string | null = null;

    if (useStaffServerRelay) {
      const staffLink = await prisma.staffServerLink.findFirst({
        where: { mainGuildId: guildId, enabled: true },
      });
      if (staffLink) {
        staffServerGuildId = staffLink.staffGuildId;
        const staffGuild = client.guilds.cache.get(staffLink.staffGuildId);
        const logChannelId = staffLink.staffLogChannelId;
        if (logChannelId && staffGuild) {
          const ch = staffGuild.channels.cache.get(logChannelId);
          if (ch instanceof TextChannel) relayChannel = ch;
        }
        if (!relayChannel && staffGuild) {
          const fallback = staffGuild.channels.cache.find(
            (c) => c instanceof TextChannel && c.name.includes('ticket'),
          );
          if (fallback instanceof TextChannel) relayChannel = fallback;
        }
      }
    }

    if (!relayChannel) {
      const relayChannelId = guildConfig.ticketDmRelayChannelId || guildConfig.ticketLogChannelId;
      const fetched = relayChannelId ? await client.channels.fetch(relayChannelId).catch(() => null) : null;
      if (fetched instanceof TextChannel) relayChannel = fetched;
    }

    if (!relayChannel) {
      throw new Error(m.y3_ticket_no_relay_channel({}, { locale }));
    }

    const displayName = isAnonymous ? m.y3_ticket_anonymous_member({}, { locale }) : user.username;

    const ticket = await persistTicket({
      guildId,
      mode: 'DM',
      ticketTypeId: ticketType.id || null,
      ticketTypeLabel: ticketType.label,
      staffRoleId: ticketStaffRoleId,
      categoryId: null,
      userId: user.id,
      username: user.username,
      reason,
      description,
      status: 'OPEN',
      isAnonymous,
      staffServerGuildId,
    });

    const threadName = isAnonymous
      ? m.y3_ticket_anonymous_thread({ reason }, { locale }).slice(0, 100)
      : `🎫 ${user.username} - ${reason}`.slice(0, 100);

    const thread = await guardTicketCapacity(() => relayChannel.threads.create({
      name: threadName,
      autoArchiveDuration: 10080,
      reason: m.y3_ticket_dm_thread_reason({ user: displayName }, { locale })
    }), { guildId: relayChannel.guildId, ticketId: ticket.id });

    await prisma.ticket.update({ where: { id: ticket.id }, data: { threadId: thread.id } });

    const creatorLine = isAnonymous
      ? m.y3_ticket_creator_anonymous({}, { locale })
      : m.y3_ticket_creator({ id: user.id, user: user.username }, { locale });

    const welcomeColorHex = guildConfig.ticketWelcomeColor || '#5865F2';
    const color = typeof welcomeColorHex === 'string' ? parseInt(welcomeColorHex.replace('#', ''), 16) : COLORS_RAW.primary;

    const staffEmbed = new EmbedBuilder()
      .setTitle(m.y3_ticket_new_dm_ticket_title({ type: ticketType.label }, { locale }))
      .setDescription(`${creatorLine}\n${m.y3_ticket_dm_staff_body({ reason, description }, { locale })}`)
      .setColor(color)
      .setTimestamp()
      .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(m.y3_ticket_btn_claim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️'),
      new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
      new ButtonBuilder().setCustomId(`ticket:macros:${ticket.id}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
      new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒')
    );

    if (staffMention) await thread.send({ content: staffMention, allowedMentions: { roles: roles.ping } });
    await thread.send({ embeds: [staffEmbed], components: [row] });

    const notice = outOfHoursNotice(guildConfig, locale);
    const dmNotice = notice ? `\n\n${notice}` : '';
    const dmEmbed = new EmbedBuilder()
      .setTitle(m.y3_ticket_dm_opened_title({ guild: guild.name }, { locale }))
      .setDescription(`${m.y3_ticket_dm_opened_body({ reason, description }, { locale })}${dmNotice}`)
      .setColor(color)
      .setTimestamp()
      .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });

    try {
      const dmUser = await client.users.fetch(user.id);
      await dmUser.send({ embeds: [dmEmbed], allowedMentions: { parse: [] } });
    } catch {
      await thread.send({ embeds: [errorEmbed(m.y3_ticket_dm_blocked_title({}, { locale }), m.y3_ticket_dm_blocked_mode({ id: user.id }, { locale }))], allowedMentions: { parse: [] } });
    }

    await logTicketEvent(client, guildConfig, 'OPENED', ticket, user);
    await handleTicketTrigger(guildId, user.id, ticketType.id, reason, description, client, ticket.id);
    publishTicketCreated(ticket, null);
    await autoAssign(client, ticket);

    client.users.fetch(user.id).then(dmUser => {
      if (dmUser) setupInteractiveTicketQuestions(client, dmUser, user.id, ticketType, guildConfig).catch(console.error);
    }).catch(console.error);

    return {
      ticketId: ticket.id,
      userMessage: m.y3_ticket_created_dm({}, { locale }),
    };

  } else if (ticketMode === 'THREAD') {
    // ─── Mode Thread : ticket dans un fil de discussion ─────────────
    const parentChannelId = guildConfig.ticketChannelId || guildConfig.ticketLogChannelId;
    const parentChannel = parentChannelId ? await client.channels.fetch(parentChannelId).catch(() => null) : null;

    if (!parentChannel || !(parentChannel instanceof TextChannel)) {
      throw new Error(m.y3_ticket_no_thread_channel({}, { locale }));
    }

    const ticket = await persistTicket({
      guildId,
      mode: 'THREAD',
      ticketTypeId: ticketType.id,
      ticketTypeLabel: ticketType.label,
      staffRoleId: ticketStaffRoleId,
      categoryId: null,
      userId: user.id,
      username: user.username,
      reason,
      description,
      status: 'OPEN',
      lockUntilClaim,
    });

    const thread = await guardTicketCapacity(() => parentChannel.threads.create({
      name: `🎫 ${user.username} - ${reason}`.slice(0, 100),
      autoArchiveDuration: 10080,
      type: ChannelType.PrivateThread,
      reason: m.y3_ticket_thread_reason({ user: user.username }, { locale })
    }), { guildId: parentChannel.guildId, ticketId: ticket.id });

    await thread.members.add(user.id).catch(() => null);

    await prisma.ticket.update({ where: { id: ticket.id }, data: { threadId: thread.id, channelId: thread.id } });

    const welcomeContainer = buildTicketWelcomeContainer(
      guildConfig,
      ticketType,
      ticket,
      user,
      staffMention,
      reason,
      description,
      locale
    );

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(m.y3_ticket_btn_claim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️'),
      new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
      new ButtonBuilder().setCustomId(`ticket:macros:${ticket.id}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
      new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒')
    );

    await thread.send({
      components: [welcomeContainer, row],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { users: [user.id], roles: roles.ping },
    });

    // Le verrou vient apres l'accueil : un fil verrouille n'accepte plus que
    // les messages des moderateurs.
    if (lockUntilClaim) {
      await thread.send({ embeds: [buildTicketLockNoticeEmbed(staffMention, locale)], allowedMentions: { parse: [] } }).catch(() => null);
      await thread.setLocked(true, m.y3_ticket_lock_wait_reason({}, { locale })).catch(() => null);
    }

    // Macros a envoi automatique : posees apres l'accueil, avant le verrou
    // d'attente, pour que le membre les lise meme si le salon se ferme ensuite.
    await sendAutoMacros({ channel: thread, guildId, guildName: guild.name, ticket }).catch(() => null);

    await logTicketEvent(client, guildConfig, 'OPENED', ticket, user);
    await handleTicketTrigger(guildId, user.id, ticketType.id, reason, description, client, ticket.id);
    publishTicketCreated(ticket, thread.id);
    await autoAssign(client, ticket);

    if (!lockUntilClaim) {
      setupInteractiveTicketQuestions(client, thread, user.id, ticketType, guildConfig).catch(console.error);
    }

    return {
      ticketId: ticket.id,
      userMessage: lockUntilClaim
        ? m.y3_ticket_created_locked({ channel: `<#${thread.id}>` }, { locale })
        : m.y3_ticket_created({ channel: `<#${thread.id}>` }, { locale }),
    };

  } else {
    // ─── Mode CHANNEL (défaut) : créer un salon texte ───────────────

    // Tickets internes : le salon est créé sur le serveur staff lié (si configuré)
    let targetGuild = guild;
    let onStaffServer = false;
    let staffLinkForTicket: { staffGuildId: string; simpleStaffRoleId: string | null } | null = null;

    if (ticketType.staffServerChannel) {
      const staffLink = await prisma.staffServerLink.findFirst({
        where: { mainGuildId: guildId, enabled: true },
        select: { staffGuildId: true, simpleStaffRoleId: true },
      });
      const staffGuild = staffLink ? client.guilds.cache.get(staffLink.staffGuildId) : null;
      if (staffGuild) {
        targetGuild = staffGuild;
        onStaffServer = true;
        staffLinkForTicket = staffLink;
      } else {
        logger.warn('Ticket', `Ticket interne demandé mais serveur staff introuvable pour ${guildId} - repli sur le serveur principal.`);
      }
    }

    const ticketCategoryId = onStaffServer
      ? (ticketType.staffServerCategoryId || null)
      : (ticketType.categoryId || guildConfig.ticketCategoryId || null);
    const ticketCategory = ticketCategoryId
      ? targetGuild.channels.cache.get(ticketCategoryId)
      : null;

    const cleanedUsername = user.username.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'membre';
    const channelName = `ticket-${cleanedUsername}`;

    // Verrouille, le salon reste visible pour l'auteur comme pour le staff :
    // seule l'ecriture est refusee, et il faut la refuser explicitement car
    // `SendMessages` non precise s'herite de la categorie.
    const participantOverwrite = (id: string) => ({
      id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.EmbedLinks,
        PermissionFlagsBits.AttachFiles,
        ...(lockUntilClaim ? [] : [PermissionFlagsBits.SendMessages]),
      ],
      ...(lockUntilClaim ? { deny: [PermissionFlagsBits.SendMessages] } : {}),
    });

    const permissionOverwrites: OverwriteResolvable[] = [
      {
        id: targetGuild.roles.everyone.id,
        deny: [PermissionFlagsBits.ViewChannel]
      },
      participantOverwrite(user.id),
    ];

    // Sur le serveur staff, les rôles du serveur principal n'existent pas : n'ajouter un
    // overwrite de rôle que s'il existe réellement sur la guilde cible.
    const onTarget = (roleId: string) => targetGuild.roles.cache.has(roleId);
    const fallbackRoleId = onStaffServer && !roles.staff.some(onTarget) ? staffLinkForTicket?.simpleStaffRoleId ?? null : null;
    const staffRoleForOverwrite = roles.staff.find(onTarget) ?? (fallbackRoleId && onTarget(fallbackRoleId) ? fallbackRoleId : null);
    const accessRoleIds = ticketAccessRoleIds(guildConfig, { ticketTypeId: ticketType.id, staffRoleId: staffRoleForOverwrite }).filter(onTarget);
    permissionOverwrites.push(...accessRoleIds.map(participantOverwrite));
    const pingHere = roles.ping.filter(onTarget);
    if (pingHere.length === 0 && staffRoleForOverwrite) pingHere.push(staffRoleForOverwrite);
    const channelMention = roleMentions(pingHere);

    const parentId = ticketCategory && ticketCategory.type === ChannelType.GuildCategory ? ticketCategory.id : undefined;
    const ticketChannel = await guardTicketCapacity(() => targetGuild.channels.create({
      name: channelName,
      type: ChannelType.GuildText,
      parent: parentId,
      topic: m.y3_ticket_channel_topic({ user: user.username, reason }, { locale }),
      permissionOverwrites
    }), { guildId: targetGuild.id, categoryId: parentId ?? null, ticketId: existingTicketId ?? null });

    const ticket = await persistTicket({
      guildId,
      channelId: ticketChannel.id,
      mode: 'CHANNEL',
      ticketTypeId: ticketType.id,
      ticketTypeLabel: ticketType.label,
      staffRoleId: staffRoleForOverwrite,
      categoryId: ticketCategoryId,
      userId: user.id,
      username: user.username,
      reason,
      description,
      status: 'OPEN',
      staffServerGuildId: onStaffServer ? targetGuild.id : null,
      lockUntilClaim,
    });

    const welcomeContainer = buildTicketWelcomeContainer(
      guildConfig,
      ticketType,
      ticket,
      user,
      channelMention,
      reason,
      description,
      locale
    );

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(m.y3_ticket_btn_claim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️'),
      new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
      new ButtonBuilder().setCustomId(`ticket:macros:${ticket.id}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
      new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒')
    );

    await ticketChannel.send({
      components: [welcomeContainer, row],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { users: [user.id], roles: pingHere },
    });

    if (lockUntilClaim) {
      await ticketChannel.send({ embeds: [buildTicketLockNoticeEmbed(channelMention, locale)], allowedMentions: { parse: [] } }).catch(() => null);
    }

    await sendAutoMacros({ channel: ticketChannel, guildId, guildName: targetGuild.name, ticket }).catch(() => null);

    await logTicketEvent(client, guildConfig, 'OPENED', ticket, user);
    await handleTicketTrigger(guildId, user.id, ticketType.id, reason, description, client, ticket.id);
    publishTicketCreated(ticket, onStaffServer ? null : ticketChannel.id);
    await autoAssign(client, ticket);

    // Les questions interactives attendent des reponses de l'auteur : les
    // poser dans un salon verrouille ne ferait qu'accumuler des expirations.
    if (!lockUntilClaim) {
      setupInteractiveTicketQuestions(client, ticketChannel, user.id, ticketType, guildConfig).catch(console.error);
    }

    // <#id> ne résout pas entre serveurs : URL complète quand le ticket vit sur le serveur staff
    const channelRef = onStaffServer
      ? `https://discord.com/channels/${targetGuild.id}/${ticketChannel.id}`
      : `<#${ticketChannel.id}>`;

    return {
      ticketId: ticket.id,
      userMessage: lockUntilClaim
        ? m.y3_ticket_created_locked({ channel: channelRef }, { locale })
        : m.y3_ticket_created_success({ channel: channelRef }, { locale }),
    };
  }
}

const ticketLockNoticeTitle = (locale: BotLocale): string => m.y3_ticket_lock_notice_title({}, { locale });

/**
 * Annonce la prise en charge d'un ticket. Si l'encart « Ticket verrouillé »
 * est encore dans le salon, il est remplacé par l'annonce plutôt que laissé
 * au-dessus d'elle : il n'a plus rien de vrai une fois le ticket pris en
 * charge, et deux encarts à la suite se contredisaient.
 */
export async function announceTicketClaim(
  channel: TextChannel | ThreadChannel,
  embed: EmbedBuilder,
  options: { content?: string; mentionUserIds?: string[] } = {},
): Promise<void> {
  const allowedMentions = { users: options.mentionUserIds ?? [] };
  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  const notice = recent?.find((message) =>
    message.author.id === channel.client.user?.id && (['fr', 'en'] as const).some((locale) => message.embeds[0]?.title === ticketLockNoticeTitle(locale)));
  if (notice) {
    const edited = await notice.edit({ embeds: [embed], allowedMentions }).then(() => true).catch(() => false);
    // Le contenu d'un message modifié ne notifie personne : la mention part
    // dans un message à part, sans second encart.
    if (edited) {
      if (options.content) await channel.send({ content: options.content, allowedMentions }).catch(() => null);
      return;
    }
  }
  await channel.send({ ...(options.content ? { content: options.content } : {}), embeds: [embed], allowedMentions }).catch(() => null);
}

/** Encart depose dans un ticket verrouille pour expliquer l'absence d'ecriture. */
function buildTicketLockNoticeEmbed(staffMention: string | null, locale: BotLocale): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle(ticketLockNoticeTitle(locale))
    .setDescription(m.y3_ticket_lock_notice_desc({ staff: staffMention ? ` (${staffMention})` : '' }, { locale }))
    .setColor(COLORS.warning as ColorResolvable)
    .setTimestamp();
}

/**
 * Enregistre une demande de ticket en attente et depose sa carte de validation
 * dans le salon prevu. Aucun salon de ticket n'est cree a ce stade.
 */
export async function createPendingTicketRequest(
  client: Client,
  params: Omit<TicketWorkspaceParams, 'existingTicketId'>,
): Promise<TicketWorkspaceResult> {
  const { guild, user, ticketType, guildConfig, reason, description, locale } = params;
  const approvalsRequired = normalizeApprovalsRequired(guildConfig.ticketApprovalsRequired);

  const reviewChannelId = guildConfig.ticketApprovalChannelId || guildConfig.ticketLogChannelId;
  const reviewChannel = reviewChannelId
    ? await client.channels.fetch(reviewChannelId).catch(() => null)
    : null;

  if (!reviewChannel || !(reviewChannel instanceof TextChannel)) {
    throw new Error(m.y3_ticket_no_review_channel({}, { locale }));
  }

  const ticketMode = ticketType.mode || guildConfig.ticketMode || 'CHANNEL';
  const roles = resolveTicketRoles(guildConfig, { ticketTypeId: ticketType.id });
  const ticketStaffRoleId = roles.staff[0] ?? null;

  const ticket = await prisma.ticket.create({
    data: {
      guildId: guild.id,
      mode: ticketMode,
      ticketTypeId: ticketType.id,
      ticketTypeLabel: ticketType.label,
      staffRoleId: ticketStaffRoleId,
      categoryId: null,
      userId: user.id,
      username: user.username,
      reason,
      description,
      status: 'PENDING',
      lockUntilClaim: ticketMode !== 'DM' && resolveLockUntilClaim(ticketType, guildConfig),
      reviewChannelId: reviewChannel.id,
    },
  });

  const message = await reviewChannel.send({
    content: roleMentions(roles.ping) ?? undefined,
    embeds: [buildTicketReviewEmbed(ticket, locale, { by: [], required: approvalsRequired })],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`ticket:approve:${ticket.id}`).setLabel(m.y3_ticket_btn_approve({}, { locale })).setStyle(ButtonStyle.Success).setEmoji('✅'),
        new ButtonBuilder().setCustomId(`ticket:reject:${ticket.id}`).setLabel(m.y3_ticket_btn_reject({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('⛔'),
        new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
      new ButtonBuilder().setCustomId(`ticket:macros:${ticket.id}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
      ),
    ],
    allowedMentions: { roles: roles.ping },
  });

  await prisma.ticket.update({ where: { id: ticket.id }, data: { reviewMessageId: message.id } });

  return {
    ticketId: ticket.id,
    userMessage: m.y3_ticket_request_sent({}, { locale }),
  };
}

/**
 * Fige la carte de validation apres decision : boutons retires et verdict
 * affiche, pour qu'aucun autre membre du staff ne rejoue la meme demande.
 */
export class TicketReviewError extends UserFacingError {
  constructor(message: string) {
    super(message);
    this.name = 'TicketReviewError';
  }
}

export function approvalErrorMessage(err: unknown, locale: BotLocale = 'fr'): string {
  if (err instanceof TicketReviewError) return err.message;
  logger.error('Ticket', 'Error reviewing ticket request:', err);
  return err instanceof Error && err.message.startsWith('❌')
    ? err.message
    : m.y3_ticket_create_failed_config({}, { locale });
}

/**
 * Réserve une demande en attente pour la personne qui la traite. Le bouton
 * Discord et le dashboard peuvent agir au même instant : sans cette
 * écriture conditionnelle, les deux créeraient chacun un salon.
 */
async function reservePendingTicket(ticketId: string, reviewer: { id: string; username: string }): Promise<boolean> {
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticketId, status: 'PENDING', reviewedAt: null },
    data: { reviewedById: reviewer.id, reviewedByName: reviewer.username, reviewedAt: new Date() },
  });
  return count === 1;
}

/**
 * Accepte une demande de ticket en attente : crée son salon (ou fil, ou MP),
 * met à jour la carte de validation et prévient le membre. Utilisé par le
 * bouton « Valider » de Discord et par le dashboard.
 */
export async function approvePendingTicket(
  client: Client,
  guild: Guild,
  guildConfig: GuildConfig,
  ticket: Ticket,
  reviewer: { id: string; username: string },
): Promise<{ userMessage: string; ticketId: string | null; complete: boolean }> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  if (ticket.status !== 'PENDING') throw new TicketReviewError(m.y3_ticket_already_handled({}, { locale }));

  // Plusieurs accords exigés : chacun s'ajoute à la liste, le dernier déclenche la création.
  const required = normalizeApprovalsRequired(guildConfig.ticketApprovalsRequired);
  if (required > 1) {
    const { count } = await prisma.ticket.updateMany({
      where: { id: ticket.id, status: 'PENDING', NOT: { approvedBy: { has: reviewer.id } } },
      data: { approvedBy: { push: reviewer.id } },
    });
    if (count !== 1) {
      const current = await prisma.ticket.findUnique({ where: { id: ticket.id }, select: { status: true, approvedBy: true } });
      throw new TicketReviewError(current?.status === 'PENDING' && current.approvedBy.includes(reviewer.id)
        ? m.tka_review_already_approved({}, { locale })
        : m.y3_ticket_already_handled({}, { locale }));
    }
    // Relue après l'écriture : deux validateurs simultanés voient chacun les deux accords, aucun ne croit être l'avant-dernier.
    const { approvedBy } = (await prisma.ticket.findUnique({ where: { id: ticket.id }, select: { approvedBy: true } })) ?? { approvedBy: [] };
    if (!approvalsComplete(approvedBy, required)) {
      await refreshReviewProgress(client, ticket, approvedBy, required, locale);
      return { userMessage: m.tka_review_recorded({ count: approvedBy.length, required }, { locale }), ticketId: null, complete: false };
    }
  }

  if (!(await reservePendingTicket(ticket.id, reviewer))) throw new TicketReviewError(m.y3_ticket_already_handled({}, { locale }));

  const ticketType = resolveTicketPanelType(guildConfig, ticket.ticketTypeId, locale);
  const opener = await client.users.fetch(ticket.userId).catch(() => null);

  let result: Awaited<ReturnType<typeof createTicketWorkspace>>;
  try {
    result = await createTicketWorkspace(client, {
      guild,
      user: { id: ticket.userId, username: opener?.username ?? ticket.username },
      ticketType,
      guildConfig,
      reason: ticket.reason,
      description: ticket.description,
      locale,
      existingTicketId: ticket.id,
    });
  } catch (err) {
    // La création a échoué : la demande redevient traitable par quelqu'un d'autre.
    await prisma.ticket.updateMany({
      where: { id: ticket.id, status: 'PENDING' },
      data: { reviewedById: null, reviewedByName: null, reviewedAt: null },
    }).catch(() => null);
    throw err;
  }

  await updateTicketReviewCard(client, ticket, 'APPROVED', reviewer, null);

  // Le membre n'est pas forcement encore devant Discord : le MP le ramene
  // vers son ticket sans qu'il ait a surveiller la liste des salons.
  await notify({
    guildId: guild.id,
    userId: ticket.userId,
    kind: 'tickets.update',
    title: m.y3_ticket_notify_accepted_title({}, { locale }),
    message: `${m.y3_ticket_notify_accepted_body({ guild: guild.name, id: reviewer.id }, { locale })}\n\n${result.userMessage}`,
    severity: 'SUCCESS',
  }).catch(() => null);

  broadcastDashboardStateChange(guild.id, 'tickets_updated');
  return { userMessage: result.userMessage, ticketId: result.ticketId, complete: true };
}

/** Met à jour le compteur d'accords sur la carte de validation, boutons et mentions inchangés. */
async function refreshReviewProgress(
  client: Client,
  ticket: { id: string; reviewChannelId: string | null; reviewMessageId: string | null; userId: string; username: string; reason: string; description: string; ticketTypeLabel: string | null },
  approvedBy: string[],
  required: number,
  locale: BotLocale,
): Promise<void> {
  if (!ticket.reviewChannelId || !ticket.reviewMessageId) return;
  const channel = await client.channels.fetch(ticket.reviewChannelId).catch(() => null);
  if (!channel || !(channel instanceof TextChannel)) return;
  const message = await channel.messages.fetch(ticket.reviewMessageId).catch(() => null);
  await message?.edit({ embeds: [buildTicketReviewEmbed(ticket, locale, { by: approvedBy, required })], allowedMentions: { parse: [] } }).catch(() => null);
}

/** Refuse une demande de ticket en attente et prévient le membre en MP. */
export async function rejectPendingTicket(
  client: Client,
  guild: Guild,
  ticket: Ticket,
  reviewer: { id: string; username: string },
  rejectionReason: string | null,
): Promise<void> {
  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  if (ticket.status !== 'PENDING') throw new TicketReviewError(m.y3_ticket_already_handled({}, { locale }));
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticket.id, status: 'PENDING', reviewedAt: null },
    data: {
      status: 'REJECTED',
      rejectionReason,
      reviewedById: reviewer.id,
      reviewedByName: reviewer.username,
      reviewedAt: new Date(),
    },
  });
  if (count !== 1) throw new TicketReviewError(m.y3_ticket_already_handled({}, { locale }));

  await updateTicketReviewCard(client, ticket, 'REJECTED', reviewer, rejectionReason);

  await notify({
    guildId: guild.id,
    userId: ticket.userId,
    kind: 'tickets.update',
    title: m.y3_ticket_notify_rejected_title({}, { locale }),
    message: `${m.y3_ticket_notify_rejected_body({ guild: guild.name }, { locale })}${rejectionReason ? `\n\n${m.y3_ticket_reason_motive({ reason: rejectionReason }, { locale })}` : ''}`,
    severity: 'ERROR',
  }).catch(() => null);

  broadcastDashboardStateChange(guild.id, 'tickets_updated');
}

async function updateTicketReviewCard(
  client: Client,
  ticket: { id: string; reviewChannelId: string | null; reviewMessageId: string | null; userId: string; username: string; reason: string; description: string; ticketTypeLabel: string | null },
  decision: 'APPROVED' | 'REJECTED',
  reviewer: { id: string; username: string },
  rejectionReason: string | null,
): Promise<void> {
  if (!ticket.reviewChannelId || !ticket.reviewMessageId) return;

  try {
    const channel = client.channels.cache.get(ticket.reviewChannelId)
      ?? await client.channels.fetch(ticket.reviewChannelId).catch(() => null);
    if (!channel || !(channel instanceof TextChannel)) return;

    const message = await channel.messages.fetch(ticket.reviewMessageId).catch(() => null);
    if (!message) return;

    const locale = await resolveGuildLocale(channel.guildId, channel.guild?.preferredLocale);
    const embed = buildTicketReviewEmbed(ticket, locale)
      .setTitle(decision === 'APPROVED' ? m.y3_ticket_card_approved_title({}, { locale }) : m.y3_ticket_card_rejected_title({}, { locale }))
      .setColor((decision === 'APPROVED' ? COLORS.success : COLORS.danger) as ColorResolvable)
      .addFields([
        { name: decision === 'APPROVED' ? m.y3_ticket_card_approved_by({}, { locale }) : m.y3_ticket_card_rejected_by({}, { locale }), value: `<@${reviewer.id}>`, inline: true },
        ...(rejectionReason ? [{ name: m.y3_ticket_card_motive({}, { locale }), value: rejectionReason.slice(0, 1024) }] : []),
      ]);

    await message.edit({ content: null, embeds: [embed], components: [], allowedMentions: { parse: [] } });
  } catch (err) {
    logger.error('Ticket', 'Error updating ticket review card:', err);
  }
}

/** Carte de decision affichee au staff pour une demande en attente. */
function buildTicketReviewEmbed(ticket: {
  id: string;
  userId: string;
  username: string;
  reason: string;
  description: string;
  ticketTypeLabel: string | null;
}, locale: BotLocale, approvals?: { by: string[]; required: number }): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setTitle(m.y3_ticket_card_pending_title({}, { locale }))
    .setDescription(m.y3_ticket_card_pending_desc({ id: ticket.userId, user: ticket.username }, { locale }))
    .setColor(COLORS.warning as ColorResolvable)
    .addFields([
      { name: m.y3_ticket_f_type({}, { locale }), value: ticket.ticketTypeLabel || m.y3_ticket_standard_ticket({}, { locale }), inline: true },
      { name: m.y3_ticket_f_reason({}, { locale }), value: ticket.reason.slice(0, 1024) || '-', inline: true },
      { name: m.y3_ticket_f_description({}, { locale }), value: ticket.description.slice(0, 1024) || '-' },
    ])
    .setTimestamp()
    .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });
  // Une seule validation exigée : la carte reste celle d'avant.
  if (approvals && approvals.required > 1) {
    embed.addFields([{ name: m.tka_review_progress_title({ count: approvals.by.length, required: approvals.required }), value: approvals.by.map((id) => `<@${id}>`).join(', ') || '-' }]);
  }
  return embed;
}

/**
 * Point d'entree de l'ouverture depuis le panneau : refuse les membres
 * blacklistes, passe par la validation prealable quand elle est active, et
 * repond a l'interaction dans tous les cas.
 */
export async function executeTicketCreation(
  client: Client,
  interaction: ButtonInteraction | ModalSubmitInteraction | StringSelectMenuInteraction,
  ticketType: TicketPanelTypeConfig,
  reason: string,
  description: string
): Promise<string | null> {
  const { guildId, user, guild } = interaction;
  if (!guildId || !guild) return null;

  // Langue du serveur et non celle de la personne qui clique : le message
  // d'accueil est lu dans le salon par tous ceux qui y ont acces.
  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
  const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guildConfig) {
    await interaction.editReply({ content: m.y3_ticket_no_config({}, { locale }) });
    return null;
  }

  // Dernier filet : le formulaire a pu etre ouvert avant la mise en blacklist.
  const blacklisted = await findActiveTicketBlacklist(guildId, user.id);
  if (blacklisted) {
    await interaction.editReply({ content: ticketBlacklistMessage(blacklisted, locale) });
    return null;
  }

  // Le formulaire a pu rester ouvert pendant qu'un rôle était retiré.
  const opener = await guild.members.fetch(user.id).catch(() => null);
  if (!opener?.permissions.has(PermissionFlagsBits.Administrator) && !canOpenTicketType(guildConfig, ticketType.id, [...(opener?.roles.cache.keys() ?? [])])) {
    await interaction.editReply({ content: m.y3_ticket_opener_refusal({}, { locale }) });
    return null;
  }

  const refusal = opener?.permissions.has(PermissionFlagsBits.Administrator) ? null : outOfHoursRefusal(guildConfig, locale);
  if (refusal) {
    await interaction.editReply({ content: refusal });
    return null;
  }

  // Pendant le délai de lecture, un second clic ne doit pas lancer une
  // seconde création : les contrôles de doublon ne voient le ticket qu'une
  // fois écrit en base.
  if (!beginTicketOpening(guildId, user.id)) {
    await interaction.editReply({ content: m.y3_ticket_preparing({}, { locale }) });
    return null;
  }

  try {
    // Avertissement d'enregistrement, lu avant que le ticket n'existe.
    await showRecordingNotice(interaction, guildConfig);

    const params = { guild, user, ticketType, guildConfig, reason, description, locale };
    const result = resolveRequireApproval(ticketType, guildConfig)
      ? await createPendingTicketRequest(client, params)
      : await createTicketWorkspace(client, params);

    await interaction.editReply({ content: result.userMessage, embeds: [] });
    return result.ticketId;
  } catch (err) {
    logger.error('Ticket', 'Error creating ticket:', err);
    // Les messages leves par la creation sont ecrits pour l'auteur du ticket :
    // les afficher tels quels evite un « erreur inconnue » quand la cause est
    // une configuration incomplete.
    const message = err instanceof Error && err.message.startsWith('❌')
      ? err.message
      : m.y3_ticket_open_failed({}, { locale });
    await interaction.editReply({ content: message, embeds: [] });
    return null;
  } finally {
    endTicketOpening(guildId, user.id);
  }
}

export async function handleTicketModalSubmit(client: Client, customId: string, interaction: ModalSubmitInteraction): Promise<void> {
  // ─── DM direct ticket (from /ticket open in DM) ──────────
  if (customId.startsWith('modal:ticket:open:dm_direct:')) {
    const targetGuildId = customId.split(':')[4];
    return handleDmDirectTicket(client, interaction, targetGuildId);
  }

  const { guildId, guild } = interaction;
  if (!guildId || !guild) return;

  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
  const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });
  if (!guildConfig) {
    await interaction.reply({ content: m.y3_ticket_no_config({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  // ─── Signature du staff ──────────
  if (customId === 'modal:ticket:signature') {
    const content = interaction.fields.getTextInputValue('signature').trim().slice(0, SIGNATURE_MAX_LENGTH);
    // Une signature videe garde la ligne : elle porte aussi le choix d'expediteur.
    await prisma.ticketStaffSignature.upsert({
      where: { guildId_userId: { guildId, userId: interaction.user.id } },
      create: { guildId, userId: interaction.user.id, content },
      update: { content },
    });
    await interaction.reply({
      content: content ? m.y3_ticket_signature_saved({ content }, { locale }) : m.y3_ticket_signature_deleted({}, { locale }),
      allowedMentions: { parse: [] },
      flags: [MessageFlags.Ephemeral],
    });
    return;
  }

  // ─── Réponse libre signée, depuis le panneau staff ──────────
  if (customId.startsWith('modal:ticket:reply:')) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const ticket = await prisma.ticket.findFirst({ where: { id: customId.split(':')[3], guildId } });
    const member = interaction.member as GuildMember | null;
    if (!ticket || !member || !canManageTicket(member, guildConfig, ticket)) {
      await interaction.editReply({ content: m.y3_ticket_not_found_or_denied({}, { locale }) });
      return;
    }

    const channel = interaction.channel;
    if (!channel || !channel.isTextBased() || !('send' in channel)) {
      await interaction.editReply({ content: m.y3_ticket_reply_channel({}, { locale }) });
      return;
    }

    const vars = { ticket, staffTag: `<@${member.id}>`, guildName: guild.name };
    await postStaffMessage({
      channel,
      ticket,
      staff: member,
      content: renderMacroContent(interaction.fields.getTextInputValue('content').trim(), vars),
      vars,
      allowedMentions: { parse: ['users'] },
    });

    await interaction.editReply({ content: m.y3_ticket_reply_sent({}, { locale }) });
    return;
  }

  // ─── Verrou anti-suppression ──────────
  if (customId.startsWith('modal:ticket:lock:')) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const ticketId = customId.split(':')[3];
    const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
    if (!ticket) {
      await interaction.editReply({ content: m.y3_ticket_not_found({}, { locale }) });
      return;
    }

    const rawDuration = interaction.fields.getTextInputValue('duration')?.trim().toLowerCase() || 'permanent';
    const known = DELETION_LOCK_DURATIONS.find((d) => d.value === rawDuration);
    if (!known) {
      await interaction.editReply({
        content: m.y3_ticket_unknown_duration({ values: DELETION_LOCK_DURATIONS.map((d) => `\`${d.value}\``).join(', ') }, { locale }),
      });
      return;
    }

    const reason = interaction.fields.getTextInputValue('reason')?.trim() || null;
    const durationMs = resolveLockDuration(rawDuration);
    const updated = await lockTicketDeletion(ticket.id, { id: interaction.user.id, username: interaction.user.username }, { durationMs, reason });

    await refreshClosedTicketButtons(client, updated);
    await logTicketEvent(
      client, guildConfig, 'LOCKED', updated, interaction.user,
      updated.deletionLockedUntil ? `<t:${Math.floor(updated.deletionLockedUntil.getTime() / 1000)}:f>` : undefined,
    );

    await interaction.editReply({
      content: m.y3_ticket_locked_reply({ duration: lockDurationLabel(known.value, locale) }, { locale })
        + (reason ? `\n${m.y3_ticket_reason_motive({ reason }, { locale })}` : ''),
    });
    return;
  }

  // ─── Refus d'une demande en attente de validation ──────────
  if (customId.startsWith('modal:ticket:reject:')) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const ticketId = customId.split(':')[3];
    const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
    if (!ticket) {
      await interaction.editReply({ content: m.y3_ticket_request_not_found({}, { locale }) });
      return;
    }
    if (ticket.status !== 'PENDING') {
      await interaction.editReply({ content: m.y3_ticket_already_handled({}, { locale }) });
      return;
    }

    const rejectionReason = interaction.fields.getTextInputValue('reason')?.trim() || null;

    try {
      await rejectPendingTicket(client, guild, ticket, { id: interaction.user.id, username: interaction.user.username }, rejectionReason);
      await interaction.editReply({ content: m.y3_ticket_rejected_reply({}, { locale }) });
    } catch (err) {
      await interaction.editReply({ content: approvalErrorMessage(err, locale) });
    }
    return;
  }

  if (customId === 'modal:ticket:open' || customId.startsWith('modal:ticket:open:')) {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

    const typeId = customId.startsWith('modal:ticket:open:') ? customId.split(':')[3] : null;
    const ticketType = resolveTicketPanelType(guildConfig, typeId, locale);

    let reason = '';
    let description = '';

    // Meme filtre qu'a l'affichage : les questions interactives ne sont pas
    // dans le modal, les relire ici ne renverrait que des trous.
    const modalFields = resolveModalFormFields(ticketType, guildConfig);

    if (modalFields.length > 0) {
      const answers: string[] = [];
      modalFields.forEach((f) => {
        try {
          const val = interaction.fields.getTextInputValue(f.id);
          answers.push(`**${f.label}** :\n${val || m.y3_ticket_not_provided({}, { locale })}`);
          if (!reason && val) {
            reason = val.substring(0, 100);
          }
        } catch {}
      });
      description = answers.join('\n\n');
      if (!reason) {
        reason = ticketType.label || 'Ticket';
      }
    } else {
      // Rétrocompatibilité avec les champs par défaut du type
      const fieldsToUse = Array.isArray(ticketType.fields) && ticketType.fields.length > 0
        ? ticketType.fields.slice(0, 5)
        : null;

      if (fieldsToUse) {
        const answers: string[] = [];
        for (const f of fieldsToUse) {
          try {
            const val = interaction.fields.getTextInputValue(f.id);
            answers.push(`**${f.label}** :\n${val || m.y3_ticket_not_provided({}, { locale })}`);
            if (!reason && val) {
              reason = val.substring(0, 100);
            }
          } catch {}
        }
        description = answers.join('\n\n');
        if (!reason) {
          reason = ticketType.label || 'Ticket';
        }
      } else {
        reason = interaction.fields.getTextInputValue('reason') || 'Ticket';
        description = interaction.fields.getTextInputValue('description') || m.y3_ticket_no_desc({}, { locale });
      }
    }

    // Avant de déranger l'équipe : des articles peuvent déjà répondre à la question.
    const suggestion = await buildOpeningSuggestion({
      guildId, userId: interaction.user.id, enabled: guildConfig.ticketKbSuggestEnabled === true,
      typeId: ticketType.id, reason, description,
      locale: await resolveGuildLocale(guildId, interaction.guild?.preferredLocale ?? null),
    });
    if (suggestion) {
      await interaction.editReply(suggestion);
      return;
    }

    await executeTicketCreation(client, interaction, ticketType, reason, description);
    return;
  }

}

/**
 * Creates a DM ticket from /ticket open in DMs.
 */
async function handleDmDirectTicket(
  client: Client,
  interaction: ModalSubmitInteraction,
  targetGuildId: string,
): Promise<void> {
  const user = interaction.user;

  await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
  const locale = await resolveGuildLocale(targetGuildId, client.guilds.cache.get(targetGuildId)?.preferredLocale);

  const guildConfig = await prisma.guild.findUnique({ where: { id: targetGuildId } });
  if (!guildConfig) {
    await interaction.editReply({ content: m.y3_ticket_server_not_configured({}, { locale }) });
    return;
  }

  const guild = client.guilds.cache.get(targetGuildId);
  if (!guild) {
    await interaction.editReply({ content: m.y3_ticket_bot_absent({}, { locale }) });
    return;
  }

  const blacklisted = await findActiveTicketBlacklist(targetGuildId, user.id);
  if (blacklisted) {
    await interaction.editReply({ content: ticketBlacklistMessage(blacklisted, locale) });
    return;
  }

  const existingTicket = await prisma.ticket.findFirst({
    where: { guildId: targetGuildId, userId: user.id, status: { in: [...ACTIVE_TICKET_STATUSES] } },
  });
  if (existingTicket) {
    await interaction.editReply({
      content: existingTicket.status === 'PENDING'
        ? m.y3_ticket_existing_pending({ guild: guild.name }, { locale })
        : existingTicket.status === 'QUEUED'
          ? m.y3_ticket_existing_queued({ guild: guild.name }, { locale })
          : m.y3_ticket_existing_open({ guild: guild.name }, { locale }),
    });
    return;
  }

  const reason = interaction.fields.getTextInputValue('reason');
  const description = interaction.fields.getTextInputValue('description');

  // Même avertissement d'enregistrement qu'à l'ouverture depuis le serveur.
  if (!beginTicketOpening(targetGuildId, user.id)) {
    await interaction.editReply({ content: m.y3_ticket_preparing({}, { locale }) });
    return;
  }
  try {
    await showRecordingNotice(interaction, guildConfig);
  } finally {
    endTicketOpening(targetGuildId, user.id);
  }
  await interaction.editReply({ embeds: [] }).catch(() => null);

  const roles = resolveTicketRoles(guildConfig);
  const ticketStaffRoleId = roles.staff[0] ?? null;
  const staffMention = roleMentions(roles.ping);

  let relayChannel: TextChannel | null = null;
  let staffServerGuildId: string | null = null;

  const staffLink = await prisma.staffServerLink.findFirst({
    where: { mainGuildId: targetGuildId, enabled: true },
  });
  if (staffLink) {
    staffServerGuildId = staffLink.staffGuildId;
    const staffGuild = client.guilds.cache.get(staffLink.staffGuildId);
    if (staffLink.staffLogChannelId && staffGuild) {
      const ch = staffGuild.channels.cache.get(staffLink.staffLogChannelId);
      if (ch instanceof TextChannel) relayChannel = ch;
    }
  }

  if (!relayChannel) {
    const relayChannelId = guildConfig.ticketDmRelayChannelId || guildConfig.ticketLogChannelId;
    if (relayChannelId) {
      const fetched = await client.channels.fetch(relayChannelId).catch(() => null);
      if (fetched instanceof TextChannel) relayChannel = fetched;
    }
  }

  if (!relayChannel) {
    await interaction.editReply({ content: m.y3_ticket_no_relay_here({}, { locale }) });
    return;
  }

  const ticket = await prisma.ticket.create({
    data: {
      guildId: targetGuildId,
      mode: 'DM',
      ticketTypeId: null,
      ticketTypeLabel: 'MP Direct',
      staffRoleId: ticketStaffRoleId,
      categoryId: null,
      userId: user.id,
      username: user.username,
      reason,
      description,
      status: 'OPEN',
      staffServerGuildId,
    },
  });

  const relay = relayChannel;
  let thread: ThreadChannel;
  try {
    thread = await guardTicketCapacity(() => relay.threads.create({
      name: `🎫 ${user.username} - ${reason}`.slice(0, 100),
      autoArchiveDuration: 10080,
      reason: m.y3_ticket_dm_direct_reason({ user: user.username }, { locale }),
    }), { guildId: relay.guildId, ticketId: ticket.id });
  } catch (err) {
    if (!(err instanceof TicketCapacityError)) throw err;
    // Meme file que les autres tickets : la reprise relit le mode et le
    // libelle sur la ligne, faute de type de ticket derriere un MP direct.
    const queued = await queueTicketWorkspace(client, {
      guild,
      user: { id: user.id, username: user.username },
      ticketType: { id: '', label: 'MP Direct', mode: 'DM', staffServerRelay: true },
      guildConfig,
      reason,
      description,
      locale,
    }, err);
    await interaction.editReply({ content: queued.userMessage });
    return;
  }

  await prisma.ticket.update({ where: { id: ticket.id }, data: { threadId: thread.id } });

  const staffEmbed = new EmbedBuilder()
    .setTitle(m.y3_ticket_new_dm_ticket_title({ type: 'MP Direct' }, { locale }))
    .setDescription(`${m.y3_ticket_creator({ id: user.id, user: user.username }, { locale })}\n${m.y3_ticket_dm_staff_body({ reason, description }, { locale })}`)
    .setColor(COLORS.primary)
    .setTimestamp()
    .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(m.y3_ticket_btn_claim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️'),
    new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
    new ButtonBuilder().setCustomId(`ticket:macros:${ticket.id}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
    new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒'),
  );

  if (staffMention) await thread.send({ content: staffMention, allowedMentions: { roles: roles.ping } });
  await thread.send({ embeds: [staffEmbed], components: [row] });

  const dmEmbed = new EmbedBuilder()
    .setTitle(m.y3_ticket_dm_opened_title({ guild: guild.name }, { locale }))
    .setDescription(m.y3_ticket_dm_opened_body({ reason, description }, { locale }))
    .setColor(COLORS.primary)
    .setTimestamp()
    .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });

  try {
    await user.send({ embeds: [dmEmbed], allowedMentions: { parse: [] } });
  } catch {
    await thread.send({
      embeds: [errorEmbed(m.y3_ticket_dm_blocked_title({}, { locale }), m.y3_ticket_dm_blocked_desc({ id: user.id }, { locale }))],
      allowedMentions: { parse: [] },
    });
  }

  await logTicketEvent(client, guildConfig, 'OPENED', ticket, user);
  await handleTicketTrigger(targetGuildId, user.id, null, reason, description, client, ticket.id);
  await interaction.editReply({ content: m.y3_ticket_created_on_guild({ guild: guild.name }, { locale }) });
}

/**
 * Relays a DM message from a ticket creator to the staff thread.
 */
export async function relayDmToThread(client: Client, message: Message): Promise<void> {
  if (message.author.bot || message.guild) return;

  const ticket = await prisma.ticket.findFirst({
    where: {
      userId: message.author.id,
      mode: 'DM',
      status: { in: ['OPEN', 'CLAIMED'] },
      threadId: { not: null }
    },
    orderBy: { createdAt: 'desc' }
  });
  if (!ticket || !ticket.threadId) return;
  // Un MP ne porte pas de serveur : seule la ligne du ticket dit lequel
  // vérifier, la vue filtrée du client le laisse donc passer.
  if (!(await isModuleEnabled(ticket.guildId, 'tickets'))) return;

  try {
    const thread = await client.channels.fetch(ticket.threadId).catch(() => null);
    if (!thread || !thread.isThread()) return;

    const locale = await ticketLocale(client, ticket.guildId);
    const authorName = ticket.isAnonymous ? m.y3_ticket_anonymous_member({}, { locale }) : message.author.username;
    const authorIcon = ticket.isAnonymous ? undefined : message.author.displayAvatarURL();

    const relayEmbed = new EmbedBuilder()
      .setAuthor({ name: authorName, ...(authorIcon ? { iconURL: authorIcon } : {}) })
      .setDescription(message.content || m.y3_ticket_attachment({}, { locale }))
      .setColor(COLORS.primary)
      .setTimestamp();

    const files = message.attachments.map(a => a.url);
    await (thread as ThreadChannel).send({ embeds: [relayEmbed], files, allowedMentions: { parse: [] } });
    // Le message du membre arrive par MP : le relais est signé du bot, le
    // suivi du tour de parole ne le verrait pas passer.
    await prisma.ticket.update({ where: { id: ticket.id }, data: { lastMemberMessageAt: message.createdAt } }).catch(() => null);
    publishTicketMessage(ticket, message.id, message.author.id);

    await message.react('✅').catch(() => null);
  } catch (err) {
    logger.error('Ticket', 'Error relaying DM to thread:', err);
  }
}

/**
 * Relays a staff thread message to the DM ticket creator.
 */
export async function relayThreadToDm(client: Client, message: Message): Promise<void> {
  if (message.author.bot || !message.channel.isThread()) return;
  if (!(await mayBeTicketChannel(message.channel.id))) return;

  const ticket = await prisma.ticket.findFirst({
    where: {
      threadId: message.channel.id,
      mode: 'DM',
      status: { in: ['OPEN', 'CLAIMED'] }
    }
  });
  if (!ticket) return;

  try {
    const dmUser = await client.users.fetch(ticket.userId);
    if (!dmUser) return;

    const _guildConfig = await prisma.guild.findUnique({ where: { id: ticket.guildId } });
    const locale = await ticketLocale(client, ticket.guildId);
    const guildName = client.guilds.cache.get(ticket.guildId)?.name || m.y3_ticket_server_fallback({}, { locale });

    const relayEmbed = new EmbedBuilder()
      .setAuthor({ name: `${message.author.username} · ${guildName}`, iconURL: message.author.displayAvatarURL() })
      .setDescription(message.content || m.y3_ticket_attachment({}, { locale }))
      .setColor(COLORS.primary as ColorResolvable)
      .setTimestamp()
      .setFooter({ text: `Ticket: ${ticket.reason}` });

    const files = message.attachments.map(a => a.url);
    await dmUser.send({ embeds: [relayEmbed], files, allowedMentions: { parse: [] } });
  } catch (err) {
    logger.error('Ticket', 'Error relaying thread to DM:', err);
  }
}

/**
 * Prend automatiquement en charge un ticket OPEN des qu'un membre du staff y
 * ecrit : evite l'oubli du bouton « Prendre en charge » avant d'intervenir.
 * Ne joue que sur la premiere prise en charge (statut OPEN) — une
 * sur-revendication reste un choix volontaire via le bouton dedie.
 */
/**
 * Note le premier message d'une autre personne que l'auteur dans un ticket
 * ouvert : c'est le délai de première réponse des analytics staff. Une seule
 * écriture conditionnelle, faite seulement dans les salons de ticket.
 */
export async function recordTicketFirstResponse(message: Message): Promise<void> {
  if (message.author.bot || !message.guildId) return;
  if (!(await mayBeTicketChannel(message.channelId))) return;
  await prisma.ticket.updateMany({
    where: {
      guildId: message.guildId,
      firstResponseAt: null,
      userId: { not: message.author.id },
      OR: [{ channelId: message.channelId }, { threadId: message.channelId }],
    },
    data: { firstResponseAt: message.createdAt, firstResponderId: message.author.id },
  });
}

/**
 * Tour de parole : date du dernier message de l'auteur du ticket et de celui
 * du staff. C'est ce qui range un ticket dans « en attente du staff » sans
 * relire le salon. Deux écritures conditionnelles, l'une ou l'autre seulement
 * touchant une ligne.
 */
export async function recordTicketTurn(message: Message): Promise<void> {
  if (message.author.bot || !message.guildId) return;
  if (!(await mayBeTicketChannel(message.channelId))) return;
  const inTicket = { OR: [{ channelId: message.channelId }, { threadId: message.channelId }] };
  await prisma.ticket.updateMany({
    where: { guildId: message.guildId, userId: message.author.id, ...inTicket },
    // Un message de l'auteur vaut réponse à une demande de fermeture en attente : elle tombe.
    data: {
      lastMemberMessageAt: message.createdAt,
      closeRequestedAt: null, closeRequestedById: null, closeRequestReason: null,
      closeRequestAutoHours: null, closeRequestMessageId: null,
    },
  });
  await prisma.ticket.updateMany({
    where: { guildId: message.guildId, userId: { not: message.author.id }, status: { in: ['OPEN', 'CLAIMED'] }, ...inTicket },
    data: { lastStaffMessageAt: message.createdAt },
  });
  const ticket = await prisma.ticket.findFirst({ where: { guildId: message.guildId, ...inTicket } });
  if (ticket) publishTicketMessage(ticket, message.id, message.author.id);
}

export async function autoClaimTicketOnStaffMessage(client: Client, message: Message): Promise<void> {
  if (message.author.bot || !message.guildId || !message.member) return;
  if (!(await mayBeTicketChannel(message.channelId))) return;

  const ticket = await prisma.ticket.findFirst({
    where: {
      guildId: message.guildId,
      status: 'OPEN',
      OR: [{ channelId: message.channelId }, { threadId: message.channelId }],
    },
  });
  if (!ticket || ticket.userId === message.author.id) return;

  const guildConfig = await prisma.guild.findUnique({ where: { id: message.guildId } });
  if (!guildConfig?.ticketAutoClaimOnReply) return;
  if (!canManageTicket(message.member, guildConfig, ticket)) return;

  const staffLoad = await checkStaffTicketLoad({
    guildId: message.guildId,
    staffUserId: message.author.id,
    staffRoleIds: [...message.member.roles.cache.keys()],
    quotas: resolveTicketQuotas(guildConfig),
  });
  // BLOCK n'annule pas le message du staff, seulement la prise en charge
  // automatique : il devra fermer un de ses tickets avant de revendiquer celui-ci.
  if (staffLoad.exceeded && staffLoad.mode === 'BLOCK') return;

  const updatedTicket = await prisma.ticket.update({
    where: { id: ticket.id },
    data: { status: 'CLAIMED', claimedById: message.author.id, claimedByName: message.author.username },
  });

  if (ticket.lockUntilClaim) {
    await applyTicketLockState(client, ticket, guildConfig, false);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { lockUntilClaim: false } });
  }

  try {
    const locale = await resolveGuildLocale(message.guildId, message.guild?.preferredLocale);
    const ticketChannel = message.channel as TextChannel | ThreadChannel;
    const welcomeMessage = await findTicketWelcomeMessage(ticketChannel, ticket.id);
    if (welcomeMessage) {
      const bodyText = m.y3_ticket_body_claimed({ id: message.author.id, author: ticket.userId, reason: ticket.reason, description: ticket.description }, { locale });
      const updatedContainer = buildTicketStatusContainer(updatedTicket, bodyText, COLORS_RAW.warning, locale);

      const allowOverclaim = guildConfig.ticketAllowOverclaim ?? true;
      const overclaimPermission = guildConfig.ticketOverclaimPermission || 'ANY';
      const componentsList: ButtonBuilder[] = [];
      if (allowOverclaim && overclaimPermission !== 'NONE') {
        componentsList.push(
          new ButtonBuilder().setCustomId(`ticket:claim:${ticket.id}`).setLabel(m.y3_ticket_btn_overclaim({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('🛠️')
        );
      }
      componentsList.push(
        new ButtonBuilder().setCustomId(`ticket:info:${ticket.id}`).setLabel(m.y3_ticket_btn_member_info({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔍'),
        new ButtonBuilder().setCustomId(`ticket:macros:${ticket.id}`).setLabel(m.y3_ticket_btn_macros({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('⚡'),
        new ButtonBuilder().setCustomId(`ticket:close:${ticket.id}`).setLabel(m.y3_ticket_btn_close({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🔒')
      );

      await welcomeMessage.edit({
        components: [updatedContainer, new ActionRowBuilder<ButtonBuilder>().addComponents(componentsList)],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { users: [message.author.id, ticket.userId] },
      });
    }

    await announceTicketClaim(
      ticketChannel,
      successEmbed(m.y3_ticket_auto_claimed_title({}, { locale }), m.y3_ticket_auto_claimed_desc({ id: message.author.id }, { locale })),
      { mentionUserIds: [message.author.id] },
    );
  } catch (err) {
    logger.error('Ticket', 'Error updating welcome message after auto-claim:', err);
  }

  await logTicketEvent(client, guildConfig, 'CLAIMED', updatedTicket, message.author);
}

/**
 * Logs ticket events in the designated logs channel.
 */
export async function logTicketEvent(
  client: Client,
  guildConfig: Record<string, unknown>,
  action: 'OPENED' | 'CLAIMED' | 'CLOSED' | 'REOPENED' | 'DELETED' | 'RENAMED'
    | 'ARCHIVED' | 'UNARCHIVED' | 'LOCKED' | 'UNLOCKED' | 'TRANSFERRED',
  ticket: Record<string, unknown>,
  executor: { id: string; username?: string; tag?: string },
  transcriptLink?: string,
  /**
   * Heure reelle des faits, quand l'appelant la connait.
   *
   * Sans elle, l'embed est horodate au moment de l'ENVOI. Trois chemins
   * appellent `channel.setName()` — plafonne par Discord a deux renommages par
   * tranche de dix minutes et par salon — juste avant de journaliser, et
   * `@discordjs/rest` ne rejette pas sur un 429 : il attend la fin de la
   * fenetre. Le log part alors plusieurs minutes apres les faits, en pretendant
   * les dater.
   */
  eventAt?: Date,
): Promise<void> {
  if (ticket?.guildId && typeof ticket.guildId === 'string') {
    broadcastDashboardStateChange(ticket.guildId, 'tickets_updated');
    publishTicketLifecycle(action, ticket, executor.id);
  }

  const logChannelId = typeof guildConfig.ticketLogChannelId === 'string' ? guildConfig.ticketLogChannelId : null;
  if (!logChannelId) return;

  // Ce point couvre les dix actions de cycle de vie d'un ticket : une lecture
  // de cache manquee y faisait disparaitre le log de TOUT le module.
  // Resolu par le serveur du ticket et non par le client : l'identifiant vient
  // du dashboard sans controle d'appartenance, et `client.channels.fetch`
  // accepterait le salon d'un autre serveur ou le bot peut ecrire.
  const source = typeof ticket.guildId === 'string' ? client.guilds.cache.get(ticket.guildId) : client;
  if (!source) return;
  const logChannel = await resolveLogChannel(source, logChannelId, 'Ticket');
  if (!logChannel) return;

  const locale: BotLocale = typeof ticket.guildId === 'string' ? await ticketLocale(client, ticket.guildId) : 'fr';
  const embed = new EmbedBuilder()
    .setTimestamp(eventAt ?? undefined)
    .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });

  switch (action) {
    case 'OPENED':
      embed
        .setTitle(m.y3_ticket_log_opened_title({}, { locale }))
        .setDescription(m.y3_ticket_log_opened_desc({ channelId: String(ticket.channelId) }, { locale }))
        .setColor(COLORS.success as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_type({}, { locale }), value: String(ticket.ticketTypeLabel ?? ticket.ticketTypeId ?? m.y3_ticket_standard_ticket({}, { locale })), inline: true },
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}> (${ticket.username})`, inline: true },
          { name: m.y3_ticket_f_reason({}, { locale }), value: String(ticket.reason ?? '-'), inline: true },
          { name: m.y3_ticket_f_description({}, { locale }), value: String(ticket.description ?? '-') }
        ]);
      break;

    case 'CLAIMED':
      embed
        .setTitle(m.y3_ticket_log_claimed_title({}, { locale }))
        .setDescription(m.y3_ticket_log_claimed_desc({ channelId: String(ticket.channelId), id: executor.id }, { locale }))
        .setColor(COLORS.warning as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_staff({}, { locale }), value: `<@${executor.id}>`, inline: true }
        ]);
      break;

    case 'CLOSED':
      embed
        .setTitle(m.y3_ticket_log_closed_title({}, { locale }))
        .setDescription(m.y3_ticket_log_closed_desc({ channelId: String(ticket.channelId), id: executor.id }, { locale }))
        .setColor(COLORS.danger as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_closed_by({}, { locale }), value: `<@${executor.id}>`, inline: true }
        ]);
      break;

    case 'REOPENED':
      embed
        .setTitle(m.y3_ticket_log_reopened_title({}, { locale }))
        .setDescription(m.y3_ticket_log_reopened_desc({ channelId: String(ticket.channelId), id: executor.id }, { locale }))
        .setColor(COLORS.primary as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_reopened_by({}, { locale }), value: `<@${executor.id}>`, inline: true }
        ]);
      break;

    case 'DELETED':
      embed
        .setTitle(m.y3_ticket_log_deleted_title({}, { locale }))
        .setDescription(m.y3_ticket_log_deleted_desc({ user: String(ticket.username), id: executor.id }, { locale }))
        .setColor(0x000000)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_deleted_by({}, { locale }), value: `<@${executor.id}>`, inline: true }
        ]);

      if (transcriptLink) {
        embed.addFields([{ name: m.y3_ticket_f_public_transcript({}, { locale }), value: m.y3_ticket_view_transcript_link({ url: transcriptLink }, { locale }) }]);
      }
      break;

    case 'ARCHIVED':
      embed
        .setTitle(m.y3_ticket_log_archived_title({}, { locale }))
        .setDescription(m.y3_ticket_log_archived_desc({ user: String(ticket.username), id: executor.id }, { locale }))
        .setColor(COLORS.warning as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_archived_by({}, { locale }), value: `<@${executor.id}>`, inline: true },
        ]);
      if (transcriptLink) {
        embed.addFields([{ name: m.y3_ticket_transcript({}, { locale }), value: m.y3_ticket_view_transcript_link({ url: transcriptLink }, { locale }) }]);
      }
      break;

    case 'UNARCHIVED':
      embed
        .setTitle(m.y3_ticket_log_unarchived_title({}, { locale }))
        .setDescription(m.y3_ticket_log_unarchived_desc({ user: String(ticket.username), id: executor.id }, { locale }))
        .setColor(COLORS.primary as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_unarchived_by({}, { locale }), value: `<@${executor.id}>`, inline: true },
        ]);
      break;

    case 'LOCKED':
      embed
        .setTitle(m.y3_ticket_log_locked_title({}, { locale }))
        .setDescription(m.y3_ticket_log_locked_desc({ user: String(ticket.username), id: executor.id }, { locale }))
        .setColor(COLORS.warning as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_locked_by({}, { locale }), value: `<@${executor.id}>`, inline: true },
          { name: m.y3_ticket_f_expiry({}, { locale }), value: transcriptLink || m.y3_ticket_no_expiry({}, { locale }), inline: true },
        ]);
      break;

    case 'UNLOCKED':
      embed
        .setTitle(m.y3_ticket_log_unlocked_title({}, { locale }))
        .setDescription(m.y3_ticket_log_unlocked_desc({ user: String(ticket.username), id: executor.id }, { locale }))
        .setColor(COLORS.primary as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_unlocked_by({}, { locale }), value: `<@${executor.id}>`, inline: true },
        ]);
      break;

    case 'TRANSFERRED': {
      const locale = await resolveGuildLocale(String(ticket.guildId), 'preferredLocale' in source ? source.preferredLocale : null);
      embed
        .setTitle(m.tkx_log_title({}, { locale }))
        .setDescription(m.tkx_log_desc({ channel: `<#${ticket.channelId}>`, actor: `<@${executor.id}>` }, { locale }))
        .setColor(COLORS.primary as ColorResolvable)
        .addFields([
          { name: m.tkx_log_field_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.tkx_log_field_transfer({}, { locale }), value: transcriptLink || '-', inline: true },
        ]);
      break;
    }

    case 'RENAMED':
      embed
        .setTitle(m.y3_ticket_log_renamed_title({}, { locale }))
        .setDescription(m.y3_ticket_log_renamed_desc({ channelId: String(ticket.channelId), name: transcriptLink || m.y3_ticket_unknown({}, { locale }), id: executor.id }, { locale }))
        .setColor(COLORS.primary as ColorResolvable)
        .addFields([
          { name: m.y3_ticket_f_creator({}, { locale }), value: `<@${ticket.userId}>`, inline: true },
          { name: m.y3_ticket_f_renamed_by({}, { locale }), value: `<@${executor.id}>`, inline: true }
        ]);
      break;
  }

  try {
    await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (err) {
    logger.error('Ticket', 'Error sending to ticket log channel:', err);
  }
}

/**
 * Finds the initial welcome message of a ticket.
 */
export async function findTicketWelcomeMessage(
  channel: TextChannel | ThreadChannel,
  ticketId: string
): Promise<Message | null> {
  try {
    const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    if (!messages) return null;
    const marker = `Ticket ID: ${ticketId}`;

    return messages.find(msg => {
      if (!msg.author.bot) return false;

      for (const component of msg.components as unknown[]) {
        const c = component as { type: ComponentType; content?: string; components?: { type: ComponentType; content?: string }[] };
        if (c.type === ComponentType.TextDisplay && c.content?.includes(marker)) return true;
        if (c.type === ComponentType.Container && c.components) {
          for (const nested of c.components) {
            if (nested.type === ComponentType.TextDisplay && nested.content?.includes(marker)) return true;
          }
        }
      }
      return false;
    }) || null;
  } catch (err) {
    logger.error('Ticket', `Error finding welcome message for ticket ${ticketId}:`, err);
    return null;
  }
}

/**
 * Boutons proposés au staff sur un ticket clos. Recalculés à chaque changement
 * d'état plutôt que figés : le verrou et l'archivage se reflètent dans les
 * libellés, sinon un staff clique « Supprimer » sur un ticket protégé pour se
 * voir refuser sans avoir été prévenu.
 */
export function buildClosedTicketButtons(ticket: Ticket, locale: BotLocale = 'fr'): ButtonBuilder[] {
  const lock = resolveDeletionLock(ticket);
  const buttons: ButtonBuilder[] = [
    new ButtonBuilder().setCustomId(`ticket:reopen:${ticket.id}`).setLabel(m.y3_ticket_btn_reopen({}, { locale })).setStyle(ButtonStyle.Success).setEmoji('🔓'),
  ];

  buttons.push(ticket.status === 'ARCHIVED'
    ? new ButtonBuilder().setCustomId(`ticket:unarchive:${ticket.id}`).setLabel(m.y3_ticket_btn_unarchive({}, { locale })).setStyle(ButtonStyle.Primary).setEmoji('📤')
    : new ButtonBuilder().setCustomId(`ticket:archive:${ticket.id}`).setLabel(m.y3_ticket_btn_archive({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('📦'));

  buttons.push(
    lock.locked
      ? new ButtonBuilder().setCustomId(`ticket:unlock:${ticket.id}`).setLabel(m.y3_ticket_btn_unlock({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔓')
      : new ButtonBuilder().setCustomId(`ticket:lock:${ticket.id}`).setLabel(m.y3_ticket_btn_lock({}, { locale })).setStyle(ButtonStyle.Secondary).setEmoji('🔐'),
    // Le bouton reste visible mais inerte sous verrou : le masquer laisserait
    // croire que la suppression n'existe pas sur ce ticket.
    new ButtonBuilder().setCustomId(`ticket:delete:${ticket.id}`).setLabel(m.y3_ticket_btn_delete({}, { locale })).setStyle(ButtonStyle.Danger).setEmoji('🗑️').setDisabled(lock.locked),
  );

  return buttons;
}

/**
 * Remet à jour la barre de boutons du message de fermeture après un changement
 * d'état (verrou posé ou levé, archivage).
 *
 * Le message est retrouvé par le `customId` de son bouton de suppression :
 * c'est le seul repère stable, le salon pouvant contenir plusieurs messages du
 * bot depuis la fermeture. Un échec est silencieux - les gardes réévaluent
 * l'état à chaque clic, un bouton périmé ne fait donc rien passer en force.
 */
async function refreshClosedTicketButtons(client: Client, ticket: Ticket): Promise<void> {
  const channelId = ticket.channelId ?? ticket.threadId;
  if (!channelId) return;

  try {
    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!(channel instanceof TextChannel) && !channel?.isThread()) return;

    const messages = await (channel as TextChannel).messages.fetch({ limit: 30 }).catch(() => null);
    if (!messages) return;

    const marker = `ticket:delete:${ticket.id}`;
    const target = messages.find((msg) => msg.author.id === client.user?.id
      && msg.components.some((row) => row.type === ComponentType.ActionRow
        && row.components.some((c) => c.type === ComponentType.Button && c.customId === marker)));
    if (!target) return;

    await target.edit({
      components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buildClosedTicketButtons(ticket, await ticketLocale(client, ticket.guildId)))],
    });
  } catch (err) {
    logger.warn('Ticket', `Boutons de fermeture non rafraîchis pour ${ticket.id}: ${String(err)}`);
  }
}

export async function closeTicket(
  client: Client,
  ticketId: string,
  closedByUserId: string,
  closedByUsername: string
): Promise<Ticket | null> {
  const ticket = await prisma.ticket.findUnique({
    where: { id: ticketId }
  });
  if (!ticket || ticket.status === 'CLOSED') return ticket || null;

  const guildConfig = await prisma.guild.findUnique({
    where: { id: ticket.guildId }
  });
  if (!guildConfig) return null;
  const locale = await ticketLocale(client, ticket.guildId);

  // Conditionnelle : deux clics sur « Fermer » passent tous deux la lecture
  // ci-dessus, et chacun publierait `ticket:closed`.
  const { count } = await prisma.ticket.updateMany({
    where: { id: ticketId, status: { not: 'CLOSED' } },
    data: {
      status: 'CLOSED',
      closedById: closedByUserId,
      closedByName: closedByUsername,
      closedAt: new Date(),
      ...RESET_AUTOMATIONS,
    }
  });
  const updatedTicket = await prisma.ticket.findUnique({ where: { id: ticketId } });
  if (count === 0 || !updatedTicket) return updatedTicket;

  const channelId = ticket.channelId || ticket.threadId;
  if (channelId) {
    const channel = client.channels.cache.get(channelId) || await client.channels.fetch(channelId).catch(() => null);
    if (channel && (channel instanceof TextChannel || channel.isThread())) {
      const ticketChannel = channel as TextChannel;
      // En arriere-plan : le plafond de renommage Discord peut faire attendre des
      // minutes, et une fermeture tardive ecraserait l'embed d'une reouverture.
      void renameChannelToClosed(client, ticketChannel.id).catch(() => null);

      // Retirer les permissions d'écriture et lecture de l'opener
      try {
        if (ticketChannel.permissionOverwrites && typeof ticketChannel.permissionOverwrites.edit === 'function') {
          await ticketChannel.permissionOverwrites.edit(ticket.userId, {
            ViewChannel: false,
            SendMessages: false
          });
        }
      } catch (err) {
        logger.error('Ticket', 'Error removing opener permissions from closed channel:', err);
      }

      // Mettre à jour le container V2 du message de bienvenue s'il existe
      try {
        const welcomeMessage = await findTicketWelcomeMessage(ticketChannel, ticketId);
        if (welcomeMessage) {
          const bodyText = m.y3_ticket_body_closed({ id: closedByUserId, author: ticket.userId, reason: ticket.reason, description: ticket.description }, { locale });
          const updatedContainer = buildTicketStatusContainer(ticket, bodyText, COLORS_RAW.danger, locale);

          // Disable all button components carried over from the original message
          const disabledRows = welcomeMessage.components
            .filter((component) => component.type === ComponentType.ActionRow)
            .map((actionRow) => {
              const newRow = new ActionRowBuilder<ButtonBuilder>();
              for (const comp of actionRow.components) {
                if (comp.type === ComponentType.Button) {
                  newRow.addComponents(ButtonBuilder.from(comp).setDisabled(true));
                }
              }
              return newRow;
            })
            .filter((row: ActionRowBuilder<ButtonBuilder>) => row.components.length > 0);

          await welcomeMessage.edit({
            components: [updatedContainer, ...disabledRows],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { users: [closedByUserId, ticket.userId] },
          }).catch(() => null);
        }
      } catch (err) {
        logger.error('Ticket', 'Error updating welcome message container on close:', err);
      }

      const closeEmbed = new EmbedBuilder()
        .setTitle(m.y3_ticket_log_closed_title({}, { locale }))
        .setDescription(m.y3_ticket_close_embed_desc({ id: closedByUserId }, { locale }))
        .setColor(COLORS.danger as ColorResolvable)
        .setTimestamp();

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(...buildClosedTicketButtons(updatedTicket, locale));

      await ticketChannel.send({ embeds: [closeEmbed], components: [row], allowedMentions: { users: [closedByUserId] } }).catch(() => null);
    }
  }

  // Logger
  // `closedAt` a ete pose en base avant le renommage plafonne : c'est l'heure
  // des faits, pas celle ou le log finit par partir.
  await logTicketEvent(
    client,
    guildConfig,
    'CLOSED',
    updatedTicket,
    { id: closedByUserId, username: closedByUsername },
    undefined,
    updatedTicket.closedAt ?? undefined,
  );

  kotboEventBus.publish('ticket:closed', {
    guildId: updatedTicket.guildId,
    ticketId: updatedTicket.id,
    userId: updatedTicket.userId,
    userTag: updatedTicket.username,
    closedById: closedByUserId,
    claimedById: updatedTicket.claimedById,
    channelId: ticketGuildChannelId(updatedTicket),
    ticketTypeId: updatedTicket.ticketTypeId,
    ticketTypeLabel: updatedTicket.ticketTypeLabel,
    subject: updatedTicket.reason,
    openedAt: updatedTicket.createdAt.getTime(),
    anonymous: updatedTicket.isAnonymous,
    timestamp: Date.now(),
  });

  // Satisfaction survey
  try {
    const { sendSatisfactionSurvey } = await import('./ticketSatisfactionService.js');
    await sendSatisfactionSurvey(client, ticket.guildId, ticketId, ticket.userId, ticket.claimedById ?? undefined);
  } catch (err) {
    logger.error('Ticket', 'Erreur envoi sondage satisfaction:', err);
  }

  return updatedTicket;
}

export async function renameChannelToClosed(client: Client, channelId: string): Promise<void> {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (channel && channel instanceof TextChannel) {
    const currentName = channel.name;
    const locale = await ticketLocale(client, channel.guildId);
    const prefix = m.y3_ticket_closed_prefix({}, { locale });
    const newName = currentName.startsWith('ticket-') ? currentName.replace(/^ticket-/, `${prefix}-`) : `${prefix}-${currentName}`;
    if (newName !== currentName) {
      await channel.setName(newName, m.y3_ticket_closed_reason({}, { locale })).catch((err) => 
        logger.error('Ticket', `Error renaming channel ${channelId} to closed:`, err)
      );
    }
  }
}

export async function renameChannelToOpen(client: Client, channelId: string): Promise<void> {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (channel && channel instanceof TextChannel) {
    const currentName = channel.name;
    const newName = /^(fermé|fermer|closed)-/.test(currentName) ? currentName.replace(/^(fermé|fermer|closed)-/, 'ticket-') : `ticket-${currentName}`;
    if (newName !== currentName) {
      await channel.setName(newName, m.y3_ticket_reopened_title({}, { locale: await ticketLocale(client, channel.guildId) })).catch((err) => 
        logger.error('Ticket', `Error renaming channel ${channelId} to open:`, err)
      );
    }
  }
}

/** Droits qu'il faut au bot dans le salon pour lire le dernier message et relancer. */
const INACTIVITY_REQUIRED_PERMISSIONS = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.ReadMessageHistory,
  PermissionFlagsBits.SendMessages,
];

/** Refus Discord qui tiennent aux droits du bot : « Missing Access », « Missing Permissions ». */
const INACTIVITY_FORBIDDEN_CODES = new Set([50001, 50013]);

/**
 * Tickets dont le salon est ferme au bot, deja signales depuis le demarrage.
 *
 * Le drapeau `inactivityAlertSent` ne se pose qu'apres un envoi reussi : un
 * salon ou le bot a perdu l'acces reste donc dans la file et repasse a chaque
 * tour du cron. Sans ce registre, chaque tour remontait le meme 403 « Missing
 * Access » en erreur, pour un ticket ou il n'y a rien a reparer cote bot.
 */
const inactivityUnreachableReported = new Set<string>();

function reportInactivityUnreachable(ticketId: string, channelId: string, detail: string): void {
  if (inactivityUnreachableReported.has(ticketId)) return;
  inactivityUnreachableReported.add(ticketId);
  logger.warn(
    'Ticket',
    `Rappel d'inactivité impossible pour le ticket ${ticketId} : Kotbo n'a plus accès au salon ${channelId} (${detail}). `
    + `Il sera relancé dès que l'accès sera rendu.`,
  );
}

/**
 * Checks open tickets for inactivity and sends automated warnings if configured.
 */
export async function checkTicketInactivity(client: Client): Promise<void> {
  try {
    const guilds = await prisma.guild.findMany({
      where: { ticketInactivityEnabled: true },
      select: {
        id: true,
        ticketInactivityHours: true,
        ticketInactivityMessage: true,
        ticketInactivityCloseEnabled: true,
        ticketInactivityCloseHours: true,
      },
    });

    for (const guildConfig of guilds) {
      // La relance d'inactivité continuerait de tomber dans des tickets d'un
      // serveur qui a éteint le module.
      if (!(await isModuleEnabled(guildConfig.id, 'tickets'))) continue;

      const activeTickets = await prisma.ticket.findMany({
        where: {
          guildId: guildConfig.id,
          status: { in: ['OPEN', 'CLAIMED'] },
          channelId: { not: null },
          inactivityAlertSent: false,
          // Un ticket en pause n'est pas relancé.
          ...notPausedWhere(),
        },
      });

      const inactivityTimeMs = guildConfig.ticketInactivityHours * 60 * 60 * 1000;

      // Resolue une fois par serveur, et avec la langue declaree du serveur
      // Discord : sans elle, la cascade saute a son repli qui est l'anglais, et
      // un serveur francais reste en detection automatique recevrait une
      // relance anglaise au milieu de messages francais.
      const discordGuild = client.guilds.cache.get(guildConfig.id);
      const locale = await resolveGuildLocale(guildConfig.id, discordGuild?.preferredLocale ?? null);

      for (const ticket of activeTickets) {
        const channelId = ticket.channelId;
        if (!channelId) continue;

        const channel = await client.channels.fetch(channelId).catch(() => null);
        if (!channel || !(channel instanceof TextChannel)) continue;

        // Salon ferme au bot : la lecture du dernier message echouait sans bruit,
        // le ticket passait pour inactif depuis sa creation, et l'envoi tombait
        // sur un 403 a chaque tour. On ne tente rien tant que l'acces manque.
        const me = channel.guild?.members?.me;
        const permissions = me ? channel.permissionsFor(me) : null;
        if (permissions) {
          const missing = permissions.missing(INACTIVITY_REQUIRED_PERMISSIONS);
          if (missing.length > 0) {
            reportInactivityUnreachable(ticket.id, channelId, missing.join(', '));
            continue;
          }
        }

        const messages = await channel.messages.fetch({ limit: 1 }).catch(() => null);
        const lastMessage = messages?.first();

        let lastActivityTimestamp = ticket.createdAt.getTime();
        let shouldAlert = false;

        if (lastMessage) {
          // Si le dernier message a été envoyé par le créateur, on n'alerte pas
          if (lastMessage.author.id === ticket.userId) {
            continue;
          }
          lastActivityTimestamp = lastMessage.createdTimestamp;
        }

        if (Date.now() - lastActivityTimestamp > inactivityTimeMs) {
          shouldAlert = true;
        }

        if (shouldAlert) {
          // Formater le message d'inactivité
          const userMention = `<@${ticket.userId}>`;
          const rawMessage = guildConfig.ticketInactivityMessage?.trim()
            || ticketDefaultTexts(locale).ticketInactivityMessage;
          const formattedMessage = rawMessage.replace(/{user}/g, userMention);

          // Le drapeau ne se pose que si le rappel est reellement parti.
          //
          // Il servait auparavant de marqueur inconditionnel : l'envoi etait avale
          // par un `.catch(() => null)`, puis `inactivityAlertSent` passait a `true`
          // et le journal annoncait un succes. Un rappel refuse — permission
          // d'ecriture retiree au bot, salon supprime entre la resolution et
          // l'envoi — etait donc enregistre comme delivre, et le ticket sortait
          // definitivement de la file : la requete ci-dessus ne retient que les
          // tickets dont le drapeau est `false`.
          //
          // Le seul rearmement (`modules/tickets.module.ts`) attend un message du
          // createur — or c'est precisement ce que le rappel jamais recu ne l'a pas
          // pousse a ecrire. Le ticket restait muet des deux cotes.
          const sent = await channel
            .send({
              content: guildConfig.ticketInactivityCloseEnabled
                ? `${formattedMessage}\n${m.tkr_inactivity_notice({ hours: guildConfig.ticketInactivityCloseHours }, { locale })}`
                : formattedMessage,
            })
            .then(() => true)
            .catch((sendError: unknown) => {
              const code = (sendError as { code?: unknown } | null)?.code;
              if (typeof code === 'number' && INACTIVITY_FORBIDDEN_CODES.has(code)) {
                reportInactivityUnreachable(ticket.id, channelId, `code ${code}`);
                return false;
              }
              logger.error(
                'Ticket',
                `Rappel d'inactivité refusé pour le ticket ${ticket.id} (salon ${ticket.channelId}) :`,
                sendError,
              );
              return false;
            });

          if (sent) {
            inactivityUnreachableReported.delete(ticket.id);
            await prisma.ticket.update({
              where: { id: ticket.id },
              data: { inactivityAlertSent: true, inactivityAlertAt: new Date() },
            });

            logger.info('Ticket', `Alerte d'inactivité envoyée dans le ticket ${ticket.id} (${ticket.channelId})`);
          }
        }
      }
    }
  } catch (err) {
    logger.error('Ticket', "Erreur lors de la vérification de l'inactivité des tickets:", err);
  }
}

async function setupInteractiveTicketQuestions(
  client: Client,
  channel: User | TextChannel | ThreadChannel,
  userId: string,
  ticketType: TicketPanelTypeConfig,
  guildConfig: GuildConfig
): Promise<void> {
  // Un type qui ouvre sans formulaire ne doit rien demander non plus ici.
  const isFormEnabled = ticketType?.formEnabled !== undefined
    ? ticketType.formEnabled
    : (guildConfig?.ticketFormEnabled !== undefined ? guildConfig.ticketFormEnabled : true);
  if (isFormEnabled === false) return;

  const postFields = resolveCustomFormFields(ticketType, guildConfig).filter(
    (f) => INTERACTIVE_FIELD_STYLES.has(f.style ?? '') && typeof f.label === 'string' && f.label.trim().length > 0,
  );
  if (postFields.length === 0) return;
  const locale = await ticketLocale(client, guildConfig.id);

  // Réponses déjà données : elles décident des questions suivantes.
  const answers: Record<string, string> = {};
  for (const f of postFields) {
    if (!fieldVisible(f, answers)) continue;
    try {
      if (f.style === 'SELECT') {
        const choices = Array.isArray(f.choices) ? f.choices : [];
        if (choices.length === 0) continue;

        const select = new StringSelectMenuBuilder()
          .setCustomId(`ticket:question:select:${f.id}`)
          .setPlaceholder(f.placeholder || m.y3_ticket_q_select({}, { locale }))
          .addOptions(choices.map((c: string) => ({ label: c.substring(0, 100), value: c })));

        const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select);
        const msg = await channel.send({
          content: `<@${userId}> ❓ **${f.label}**`,
          components: [row]
        });

        const filter = (i: MessageComponentInteraction) => i.customId === `ticket:question:select:${f.id}` && i.user.id === userId;
        const collected = await msg.awaitMessageComponent({ filter, time: 300000 }).catch(() => null);

        if (collected && collected.isStringSelectMenu()) {
          const value = collected.values[0];
          if (value) answers[f.id] = value;
          await collected.update({
            content: `✅ **${f.label}** : **${value}**`,
            components: []
          });
        } else {
          await msg.edit({
            content: m.y3_ticket_q_no_answer({ label: f.label }, { locale }),
            components: []
          }).catch(() => null);
        }
      } else if (f.style === 'RADIO') {
        const choices = Array.isArray(f.choices) ? f.choices : [];
        if (choices.length === 0) continue;

        const buttons = choices.slice(0, 5).map((c: string, idx: number) => {
          return new ButtonBuilder()
            .setCustomId(`ticket:question:radio:${f.id}:${idx}`)
            .setLabel(c.substring(0, 80))
            .setStyle(ButtonStyle.Secondary);
        });

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);
        const msg = await channel.send({
          content: `<@${userId}> ❓ **${f.label}**`,
          components: [row]
        });

        const filter = (i: MessageComponentInteraction) => i.customId.startsWith(`ticket:question:radio:${f.id}:`) && i.user.id === userId;
        const collected = await msg.awaitMessageComponent({ filter, time: 300000 }).catch(() => null);

        if (collected && collected.isButton()) {
          const clickedLabel = choices[parseInt(collected.customId.split(':')[4])];
          if (clickedLabel) answers[f.id] = clickedLabel;
          await collected.update({
            content: `✅ **${f.label}** : **${clickedLabel}**`,
            components: []
          });
        } else {
          await msg.edit({
            content: m.y3_ticket_q_no_answer({ label: f.label }, { locale }),
            components: []
          }).catch(() => null);
        }
      } else if (f.style === 'FILE') {
        const msg = await channel.send({
          content: m.y3_ticket_q_file({ id: userId, label: f.label }, { locale })
        });

        const filter = (candidate: Message) => candidate.author.id === userId && candidate.attachments.size > 0;
        // Un `User` (ticket MP) n'a pas `awaitMessages` : l'appel leve, et le catch ci-dessous journalise.
        const collected = await (channel as TextChannel | ThreadChannel).awaitMessages({ filter, max: 1, time: 300000 }).catch(() => null);

        if (collected && collected.first()) {
          const firstMsg = collected.first()!;
          const attachment = firstMsg.attachments.first()!;
          await msg.edit({
            content: m.y3_ticket_q_file_received({ label: f.label, name: attachment.name, url: attachment.url }, { locale })
          });
        } else {
          await msg.edit({
            content: m.y3_ticket_q_no_file({ label: f.label }, { locale })
          }).catch(() => null);
        }
      }
    } catch (err) {
      logger.error('Ticket', 'Error rendering interactive question:', err);
    }
  }
}


// ── Salon de ticket supprime hors du bot ────────────────────────────────────

/** Ce que le journal d'audit Discord sait de l'auteur d'une suppression. */
export type AuteurSuppression = { id: string; name: string; reason: string | null } | null;

export interface EtatTicketOrphelin {
  ticket: Pick<Ticket, 'id' | 'guildId' | 'channelId' | 'status'
    | 'deletionLocked' | 'deletionLockedUntil' | 'deletionLockReason'
    | 'deletionLockedById' | 'deletionLockedByName'>;
  /** `channelId` porte par l'evenement `channel:delete` du bus interne. */
  salonSupprime: string;
  /** Resolu via `resolveExecutor(guild, AuditLogEvent.ChannelDelete, salonSupprime)`. */
  auteur: AuteurSuppression;
  /** `client.user?.id` — pour ecarter les suppressions faites par le bot. */
  botUserId: string;
  maintenant?: number;
}

export type DecisionTicketOrphelin =
  | { action: 'ignorer'; cause: 'autre-salon' | 'deja-clos' | 'suppression-du-bot' }
  | {
      action: 'marquer-orphelin';
      verrouContourne: boolean;
      donnees: { status: 'ORPHANED'; channelId: null; closedAt: Date; closedById: string | null; closedByName: string };
      journal: string;
    };

/**
 * Le salon d'un ticket a disparu : faut-il marquer le ticket orphelin ?
 *
 * Fonction pure — elle ne touche ni a la base ni a Discord, l'appelant fait
 * l'I/O. Distincte des suppressions pilotees par le bot : celles-la ecrivent
 * deja `channelId: null` avant leur `setTimeout` (suppression differee) ou
 * suppriment la ligne entiere dans la foulee (suppression immediate). Ici on
 * reagit a un salon disparu sans qu'aucun de ces chemins n'ait tourne :
 * quelqu'un l'a supprime a la main depuis Discord.
 */
export function decideOrphanedTicket(etat: EtatTicketOrphelin): DecisionTicketOrphelin {
  const { ticket, salonSupprime, auteur, botUserId, maintenant = Date.now() } = etat;

  if (ticket.channelId !== salonSupprime) return { action: 'ignorer', cause: 'autre-salon' };
  if (ticket.status !== 'OPEN' && ticket.status !== 'CLAIMED') return { action: 'ignorer', cause: 'deja-clos' };
  // Suppression pilotee par le bot (bouton, dashboard, MCP) : ces chemins
  // traitent deja `channelId` et `status` eux-memes.
  if (auteur?.id === botUserId) return { action: 'ignorer', cause: 'suppression-du-bot' };

  const lock = resolveDeletionLock(ticket);
  const auteurLisible = auteur
    ? `${auteur.name} (${auteur.id})`
    : 'auteur inconnu (journal d’audit illisible, entree non correlee, ou serveur indisponible)';
  const mentionVerrou = lock.locked
    ? ` Verrou anti-suppression contourne (pose par ${lock.byName ?? lock.byId ?? 'inconnu'}` +
      `${lock.reason ? `, motif : ${lock.reason}` : ''}) : ce verrou n'agit que sur les boutons du bot, ` +
      'pas sur une suppression faite directement depuis Discord.'
    : '';

  return {
    action: 'marquer-orphelin',
    verrouContourne: lock.locked,
    donnees: {
      status: 'ORPHANED',
      channelId: null,
      closedAt: new Date(maintenant),
      closedById: auteur?.id ?? null,
      closedByName: `Salon supprime hors du bot${lock.locked ? ' — verrou contourne' : ''} : ${auteurLisible}`,
    },
    journal: `Ticket ${ticket.id} (serveur ${ticket.guildId}) orphelin : salon ${salonSupprime} supprime par ${auteurLisible}.${mentionVerrou}`,
  };
}

/**
 * Applique la decision en base. Seule partie impure : resout l'auteur via le
 * journal d'audit Discord, puis ecrit.
 *
 * `updateMany` plutot que `update` : si la suppression du ticket par son
 * proprietaire gagne la course, la ligne n'existe deja plus et `updateMany`
 * rend `count: 0` au lieu de lever « Record not found ».
 */
export async function markTicketOrphaned(
  client: Client,
  guild: Guild | null,
  ticket: EtatTicketOrphelin['ticket'],
  salonSupprime: string,
): Promise<void> {
  const auteur = guild
    ? await resolveExecutor(guild, AuditLogEvent.ChannelDelete, salonSupprime).catch(() => null)
    : null;

  const decision = decideOrphanedTicket({ ticket, salonSupprime, auteur, botUserId: client.user?.id ?? '' });
  if (decision.action !== 'marquer-orphelin') return;

  const { count } = await prisma.ticket.updateMany({
    where: { id: ticket.id, status: { in: ['OPEN', 'CLAIMED'] }, channelId: salonSupprime },
    data: decision.donnees,
  });

  if (count > 0) logger.warn('Ticket', decision.journal);
}
