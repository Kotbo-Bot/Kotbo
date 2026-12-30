/**
 * Logs tirés du journal d'audit et des événements que `advancedLogs` ne
 * couvrait pas : webhooks, intégrations, bots, purge des inactifs, règles
 * AutoMod de Discord, événements programmés, conférences, emojis, stickers,
 * sons, épinglages, réglages du serveur, rôles réordonnés, réactions.
 *
 * Tout ce que Discord journalise arrive déjà complet par
 * `GuildAuditLogEntryCreate` : auteur, raison, avant/après. Aucun appel à
 * l'API n'est donc nécessaire. Chaque route est d'abord filtrée sur son type
 * de log : un type coupé ne coûte qu'une lecture de cache.
 */
import {
  AuditLogEvent,
  EmbedBuilder,
  Events,
  type Client,
  type Guild,
  type GuildMember,
  type GuildAuditLogsEntry,
  type Role,
  type User,
  type VoiceState,
} from 'discord.js';
import type { LogEventType } from '@kotbo/shared';
import { isLogEventEnabled, sendLogEmbed } from '../utils/logDispatch.js';
import { logger } from '../utils/logger.js';
import { plainMessage, resolveGuildLocale, type BotLocale, type PlainMessageKey } from '../utils/i18n.js';
import * as m from '../lib/paraglide/messages.js';
import { auditExecutor, awaitAuditEntry } from './auditFeed.js';
import { diffPermissions, formatPermissionDiff } from '../utils/logDiff.js';
import { buildLogEntityRow, logRows } from '../services/moderation/logEntityCards.js';
import { buildMemberCaseActionRow } from '../services/moderation/memberCaseService.js';

type Change = { key: string; old?: unknown; new?: unknown };

const KEY_LABELS: Record<string, PlainMessageKey> = {
  name: 'alog_key_name',
  description: 'alog_key_description',
  channel_id: 'alog_key_channel_id',
  type: 'alog_key_type',
  avatar_hash: 'alog_key_avatar_hash',
  icon_hash: 'alog_key_icon_hash',
  banner_hash: 'alog_key_banner_hash',
  splash_hash: 'alog_key_splash_hash',
  discovery_splash_hash: 'alog_key_discovery_splash_hash',
  topic: 'alog_key_topic',
  privacy_level: 'alog_key_privacy_level',
  status: 'alog_key_status',
  entity_type: 'alog_key_entity_type',
  location: 'alog_key_location',
  scheduled_start_time: 'alog_key_scheduled_start_time',
  scheduled_end_time: 'alog_key_scheduled_end_time',
  tags: 'alog_key_tags',
  format_type: 'alog_key_format_type',
  available: 'alog_key_available',
  permissions: 'alog_key_permissions',
  enabled: 'alog_key_enabled',
  event_type: 'alog_key_event_type',
  trigger_type: 'alog_key_trigger_type',
  trigger_metadata: 'alog_key_trigger_metadata',
  actions: 'alog_key_actions',
  exempt_roles: 'alog_key_exempt_roles',
  exempt_channels: 'alog_key_exempt_channels',
  volume: 'alog_key_volume',
  emoji_id: 'alog_key_emoji_id',
  emoji_name: 'alog_key_emoji_name',
  vanity_url_code: 'alog_key_vanity_url_code',
  verification_level: 'alog_key_verification_level',
  explicit_content_filter: 'alog_key_explicit_content_filter',
  default_message_notifications: 'alog_key_default_message_notifications',
  afk_channel_id: 'alog_key_afk_channel_id',
  afk_timeout: 'alog_key_afk_timeout',
  system_channel_id: 'alog_key_system_channel_id',
  rules_channel_id: 'alog_key_rules_channel_id',
  public_updates_channel_id: 'alog_key_public_updates_channel_id',
  safety_alerts_channel_id: 'alog_key_safety_alerts_channel_id',
  widget_channel_id: 'alog_key_widget_channel_id',
  widget_enabled: 'alog_key_widget_enabled',
  owner_id: 'alog_key_owner_id',
  mfa_level: 'alog_key_mfa_level',
  preferred_locale: 'alog_key_preferred_locale',
  premium_progress_bar_enabled: 'alog_key_premium_progress_bar_enabled',
  system_channel_flags: 'alog_key_system_channel_flags',
  expire_behavior: 'alog_key_expire_behavior',
  expire_grace_period: 'alog_key_expire_grace_period',
  enable_emoticons: 'alog_key_enable_emoticons',
  user_limit: 'alog_key_user_limit',
};

/** Langue du serveur : tous les textes d'un log la suivent. */
async function localeOf(guild: Guild): Promise<{ locale: BotLocale }> {
  return { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) };
}

function short(value: string, max = 200): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function formatValue(key: string, value: unknown, o: { locale: BotLocale }): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? m.y5_advancedLogs_yes({}, o) : m.y5_advancedLogs_no({}, o);
  if (key === 'owner_id' && typeof value === 'string') return `<@${value}>`;
  if (key.endsWith('channel_id') && typeof value === 'string') return `<#${value}>`;
  if (key.endsWith('_hash')) return m.alog_image({}, o);
  if (Array.isArray(value)) {
    if (key === 'exempt_roles') return value.map((id) => `<@&${String(id)}>`).join(', ') || '—';
    if (key === 'exempt_channels') return value.map((id) => `<#${String(id)}>`).join(', ') || '—';
    // Rôles ajoutés ou retirés ($add / $remove) : objets { id, name }.
    return short(value.map((item) => (item && typeof item === 'object' && 'name' in item ? String((item as { name: unknown }).name) : JSON.stringify(item))).join(', ')) || '—';
  }
  if (typeof value === 'object') return short(JSON.stringify(value));
  return short(String(value));
}

/**
 * Avant → après de chaque clé modifiée. Les permissions sont détaillées
 * (gagnées / perdues) plutôt que montrées en champ de bits illisible.
 */
export function formatAuditChanges(changes: readonly Change[], locale: BotLocale, max = 1024): string | null {
  const o = { locale };
  const lines: string[] = [];
  for (const change of changes) {
    const labelKey = KEY_LABELS[change.key];
    const label = labelKey ? plainMessage(labelKey)({}, o) : change.key;
    if (change.key === 'permissions' || change.key === 'allow' || change.key === 'deny') {
      const diff = formatPermissionDiff(diffPermissions(change.old as string | null, change.new as string | null), 600);
      if (diff) lines.push(`**${label}**\n${diff}`);
      continue;
    }
    const hasOld = change.old !== undefined;
    const hasNew = change.new !== undefined;
    if (hasOld && hasNew) lines.push(m.alog_change_both({ label, before: formatValue(change.key, change.old, o), after: formatValue(change.key, change.new, o) }, o));
    else if (hasNew) lines.push(m.alog_change_one({ label, value: formatValue(change.key, change.new, o) }, o));
    else if (hasOld) lines.push(m.alog_change_one({ label, value: `~~${formatValue(change.key, change.old, o)}~~` }, o));
  }
  if (lines.length === 0) return null;
  const text = lines.join('\n');
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function changedName(entry: GuildAuditLogsEntry): string | null {
  const change = entry.changes.find((c) => c.key === 'name');
  const fromChange = (change?.new ?? change?.old) as string | undefined;
  const target = entry.target as { name?: string | null } | null;
  return fromChange ?? target?.name ?? null;
}

interface AuditRoute {
  logType: LogEventType;
  titles: { create: PlainMessageKey; update: PlainMessageKey; delete: PlainMessageKey };
  noun: PlainMessageKey;
}

const ROUTES: Partial<Record<AuditLogEvent, AuditRoute>> = {};
function route(actions: [AuditLogEvent, AuditLogEvent, AuditLogEvent], value: AuditRoute) {
  for (const action of actions) ROUTES[action] = value;
}

route([AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate, AuditLogEvent.WebhookDelete], {
  logType: 'webhook_update', noun: 'alog_webhook_update_noun',
  titles: { create: 'alog_webhook_update_create', update: 'alog_webhook_update_update', delete: 'alog_webhook_update_delete' },
});
route([AuditLogEvent.IntegrationCreate, AuditLogEvent.IntegrationUpdate, AuditLogEvent.IntegrationDelete], {
  logType: 'integration_update', noun: 'alog_integration_update_noun',
  titles: { create: 'alog_integration_update_create', update: 'alog_integration_update_update', delete: 'alog_integration_update_delete' },
});
route([AuditLogEvent.AutoModerationRuleCreate, AuditLogEvent.AutoModerationRuleUpdate, AuditLogEvent.AutoModerationRuleDelete], {
  logType: 'automod_rule_update', noun: 'alog_automod_rule_update_noun',
  titles: { create: 'alog_automod_rule_update_create', update: 'alog_automod_rule_update_update', delete: 'alog_automod_rule_update_delete' },
});
route([AuditLogEvent.GuildScheduledEventCreate, AuditLogEvent.GuildScheduledEventUpdate, AuditLogEvent.GuildScheduledEventDelete], {
  logType: 'scheduled_event', noun: 'alog_scheduled_event_noun',
  titles: { create: 'alog_scheduled_event_create', update: 'alog_scheduled_event_update', delete: 'alog_scheduled_event_delete' },
});
route([AuditLogEvent.StageInstanceCreate, AuditLogEvent.StageInstanceUpdate, AuditLogEvent.StageInstanceDelete], {
  logType: 'stage_update', noun: 'alog_stage_update_noun',
  titles: { create: 'alog_stage_update_create', update: 'alog_stage_update_update', delete: 'alog_stage_update_delete' },
});
route([AuditLogEvent.EmojiCreate, AuditLogEvent.EmojiUpdate, AuditLogEvent.EmojiDelete], {
  logType: 'emoji_update', noun: 'alog_emoji_update_noun',
  titles: { create: 'alog_emoji_update_create', update: 'alog_emoji_update_update', delete: 'alog_emoji_update_delete' },
});
route([AuditLogEvent.StickerCreate, AuditLogEvent.StickerUpdate, AuditLogEvent.StickerDelete], {
  logType: 'sticker_update', noun: 'alog_sticker_update_noun',
  titles: { create: 'alog_sticker_update_create', update: 'alog_sticker_update_update', delete: 'alog_sticker_update_delete' },
});
route([AuditLogEvent.SoundboardSoundCreate, AuditLogEvent.SoundboardSoundUpdate, AuditLogEvent.SoundboardSoundDelete], {
  logType: 'soundboard_update', noun: 'alog_soundboard_update_noun',
  titles: { create: 'alog_soundboard_update_create', update: 'alog_soundboard_update_update', delete: 'alog_soundboard_update_delete' },
});

const COLORS = { create: 0x2a9d8f, update: 0xf4a261, delete: 0xe63946 } as const;

function kindOf(entry: GuildAuditLogsEntry): 'create' | 'update' | 'delete' {
  if (entry.actionType === 'Create') return 'create';
  if (entry.actionType === 'Delete') return 'delete';
  return 'update';
}

async function logRoutedEntry(guild: Guild, entry: GuildAuditLogsEntry, routeDef: AuditRoute): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, routeDef.logType))) return;
  const o = await localeOf(guild);
  const kind = kindOf(entry);
  const name = changedName(entry);
  const embed = new EmbedBuilder()
    .setColor(COLORS[kind])
    .setTitle(plainMessage(routeDef.titles[kind])({}, o))
    .addFields({ name: plainMessage(routeDef.noun)({}, o), value: `${name ? `**${short(name, 100)}** ` : ''}(\`${entry.targetId ?? '?'}\`)`, inline: false })
    .setTimestamp();

  const changes = formatAuditChanges(entry.changes, o.locale);
  if (changes) embed.addFields({ name: kind === 'update' ? m.log_voicecfg_field_changes({}, o) : m.y5_advancedLogs_details({}, o), value: changes, inline: false });

  const channelChange = entry.changes.find((c) => c.key === 'channel_id');
  const extra = entry.extra as { channel?: { id?: string } } | null;
  const channelId = (channelChange?.new ?? channelChange?.old ?? extra?.channel?.id ?? null) as string | null;
  const emojiId = routeDef.logType === 'emoji_update' && kind !== 'delete' ? entry.targetId : null;
  if (routeDef.logType === 'sticker_update' && entry.targetId && kind !== 'delete') {
    embed.setThumbnail(`https://media.discordapp.net/stickers/${entry.targetId}.png?size=160`);
  }
  if (emojiId) embed.setThumbnail(`https://cdn.discordapp.com/emojis/${emojiId}.webp?size=96`);

  await sendLogEmbed(guild, embed, routeDef.logType, logRows(buildLogEntityRow({ channelId, emojiId }, o.locale)), auditExecutor(entry, o.locale));
}

async function logGuildUpdate(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'server_update'))) return;
  const o = await localeOf(guild);
  const changes = formatAuditChanges(entry.changes, o.locale);
  if (!changes) return;
  const embed = new EmbedBuilder()
    .setColor(COLORS.update)
    .setTitle(m.alog_server_updated({}, o))
    .addFields({ name: m.log_voicecfg_field_changes({}, o), value: changes, inline: false })
    .setTimestamp();
  const icon = guild.iconURL({ size: 128 });
  if (icon && entry.changes.some((c) => c.key === 'icon_hash')) embed.setThumbnail(icon);
  await sendLogEmbed(guild, embed, 'server_update', undefined, auditExecutor(entry, o.locale));
}

async function logPin(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'message_pin'))) return;
  const o = await localeOf(guild);
  const extra = entry.extra as { channel?: { id?: string }; messageId?: string } | null;
  const channelId = extra?.channel?.id ?? null;
  const pinned = entry.action === AuditLogEvent.MessagePin;
  const link = channelId && extra?.messageId ? `https://discord.com/channels/${guild.id}/${channelId}/${extra.messageId}` : null;
  const embed = new EmbedBuilder()
    .setColor(pinned ? 0x6366f1 : 0x8d99ae)
    .setTitle(pinned ? m.alog_pinned({}, o) : m.alog_unpinned({}, o))
    .addFields(
      { name: m.y5_advancedLogs_channel({}, o), value: channelId ? `<#${channelId}>` : m.y5_advancedLogs_unknown({}, o), inline: true },
      { name: m.alog_message_author({}, o), value: entry.targetId ? `<@${entry.targetId}>` : m.y5_advancedLogs_unknown({}, o), inline: true },
      ...(link ? [{ name: m.alog_message({}, o), value: `[${m.alog_jump({}, o)}](${link})`, inline: true }] : []),
    )
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'message_pin', logRows(buildLogEntityRow({ channelId }, o.locale)), auditExecutor(entry, o.locale), [channelId]);
}

async function logPrune(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'member_prune'))) return;
  const o = await localeOf(guild);
  const extra = entry.extra as { removed?: number; days?: number } | null;
  const embed = new EmbedBuilder()
    .setColor(COLORS.delete)
    .setTitle(m.alog_prune_title({}, o))
    .addFields(
      { name: m.alog_prune_removed({}, o), value: `${extra?.removed ?? '?'}`, inline: true },
      { name: m.alog_prune_days({}, o), value: extra?.days ? m.y5_advancedLogs_days({ count: extra.days }, o) : m.y5_advancedLogs_unknown({}, o), inline: true },
    )
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'member_prune', undefined, auditExecutor(entry, o.locale));
}

/** Rôle géré d'un bot : Discord le crée juste après l'ajout, on lui laisse un instant. */
async function botRole(guild: Guild, botId: string): Promise<Role | null> {
  const find = () => guild.roles.cache.find((role) => role.tags?.botId === botId) ?? null;
  const now = find();
  if (now) return now;
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  return find();
}

function roleSummary(role: Role | null, o: { locale: BotLocale }): string {
  if (!role) return m.alog_no_bot_role({}, o);
  const perms = role.permissions.toArray();
  return `<@&${role.id}> (${role.name})\n${perms.length ? short(perms.join(', '), 800) : m.alog_no_permission({}, o)}`;
}

async function logBotAdd(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'bot_update')) || !entry.targetId) return;
  const o = await localeOf(guild);
  const role = await botRole(guild, entry.targetId);
  const bot = entry.target as User | null;
  const embed = new EmbedBuilder()
    .setColor(COLORS.create)
    .setTitle(m.alog_bot_added({}, o))
    .addFields(
      { name: 'Bot', value: `${bot?.tag ?? bot?.username ?? 'Bot'} (<@${entry.targetId}>)`, inline: false },
      { name: m.alog_bot_role({}, o), value: roleSummary(role, o), inline: false },
    )
    .setTimestamp();
  const avatar = bot?.displayAvatarURL?.({ size: 128 });
  if (avatar) embed.setThumbnail(avatar);
  await sendLogEmbed(guild, embed, 'bot_update', logRows(buildLogEntityRow({ roleId: role?.id }, o.locale)), auditExecutor(entry, o.locale));
}

/**
 * Tout ce qui passe par le journal d'audit. Appelé pour chaque entrée reçue ;
 * ce qui n'a pas de route ici est ignoré (géré ailleurs ou sans log).
 */
export async function routeAuditLogEntry(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  const routeDef = ROUTES[entry.action];
  if (routeDef) return logRoutedEntry(guild, entry, routeDef);
  switch (entry.action) {
    case AuditLogEvent.GuildUpdate: return logGuildUpdate(guild, entry);
    case AuditLogEvent.MessagePin:
    case AuditLogEvent.MessageUnpin: return logPin(guild, entry);
    case AuditLogEvent.MemberPrune: return logPrune(guild, entry);
    case AuditLogEvent.BotAdd: return logBotAdd(guild, entry);
    default: return undefined;
  }
}

// ── Rôles réordonnés ─────────────────────────────────────────────────────────
// Discord n'écrit rien au journal d'audit et envoie un événement par rôle
// déplacé : on regroupe la rafale d'un serveur en un seul log.

const REORDER_QUIET_MS = 1_500;
type RoleMove = { name: string; from: number; to: number };
const reorderBatches = new Map<string, { guild: Guild; moves: Map<string, RoleMove>; timer?: ReturnType<typeof setTimeout> }>();

/**
 * Créer ou supprimer un rôle décale d'un cran tous ceux du dessus : ce n'est
 * pas un réordonnancement. Un vrai déplacement, lui, fait monter un rôle et
 * descendre les autres : les écarts ne sont jamais tous égaux à ±1.
 */
export function isShiftOnly(moves: RoleMove[]): boolean {
  const deltas = new Set(moves.map((move) => move.to - move.from));
  return deltas.size === 1 && Math.abs([...deltas][0]) === 1;
}

export function queueRoleReorder(oldRole: Role, newRole: Role): void {
  if (oldRole.rawPosition === newRole.rawPosition) return;
  const guild = newRole.guild;
  const batch = reorderBatches.get(guild.id) ?? { guild, moves: new Map<string, RoleMove>() };
  clearTimeout(batch.timer);
  const previous = batch.moves.get(newRole.id);
  batch.moves.set(newRole.id, { name: newRole.name, from: previous?.from ?? oldRole.rawPosition, to: newRole.rawPosition });
  batch.timer = setTimeout(() => {
    reorderBatches.delete(guild.id);
    void flushRoleReorder(batch.guild, [...batch.moves.entries()]).catch((error) => {
      logger.warn('Logs', `Log de réordonnancement impossible sur ${guild.id}: ${String(error)}`);
    });
  }, REORDER_QUIET_MS);
  reorderBatches.set(guild.id, batch);
}

async function flushRoleReorder(guild: Guild, moves: Array<[string, RoleMove]>): Promise<void> {
  const real = moves.filter(([, move]) => move.from !== move.to);
  if (real.length === 0 || isShiftOnly(real.map(([, move]) => move))) return;
  if (!(await isLogEventEnabled(guild.id, 'role_reorder'))) return;
  const o = await localeOf(guild);
  const lines = real
    .sort((a, b) => b[1].to - a[1].to)
    .map(([id, move]) => `<@&${id}>${o.locale === 'fr' ? ' ' : ''}: ${move.from} → ${move.to}`);
  const embed = new EmbedBuilder()
    .setColor(COLORS.update)
    .setTitle(m.alog_roles_reordered({}, o))
    .setDescription(short(lines.join('\n'), 4000))
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'role_reorder', logRows(real.length === 1 ? buildLogEntityRow({ roleId: real[0][0] }, o.locale) : null));
}

// ── Conférences : intervenants ───────────────────────────────────────────────

export async function logStageSpeaker(oldState: VoiceState, newState: VoiceState): Promise<void> {
  const channel = newState.channel ?? oldState.channel;
  if (!channel?.isVoiceBased() || channel.type !== 13 /* ChannelType.GuildStageVoice */) return;
  if (oldState.channelId !== newState.channelId) return;

  const becameSpeaker = oldState.suppress && !newState.suppress;
  const leftStage = !oldState.suppress && newState.suppress;
  const askedToSpeak = !oldState.requestToSpeakTimestamp && !!newState.requestToSpeakTimestamp;
  if (!becameSpeaker && !leftStage && !askedToSpeak) return;
  if (!(await isLogEventEnabled(newState.guild.id, 'stage_update'))) return;

  const o = await localeOf(newState.guild);
  const title = becameSpeaker ? m.alog_stage_speaker({}, o) : leftStage ? m.alog_stage_listener({}, o) : m.alog_stage_request({}, o);
  const userId = newState.id;
  const embed = new EmbedBuilder()
    .setColor(0x6366f1)
    .setTitle(title)
    .addFields(
      { name: m.y5_advancedLogs_member({}, o), value: `<@${userId}>`, inline: true },
      { name: m.alog_stage_update_noun({}, o), value: `<#${channel.id}>`, inline: true },
    )
    .setTimestamp();
  await sendLogEmbed(newState.guild, embed, 'stage_update', logRows(buildMemberCaseActionRow(userId, o.locale), buildLogEntityRow({ channelId: channel.id }, o.locale)), null, [channel.id]);
}

// ── Bots retirés ─────────────────────────────────────────────────────────────

export async function logBotRemoved(guild: Guild, bot: { id: string; tag: string; role: Role | null }): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'bot_update'))) return;
  const o = await localeOf(guild);
  // Expulsé par un modérateur : Discord le note ; parti seul (ou intégration retirée) : rien.
  const kick = await awaitAuditEntry(guild, AuditLogEvent.MemberKick, { targetId: bot.id });
  const embed = new EmbedBuilder()
    .setColor(COLORS.delete)
    .setTitle(m.alog_bot_removed({}, o))
    .addFields(
      { name: 'Bot', value: `${bot.tag} (<@${bot.id}>)`, inline: false },
      { name: m.alog_bot_role({}, o), value: bot.role ? `${bot.role.name} (\`${bot.role.id}\`)` : m.alog_no_bot_role({}, o), inline: false },
    )
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'bot_update', undefined, auditExecutor(kick, o.locale));
}

// ── Événements programmés : membres intéressés ───────────────────────────────

async function logEventInterest(
  guild: Guild,
  event: { id: string; name: string | null },
  user: User,
  interested: boolean,
): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'scheduled_event_user'))) return;
  const o = await localeOf(guild);
  const embed = new EmbedBuilder()
    .setColor(interested ? COLORS.create : 0x8d99ae)
    .setTitle(interested ? m.alog_interested({}, o) : m.alog_not_interested({}, o))
    .addFields(
      { name: m.y5_advancedLogs_member({}, o), value: `${user.tag ?? user.username} (<@${user.id}>)`, inline: true },
      { name: m.alog_scheduled_event_noun({}, o), value: `[${short(event.name ?? m.alog_scheduled_event_noun({}, o), 100)}](https://discord.com/events/${guild.id}/${event.id})`, inline: true },
    )
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'scheduled_event_user', [buildMemberCaseActionRow(user.id, o.locale)], { tag: user.tag ?? user.username, id: user.id });
}


// ── Membres : pseudo, avatar, boost ──────────────────────────────────────────

const lone = (user: User | null | undefined, id: string, o: { locale: BotLocale }) => `${user?.tag ?? user?.username ?? m.y5_advancedLogs_member({}, o)} (<@${id}>)`;

/**
 * Pseudo, avatar de serveur et boost se lisent tous dans `GuildMemberUpdate`.
 * Le journal d'audit n'est lu que pour le pseudo (qui l'a changé) et seulement
 * si le type est activé ; un changement fait par le membre lui-même n'y figure
 * pas, d'où la mention « probablement le membre ».
 */
export async function logMemberUpdate(oldMember: GuildMember, newMember: GuildMember): Promise<void> {
  const guild = newMember.guild;
  const user = newMember.user;

  if (oldMember.nickname !== newMember.nickname && await isLogEventEnabled(guild.id, 'member_nickname')) {
    const o = await localeOf(guild);
    const entry = await awaitAuditEntry(guild, AuditLogEvent.MemberUpdate, {
      targetId: newMember.id,
      where: (e) => e.changes.some((c) => c.key === 'nick'),
    });
    const embed = new EmbedBuilder()
      .setColor(COLORS.update)
      .setTitle(m.alog_nick_updated({}, o))
      .addFields(
        { name: m.y5_advancedLogs_member({}, o), value: lone(user, newMember.id, o), inline: false },
        { name: m.y5_advancedLogs_before({}, o), value: oldMember.nickname ? short(oldMember.nickname, 100) : m.alog_nick_none({}, o), inline: true },
        { name: m.y5_advancedLogs_after({}, o), value: newMember.nickname ? short(newMember.nickname, 100) : m.alog_nick_none({}, o), inline: true },
      )
      .setTimestamp();
    if (!entry) embed.addFields({ name: m.y5_advancedLogs_author({}, o), value: m.alog_nick_self({}, o), inline: false });
    await sendLogEmbed(guild, embed, 'member_nickname', [buildMemberCaseActionRow(newMember.id, o.locale)], entry ? auditExecutor(entry, o.locale) : { tag: user.tag ?? user.username, id: newMember.id });
  }

  if (oldMember.avatar !== newMember.avatar && await isLogEventEnabled(guild.id, 'member_avatar')) {
    const o = await localeOf(guild);
    const url = newMember.avatarURL({ size: 256 });
    const embed = new EmbedBuilder()
      .setColor(COLORS.update)
      .setTitle(url ? m.alog_guild_avatar_updated({}, o) : m.alog_guild_avatar_removed({}, o))
      .addFields({ name: m.y5_advancedLogs_member({}, o), value: lone(user, newMember.id, o), inline: false })
      .setTimestamp();
    if (url) embed.setThumbnail(url);
    await sendLogEmbed(guild, embed, 'member_avatar', [buildMemberCaseActionRow(newMember.id, o.locale)], { tag: user.tag ?? user.username, id: newMember.id });
  }

  const wasBoosting = !!oldMember.premiumSinceTimestamp;
  const isBoosting = !!newMember.premiumSinceTimestamp;
  if (wasBoosting !== isBoosting && await isLogEventEnabled(guild.id, 'member_boost')) {
    const o = await localeOf(guild);
    const embed = new EmbedBuilder()
      .setColor(isBoosting ? 0xf47fff : 0x8d99ae)
      .setTitle(isBoosting ? m.alog_boost_new({}, o) : m.alog_boost_removed({}, o))
      .addFields(
        { name: m.y5_advancedLogs_member({}, o), value: lone(user, newMember.id, o), inline: true },
        { name: m.alog_boost_total({}, o), value: m.alog_boost_value({ count: guild.premiumSubscriptionCount ?? 0, tier: guild.premiumTier }, o), inline: true },
      )
      .setTimestamp();
    await sendLogEmbed(guild, embed, 'member_boost', [buildMemberCaseActionRow(newMember.id, o.locale)], { tag: user.tag ?? user.username, id: newMember.id });
  }
}

/** Avatar global : un log par serveur où le membre est en cache et où le type est activé. */
export async function logUserAvatar(oldUser: User, newUser: User, guilds: Iterable<Guild>): Promise<void> {
  if (oldUser.avatar === newUser.avatar) return;
  for (const guild of guilds) {
    if (!guild.members.cache.has(newUser.id) || !(await isLogEventEnabled(guild.id, 'member_avatar'))) continue;
    const o = await localeOf(guild);
    const url = newUser.displayAvatarURL({ size: 256 });
    const embed = new EmbedBuilder()
      .setColor(COLORS.update)
      .setTitle(m.alog_avatar_updated({}, o))
      .addFields({ name: m.y5_advancedLogs_member({}, o), value: lone(newUser, newUser.id, o), inline: false })
      .setThumbnail(url)
      .setTimestamp();
    await sendLogEmbed(guild, embed, 'member_avatar', [buildMemberCaseActionRow(newUser.id, o.locale)], { tag: newUser.tag ?? newUser.username, id: newUser.id });
  }
}

// ── Réactions (coupées par défaut) ───────────────────────────────────────────

export async function logReaction(
  reaction: { emoji: { id: string | null; name: string | null; toString(): string }; message: { id: string; channelId: string; guildId: string | null; guild?: Guild | null } },
  user: User | null,
  kind: 'add' | 'remove' | 'clear',
): Promise<void> {
  const guild = reaction.message.guild;
  if (!guild || user?.bot) return;
  if (!(await isLogEventEnabled(guild.id, 'reaction_update'))) return;
  const link = `https://discord.com/channels/${guild.id}/${reaction.message.channelId}/${reaction.message.id}`;
  const o = await localeOf(guild);
  const title = kind === 'add' ? m.alog_reaction_added({}, o) : kind === 'remove' ? m.alog_reaction_removed({}, o) : m.alog_reactions_cleared({}, o);
  const embed = new EmbedBuilder()
    .setColor(kind === 'add' ? COLORS.create : COLORS.delete)
    .setTitle(title)
    .addFields(
      { name: 'Emoji', value: kind === 'clear' ? m.alog_all_reactions({}, o) : reaction.emoji.toString(), inline: true },
      { name: m.y5_advancedLogs_channel({}, o), value: `<#${reaction.message.channelId}>`, inline: true },
      { name: m.alog_message({}, o), value: `[${m.alog_jump({}, o)}](${link})`, inline: true },
      ...(user ? [{ name: m.y5_advancedLogs_member({}, o), value: lone(user, user.id, o), inline: false }] : []),
    )
    .setTimestamp();
  await sendLogEmbed(
    guild, embed, 'reaction_update',
    logRows(buildLogEntityRow({ channelId: reaction.message.channelId, emojiId: reaction.emoji.id && guild.emojis.cache.has(reaction.emoji.id) ? reaction.emoji.id : null }, o.locale)),
    user ? { tag: user.tag ?? user.username, id: user.id } : null,
    [reaction.message.channelId],
  );
}

export function registerAuditLogRoutes(client: Client): void {
  client.on(Events.GuildRoleUpdate, (oldRole, newRole) => queueRoleReorder(oldRole, newRole));
  client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
    if (oldMember.partial) return;
    void logMemberUpdate(oldMember, newMember).catch((error) => logger.debug('Logs', `Log de membre : ${String(error)}`));
  });
  client.on(Events.UserUpdate, (oldUser, newUser) => {
    if (oldUser.partial) return;
    void logUserAvatar(oldUser, newUser, client.guilds.cache.values()).catch((error) => logger.debug('Logs', `Log d'avatar : ${String(error)}`));
  });

  client.on(Events.MessageReactionAdd, (reaction, user) => {
    void logReaction(reaction, user.partial ? null : user, 'add').catch(() => null);
  });
  client.on(Events.MessageReactionRemove, (reaction, user) => {
    void logReaction(reaction, user.partial ? null : user, 'remove').catch(() => null);
  });
  client.on(Events.MessageReactionRemoveAll, (message) => {
    void logReaction({ emoji: { id: null, name: null, toString: () => '' }, message }, null, 'clear').catch(() => null);
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    void logStageSpeaker(oldState, newState).catch((error) => logger.debug('Logs', `Log de conférence : ${String(error)}`));
  });

  client.on(Events.GuildScheduledEventUserAdd, (event, user) => {
    if (!event.guild) return;
    void logEventInterest(event.guild, { id: event.id, name: event.name ?? null }, user, true).catch(() => null);
  });
  client.on(Events.GuildScheduledEventUserRemove, (event, user) => {
    if (!event.guild) return;
    void logEventInterest(event.guild, { id: event.id, name: event.name ?? null }, user, false).catch(() => null);
  });
}
