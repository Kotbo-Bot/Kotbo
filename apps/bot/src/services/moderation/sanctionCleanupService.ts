import { AuditLogEvent, ChannelType, PermissionFlagsBits, type Guild } from 'discord.js';
import { logger } from '../../utils/logger.js';
import { markInviteAsDeleted } from '../analytics/inviteService.js';
import { getRaidProtectionConfig } from './raidProtectionService.js';

/** Sanctions qui peuvent déclencher un nettoyage automatique. */
export const CLEANUP_SANCTION_TYPES = ['BAN', 'TEMP_BAN', 'SOFTBAN', 'KICK', 'JAIL', 'TIMEOUT'] as const;
export type CleanupSanctionType = (typeof CLEANUP_SANCTION_TYPES)[number];

const MESSAGE_WINDOW_MS = 24 * 3600 * 1000;
const MAX_SWEPT_CHANNELS = 60;

/** Garde les seules valeurs connues : le réglage vient d'un tableau libre en base. */
export function sanitizeCleanupTypes(types: readonly string[]): CleanupSanctionType[] {
  return CLEANUP_SANCTION_TYPES.filter((type) => types.includes(type));
}

/** Supprime les invitations créées par un membre ; renvoie combien l'ont été. */
export async function deleteMemberInvites(guild: Guild, userId: string): Promise<number> {
  const invites = await guild.invites.fetch().catch(() => null);
  if (!invites) return 0;
  let deleted = 0;
  for (const invite of invites.values()) {
    if (invite.inviterId !== userId) continue;
    const ok = await invite.delete('Kotbo : nettoyage après sanction').then(() => true).catch(() => false);
    if (!ok) continue;
    deleted += 1;
    await markInviteAsDeleted(invite.code).catch(() => null);
  }
  return deleted;
}

/**
 * Supprime les messages des dernières 24 h d'un membre.
 * shortcut: balaie les 100 derniers messages de chaque salon (60 salons max), pas tout l'historique.
 */
export async function deleteRecentMessages(guild: Guild, userId: string): Promise<number> {
  const me = guild.members.me;
  if (!me) return 0;
  const since = Date.now() - MESSAGE_WINDOW_MS;
  const channels = guild.channels.cache
    .filter((c) => (c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement || c.type === ChannelType.GuildVoice)
      && c.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageMessages]))
    .first(MAX_SWEPT_CHANNELS);
  let deleted = 0;
  for (const channel of channels) {
    if (!channel.isTextBased()) continue;
    const recent = await channel.messages.fetch({ limit: 100 }).catch(() => null);
    const mine = recent?.filter((msg) => msg.author.id === userId && msg.createdTimestamp >= since);
    if (!mine?.size) continue;
    const done = await channel.bulkDelete(mine, true).then((r) => r.size).catch(() => 0);
    deleted += done;
  }
  return deleted;
}

export type CleanupResult = { invites: number; messages: number };

/**
 * Nettoyage après une sanction. `forceInvites` : option explicite du modérateur
 * (delete-invites), appliquée même si le réglage du serveur ne la prévoit pas.
 */
export async function runSanctionCleanup(
  guild: Guild,
  userId: string,
  type: CleanupSanctionType,
  opts: { forceInvites?: boolean } = {},
): Promise<CleanupResult> {
  const config = await getRaidProtectionConfig(guild.id);
  const auto = sanitizeCleanupTypes(config?.sanctionCleanupTypes ?? []).includes(type);
  const result: CleanupResult = { invites: 0, messages: 0 };
  try {
    if (opts.forceInvites || (auto && config?.sanctionCleanupInvites)) result.invites = await deleteMemberInvites(guild, userId);
    if (auto && config?.sanctionCleanupMessages) result.messages = await deleteRecentMessages(guild, userId);
  } catch (err) {
    logger.warn('SanctionCleanup', `Nettoyage incomplet pour ${userId} (${guild.id}): ${String(err)}`);
  }
  if (result.invites || result.messages) {
    logger.info('SanctionCleanup', `${type} ${userId} (${guild.id}) : ${result.invites} invitation(s), ${result.messages} message(s) supprimés`);
  }
  return result;
}

/**
 * Ban ou expulsion faits directement depuis Discord : l'entrée du journal
 * d'audit dit qui l'a fait. Les sanctions de Kotbo ont déjà fait leur nettoyage.
 */
export async function cleanupAfterDiscordAction(guild: Guild, userId: string, kind: 'BAN' | 'KICK'): Promise<void> {
  const config = await getRaidProtectionConfig(guild.id);
  if (!sanitizeCleanupTypes(config?.sanctionCleanupTypes ?? []).includes(kind)) return;
  if (!guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) return;
  // L'entrée d'audit arrive un instant après l'événement.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const logs = await guild.fetchAuditLogs({ type: kind === 'BAN' ? AuditLogEvent.MemberBanAdd : AuditLogEvent.MemberKick, limit: 5 }).catch(() => null);
  const entry = logs?.entries.find((e) => e.targetId === userId && Date.now() - e.createdTimestamp < 15_000);
  if (!entry || entry.executorId === guild.client.user.id) return;
  await runSanctionCleanup(guild, userId, kind);
}
