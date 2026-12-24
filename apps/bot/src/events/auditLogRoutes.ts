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
import { auditExecutor, awaitAuditEntry } from './auditFeed.js';
import { diffPermissions, formatPermissionDiff } from '../utils/logDiff.js';
import { buildLogEntityRow, logRows } from '../services/moderation/logEntityCards.js';
import { buildMemberCaseActionRow } from '../services/moderation/memberCaseService.js';

type Change = { key: string; old?: unknown; new?: unknown };

const KEY_LABELS: Record<string, string> = {
  name: 'Nom',
  description: 'Description',
  channel_id: 'Salon',
  type: 'Type',
  avatar_hash: 'Avatar',
  icon_hash: 'Icône',
  banner_hash: 'Bannière',
  splash_hash: 'Image d’invitation',
  discovery_splash_hash: 'Image de découverte',
  topic: 'Sujet',
  privacy_level: 'Confidentialité',
  status: 'Statut',
  entity_type: 'Lieu (type)',
  location: 'Lieu',
  scheduled_start_time: 'Début',
  scheduled_end_time: 'Fin',
  tags: 'Emoji associé',
  format_type: 'Format',
  available: 'Disponible',
  permissions: 'Permissions',
  enabled: 'Activée',
  event_type: 'Déclencheur',
  trigger_type: 'Type de règle',
  trigger_metadata: 'Mots et filtres',
  actions: 'Actions',
  exempt_roles: 'Rôles exemptés',
  exempt_channels: 'Salons exemptés',
  volume: 'Volume',
  emoji_id: 'Emoji',
  emoji_name: 'Emoji',
  vanity_url_code: 'Lien personnalisé',
  verification_level: 'Niveau de vérification',
  explicit_content_filter: 'Filtre de contenu',
  default_message_notifications: 'Notifications par défaut',
  afk_channel_id: 'Salon AFK',
  afk_timeout: 'Délai AFK (s)',
  system_channel_id: 'Salon système',
  rules_channel_id: 'Salon du règlement',
  public_updates_channel_id: 'Salon des mises à jour',
  safety_alerts_channel_id: 'Salon des alertes',
  widget_channel_id: 'Salon du widget',
  widget_enabled: 'Widget',
  owner_id: 'Propriétaire',
  mfa_level: 'A2F de modération',
  preferred_locale: 'Langue',
  premium_progress_bar_enabled: 'Barre de progression des boosts',
  system_channel_flags: 'Messages système',
  expire_behavior: 'À l’expiration',
  expire_grace_period: 'Délai de grâce',
  enable_emoticons: 'Emojis de l’intégration',
  user_limit: 'Limite d’utilisateurs',
};

function short(value: string, max = 200): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

function formatValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non';
  if (key === 'owner_id' && typeof value === 'string') return `<@${value}>`;
  if (key.endsWith('channel_id') && typeof value === 'string') return `<#${value}>`;
  if (key.endsWith('_hash')) return 'image';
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
export function formatAuditChanges(changes: readonly Change[], max = 1024): string | null {
  const lines: string[] = [];
  for (const change of changes) {
    const label = KEY_LABELS[change.key] ?? change.key;
    if (change.key === 'permissions' || change.key === 'allow' || change.key === 'deny') {
      const diff = formatPermissionDiff(diffPermissions(change.old as string | null, change.new as string | null), 600);
      if (diff) lines.push(`**${label}**\n${diff}`);
      continue;
    }
    const hasOld = change.old !== undefined;
    const hasNew = change.new !== undefined;
    if (hasOld && hasNew) lines.push(`**${label}** : ${formatValue(change.key, change.old)} → ${formatValue(change.key, change.new)}`);
    else if (hasNew) lines.push(`**${label}** : ${formatValue(change.key, change.new)}`);
    else if (hasOld) lines.push(`**${label}** : ~~${formatValue(change.key, change.old)}~~`);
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
  titles: { create: string; update: string; delete: string };
  noun: string;
}

const ROUTES: Partial<Record<AuditLogEvent, AuditRoute>> = {};
function route(actions: [AuditLogEvent, AuditLogEvent, AuditLogEvent], value: AuditRoute) {
  for (const action of actions) ROUTES[action] = value;
}

route([AuditLogEvent.WebhookCreate, AuditLogEvent.WebhookUpdate, AuditLogEvent.WebhookDelete], {
  logType: 'webhook_update', noun: 'Webhook',
  titles: { create: '🪝 Webhook créé', update: '🪝 Webhook modifié', delete: '🪝 Webhook supprimé' },
});
route([AuditLogEvent.IntegrationCreate, AuditLogEvent.IntegrationUpdate, AuditLogEvent.IntegrationDelete], {
  logType: 'integration_update', noun: 'Intégration',
  titles: { create: '🧩 Intégration ajoutée', update: '🧩 Intégration modifiée', delete: '🧩 Intégration retirée' },
});
route([AuditLogEvent.AutoModerationRuleCreate, AuditLogEvent.AutoModerationRuleUpdate, AuditLogEvent.AutoModerationRuleDelete], {
  logType: 'automod_rule_update', noun: 'Règle',
  titles: { create: '🛡️ Règle AutoMod créée', update: '🛡️ Règle AutoMod modifiée', delete: '🛡️ Règle AutoMod supprimée' },
});
route([AuditLogEvent.GuildScheduledEventCreate, AuditLogEvent.GuildScheduledEventUpdate, AuditLogEvent.GuildScheduledEventDelete], {
  logType: 'scheduled_event', noun: 'Événement',
  titles: { create: '📅 Événement programmé', update: '📅 Événement modifié', delete: '📅 Événement annulé' },
});
route([AuditLogEvent.StageInstanceCreate, AuditLogEvent.StageInstanceUpdate, AuditLogEvent.StageInstanceDelete], {
  logType: 'stage_update', noun: 'Conférence',
  titles: { create: '🎤 Conférence lancée', update: '🎤 Conférence modifiée', delete: '🎤 Conférence terminée' },
});
route([AuditLogEvent.EmojiCreate, AuditLogEvent.EmojiUpdate, AuditLogEvent.EmojiDelete], {
  logType: 'emoji_update', noun: 'Emoji',
  titles: { create: '😀 Emoji ajouté', update: '😀 Emoji modifié', delete: '😀 Emoji supprimé' },
});
route([AuditLogEvent.StickerCreate, AuditLogEvent.StickerUpdate, AuditLogEvent.StickerDelete], {
  logType: 'sticker_update', noun: 'Sticker',
  titles: { create: '🏷️ Sticker ajouté', update: '🏷️ Sticker modifié', delete: '🏷️ Sticker supprimé' },
});
route([AuditLogEvent.SoundboardSoundCreate, AuditLogEvent.SoundboardSoundUpdate, AuditLogEvent.SoundboardSoundDelete], {
  logType: 'soundboard_update', noun: 'Son',
  titles: { create: '🔊 Son ajouté', update: '🔊 Son modifié', delete: '🔊 Son supprimé' },
});

const COLORS = { create: 0x2a9d8f, update: 0xf4a261, delete: 0xe63946 } as const;

function kindOf(entry: GuildAuditLogsEntry): 'create' | 'update' | 'delete' {
  if (entry.actionType === 'Create') return 'create';
  if (entry.actionType === 'Delete') return 'delete';
  return 'update';
}

async function logRoutedEntry(guild: Guild, entry: GuildAuditLogsEntry, routeDef: AuditRoute): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, routeDef.logType))) return;
  const kind = kindOf(entry);
  const name = changedName(entry);
  const embed = new EmbedBuilder()
    .setColor(COLORS[kind])
    .setTitle(routeDef.titles[kind])
    .addFields({ name: routeDef.noun, value: `${name ? `**${short(name, 100)}** ` : ''}(\`${entry.targetId ?? '?'}\`)`, inline: false })
    .setTimestamp();

  const changes = formatAuditChanges(entry.changes);
  if (changes) embed.addFields({ name: kind === 'update' ? 'Modifications' : 'Détails', value: changes, inline: false });

  const channelChange = entry.changes.find((c) => c.key === 'channel_id');
  const extra = entry.extra as { channel?: { id?: string } } | null;
  const channelId = (channelChange?.new ?? channelChange?.old ?? extra?.channel?.id ?? null) as string | null;
  const emojiId = routeDef.logType === 'emoji_update' && kind !== 'delete' ? entry.targetId : null;
  if (routeDef.logType === 'sticker_update' && entry.targetId && kind !== 'delete') {
    embed.setThumbnail(`https://media.discordapp.net/stickers/${entry.targetId}.png?size=160`);
  }
  if (emojiId) embed.setThumbnail(`https://cdn.discordapp.com/emojis/${emojiId}.webp?size=96`);

  await sendLogEmbed(guild, embed, routeDef.logType, logRows(buildLogEntityRow({ channelId, emojiId })), auditExecutor(entry));
}

async function logGuildUpdate(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'server_update'))) return;
  const changes = formatAuditChanges(entry.changes);
  if (!changes) return;
  const embed = new EmbedBuilder()
    .setColor(COLORS.update)
    .setTitle('⚙️ Serveur modifié')
    .addFields({ name: 'Modifications', value: changes, inline: false })
    .setTimestamp();
  const icon = guild.iconURL({ size: 128 });
  if (icon && entry.changes.some((c) => c.key === 'icon_hash')) embed.setThumbnail(icon);
  await sendLogEmbed(guild, embed, 'server_update', undefined, auditExecutor(entry));
}

async function logPin(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'message_pin'))) return;
  const extra = entry.extra as { channel?: { id?: string }; messageId?: string } | null;
  const channelId = extra?.channel?.id ?? null;
  const pinned = entry.action === AuditLogEvent.MessagePin;
  const link = channelId && extra?.messageId ? `https://discord.com/channels/${guild.id}/${channelId}/${extra.messageId}` : null;
  const embed = new EmbedBuilder()
    .setColor(pinned ? 0x6366f1 : 0x8d99ae)
    .setTitle(pinned ? '📌 Message épinglé' : '📌 Message désépinglé')
    .addFields(
      { name: 'Salon', value: channelId ? `<#${channelId}>` : 'Inconnu', inline: true },
      { name: 'Auteur du message', value: entry.targetId ? `<@${entry.targetId}>` : 'Inconnu', inline: true },
      ...(link ? [{ name: 'Message', value: `[Aller au message](${link})`, inline: true }] : []),
    )
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'message_pin', logRows(buildLogEntityRow({ channelId })), auditExecutor(entry), [channelId]);
}

async function logPrune(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'member_prune'))) return;
  const extra = entry.extra as { removed?: number; days?: number } | null;
  const embed = new EmbedBuilder()
    .setColor(COLORS.delete)
    .setTitle('🧹 Membres inactifs purgés')
    .addFields(
      { name: 'Membres retirés', value: `${extra?.removed ?? '?'}`, inline: true },
      { name: 'Inactifs depuis', value: extra?.days ? `${extra.days} jours` : 'Inconnu', inline: true },
    )
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'member_prune', undefined, auditExecutor(entry));
}

/** Rôle géré d'un bot : Discord le crée juste après l'ajout, on lui laisse un instant. */
async function botRole(guild: Guild, botId: string): Promise<Role | null> {
  const find = () => guild.roles.cache.find((role) => role.tags?.botId === botId) ?? null;
  const now = find();
  if (now) return now;
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  return find();
}

function roleSummary(role: Role | null): string {
  if (!role) return 'Aucun rôle dédié';
  const perms = role.permissions.toArray();
  return `<@&${role.id}> (${role.name})\n${perms.length ? short(perms.join(', '), 800) : 'Aucune permission'}`;
}

async function logBotAdd(guild: Guild, entry: GuildAuditLogsEntry): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'bot_update')) || !entry.targetId) return;
  const role = await botRole(guild, entry.targetId);
  const bot = entry.target as User | null;
  const embed = new EmbedBuilder()
    .setColor(COLORS.create)
    .setTitle('🤖 Bot ajouté')
    .addFields(
      { name: 'Bot', value: `${bot?.tag ?? bot?.username ?? 'Bot'} (<@${entry.targetId}>)`, inline: false },
      { name: 'Rôle du bot', value: roleSummary(role), inline: false },
    )
    .setTimestamp();
  const avatar = bot?.displayAvatarURL?.({ size: 128 });
  if (avatar) embed.setThumbnail(avatar);
  await sendLogEmbed(guild, embed, 'bot_update', logRows(buildLogEntityRow({ roleId: role?.id })), auditExecutor(entry));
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
  const lines = real
    .sort((a, b) => b[1].to - a[1].to)
    .map(([id, move]) => `<@&${id}> : ${move.from} → ${move.to}`);
  const embed = new EmbedBuilder()
    .setColor(COLORS.update)
    .setTitle('↕️ Rôles réordonnés')
    .setDescription(short(lines.join('\n'), 4000))
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'role_reorder', logRows(real.length === 1 ? buildLogEntityRow({ roleId: real[0][0] }) : null));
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

  const title = becameSpeaker ? '🎤 Nouvel intervenant' : leftStage ? '🎤 Intervenant redevenu auditeur' : '✋ Demande de parole';
  const userId = newState.id;
  const embed = new EmbedBuilder()
    .setColor(0x6366f1)
    .setTitle(title)
    .addFields(
      { name: 'Membre', value: `<@${userId}>`, inline: true },
      { name: 'Conférence', value: `<#${channel.id}>`, inline: true },
    )
    .setTimestamp();
  await sendLogEmbed(newState.guild, embed, 'stage_update', logRows(buildMemberCaseActionRow(userId), buildLogEntityRow({ channelId: channel.id })), null, [channel.id]);
}

// ── Bots retirés ─────────────────────────────────────────────────────────────

export async function logBotRemoved(guild: Guild, bot: { id: string; tag: string; role: Role | null }): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'bot_update'))) return;
  // Expulsé par un modérateur : Discord le note ; parti seul (ou intégration retirée) : rien.
  const kick = await awaitAuditEntry(guild, AuditLogEvent.MemberKick, { targetId: bot.id });
  const embed = new EmbedBuilder()
    .setColor(COLORS.delete)
    .setTitle('🤖 Bot retiré')
    .addFields(
      { name: 'Bot', value: `${bot.tag} (<@${bot.id}>)`, inline: false },
      { name: 'Rôle du bot', value: bot.role ? `${bot.role.name} (\`${bot.role.id}\`)` : 'Aucun rôle dédié', inline: false },
    )
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'bot_update', undefined, auditExecutor(kick));
}

// ── Événements programmés : membres intéressés ───────────────────────────────

async function logEventInterest(
  guild: Guild,
  event: { id: string; name: string },
  user: User,
  interested: boolean,
): Promise<void> {
  if (!(await isLogEventEnabled(guild.id, 'scheduled_event_user'))) return;
  const embed = new EmbedBuilder()
    .setColor(interested ? COLORS.create : 0x8d99ae)
    .setTitle(interested ? '⭐ Membre intéressé par un événement' : '⭐ Membre plus intéressé')
    .addFields(
      { name: 'Membre', value: `${user.tag ?? user.username} (<@${user.id}>)`, inline: true },
      { name: 'Événement', value: `[${short(event.name, 100)}](https://discord.com/events/${guild.id}/${event.id})`, inline: true },
    )
    .setTimestamp();
  await sendLogEmbed(guild, embed, 'scheduled_event_user', [buildMemberCaseActionRow(user.id)], { tag: user.tag ?? user.username, id: user.id });
}


// ── Membres : pseudo, avatar, boost ──────────────────────────────────────────

const lone = (user: User | null | undefined, id: string) => `${user?.tag ?? user?.username ?? 'Membre'} (<@${id}>)`;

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
    const entry = await awaitAuditEntry(guild, AuditLogEvent.MemberUpdate, {
      targetId: newMember.id,
      where: (e) => e.changes.some((c) => c.key === 'nick'),
    });
    const embed = new EmbedBuilder()
      .setColor(COLORS.update)
      .setTitle('🏷️ Pseudo modifié')
      .addFields(
        { name: 'Membre', value: lone(user, newMember.id), inline: false },
        { name: 'Avant', value: oldMember.nickname ? short(oldMember.nickname, 100) : '_Aucun (nom d’utilisateur)_', inline: true },
        { name: 'Après', value: newMember.nickname ? short(newMember.nickname, 100) : '_Aucun (nom d’utilisateur)_', inline: true },
      )
      .setTimestamp();
    if (!entry) embed.addFields({ name: 'Auteur', value: 'Probablement le membre lui-même', inline: false });
    await sendLogEmbed(guild, embed, 'member_nickname', [buildMemberCaseActionRow(newMember.id)], entry ? auditExecutor(entry) : { tag: user.tag ?? user.username, id: newMember.id });
  }

  if (oldMember.avatar !== newMember.avatar && await isLogEventEnabled(guild.id, 'member_avatar')) {
    const url = newMember.avatarURL({ size: 256 });
    const embed = new EmbedBuilder()
      .setColor(COLORS.update)
      .setTitle(url ? '🖼️ Avatar de serveur modifié' : '🖼️ Avatar de serveur retiré')
      .addFields({ name: 'Membre', value: lone(user, newMember.id), inline: false })
      .setTimestamp();
    if (url) embed.setThumbnail(url);
    await sendLogEmbed(guild, embed, 'member_avatar', [buildMemberCaseActionRow(newMember.id)], { tag: user.tag ?? user.username, id: newMember.id });
  }

  const wasBoosting = !!oldMember.premiumSinceTimestamp;
  const isBoosting = !!newMember.premiumSinceTimestamp;
  if (wasBoosting !== isBoosting && await isLogEventEnabled(guild.id, 'member_boost')) {
    const embed = new EmbedBuilder()
      .setColor(isBoosting ? 0xf47fff : 0x8d99ae)
      .setTitle(isBoosting ? '🚀 Nouveau boost' : '🚀 Boost retiré')
      .addFields(
        { name: 'Membre', value: lone(user, newMember.id), inline: true },
        { name: 'Boosts du serveur', value: `${guild.premiumSubscriptionCount ?? 0} (niveau ${guild.premiumTier})`, inline: true },
      )
      .setTimestamp();
    await sendLogEmbed(guild, embed, 'member_boost', [buildMemberCaseActionRow(newMember.id)], { tag: user.tag ?? user.username, id: newMember.id });
  }
}

/** Avatar global : un log par serveur où le membre est en cache et où le type est activé. */
export async function logUserAvatar(oldUser: User, newUser: User, guilds: Iterable<Guild>): Promise<void> {
  if (oldUser.avatar === newUser.avatar) return;
  for (const guild of guilds) {
    if (!guild.members.cache.has(newUser.id) || !(await isLogEventEnabled(guild.id, 'member_avatar'))) continue;
    const url = newUser.displayAvatarURL({ size: 256 });
    const embed = new EmbedBuilder()
      .setColor(COLORS.update)
      .setTitle('🖼️ Avatar modifié')
      .addFields({ name: 'Membre', value: lone(newUser, newUser.id), inline: false })
      .setThumbnail(url)
      .setTimestamp();
    await sendLogEmbed(guild, embed, 'member_avatar', [buildMemberCaseActionRow(newUser.id)], { tag: newUser.tag ?? newUser.username, id: newUser.id });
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
  const title = kind === 'add' ? '➕ Réaction ajoutée' : kind === 'remove' ? '➖ Réaction retirée' : '🧽 Réactions retirées';
  const embed = new EmbedBuilder()
    .setColor(kind === 'add' ? COLORS.create : COLORS.delete)
    .setTitle(title)
    .addFields(
      { name: 'Emoji', value: reaction.emoji.toString(), inline: true },
      { name: 'Salon', value: `<#${reaction.message.channelId}>`, inline: true },
      { name: 'Message', value: `[Aller au message](${link})`, inline: true },
      ...(user ? [{ name: 'Membre', value: lone(user, user.id), inline: false }] : []),
    )
    .setTimestamp();
  await sendLogEmbed(
    guild, embed, 'reaction_update',
    logRows(buildLogEntityRow({ channelId: reaction.message.channelId, emojiId: reaction.emoji.id && guild.emojis.cache.has(reaction.emoji.id) ? reaction.emoji.id : null })),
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
    void logReaction({ emoji: { id: null, name: null, toString: () => 'toutes' }, message }, null, 'clear').catch(() => null);
  });

  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    void logStageSpeaker(oldState, newState).catch((error) => logger.debug('Logs', `Log de conférence : ${String(error)}`));
  });

  client.on(Events.GuildScheduledEventUserAdd, (event, user) => {
    if (!event.guild) return;
    void logEventInterest(event.guild, { id: event.id, name: event.name ?? 'Événement' }, user, true).catch(() => null);
  });
  client.on(Events.GuildScheduledEventUserRemove, (event, user) => {
    if (!event.guild) return;
    void logEventInterest(event.guild, { id: event.id, name: event.name ?? 'Événement' }, user, false).catch(() => null);
  });
}
