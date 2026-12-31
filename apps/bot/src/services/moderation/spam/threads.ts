/**
 * spam/threads.ts - Anti-spam des fils et posts de forum.
 *
 * Règle à seuil fixe, indépendante du score : ni le moteur ni son mode
 * observation ne la concernent, elle a son propre interrupteur. Exemptions et
 * journal sont ceux de l'anti-spam.
 */

import {
  DiscordAPIError,
  EmbedBuilder,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  type AnyThreadChannel,
  type TextChannel,
} from 'discord.js';
import * as m from '../../../lib/paraglide/messages.js';
import { isChannelExempt } from '../../../utils/channelExemption.js';
import { COLORS, truncate } from '../../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import { resolveEventLogChannel } from '../../../utils/logDispatch.js';
import { logger } from '../../../utils/logger.js';
import { mirrorModlogToStaffServer } from '../../staff/staffServerService.js';
import { applyAutoSanction, autoSanctionLabel, normalizeAutoSanction } from '../autoSanction.js';
import { getSpamConfig } from './config.js';
import { isThreadBlocked, trackThread } from './threadWindow.js';

async function deleteThread(thread: AnyThreadChannel, locale: BotLocale): Promise<string | null> {
  const o = { locale };
  const me = thread.guild.members.me;
  if (me && thread.parent && !thread.parent.permissionsFor(me).has(PermissionFlagsBits.ManageThreads)) {
    return m.threadspam_fail_permission({}, o);
  }
  try {
    await thread.delete(m.threadspam_reason({}, o));
    return null;
  } catch (err) {
    const code = err instanceof DiscordAPIError ? err.code : null;
    if (code === RESTJSONErrorCodes.UnknownChannel) return m.threadspam_fail_gone({}, o);
    if (code === RESTJSONErrorCodes.MissingPermissions || code === RESTJSONErrorCodes.MissingAccess) {
      return m.threadspam_fail_permission({}, o);
    }
    logger.warn('ThreadSpam', `Fil ${thread.id} non supprimé: ${String(err)}`);
    return m.threadspam_fail_other({ code: String(code ?? '?') }, o);
  }
}

export async function handleThreadSpam(thread: AnyThreadChannel): Promise<void> {
  const { guild, ownerId, client } = thread;
  // Les fils ouverts par Kotbo (auto-thread, tickets, panneaux, accueil) ont un bot pour auteur.
  if (!ownerId || ownerId === client.user.id || ownerId === guild.ownerId) return;

  const config = await getSpamConfig(guild.id);
  if (!config?.threadSpamEnabled) return;
  if (isChannelExempt(thread, config.bypassChannelIds)) return;

  const key = `${guild.id}:${ownerId}`;
  const member = await guild.members.fetch(ownerId).catch(() => null);
  // Membre déjà parti (banni par la rafale) : ses fils restants sont quand même supprimés.
  if (!member && !isThreadBlocked(key, Date.now())) return;
  if (member) {
    if (member.user.bot) return;
    if (member.roles.cache.some((r) => config.bypassRoleIds.includes(r.id))) return;
    if (member.permissions.has(PermissionFlagsBits.ManageMessages)) return;
    const permissions = thread.parent?.permissionsFor(member) ?? member.permissions;
    if (permissions.has(PermissionFlagsBits.ManageThreads)) return;
  }

  const { burst, items } = trackThread(key, thread, config.threadSpamLimit, Date.now());
  if (items.length === 0) return;

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const o = { locale };
  const results = await Promise.all(items.map(async (item) => ({ item, failure: await deleteThread(item, locale) })));
  const deleted = results.filter((r) => !r.failure).map((r) => `• ${r.item.name}`);
  const failed = results.filter((r) => r.failure).map((r) => `• <#${r.item.id}> ${r.item.name} : ${r.failure}`);

  let sanction: string = m.threadspam_delete_only({}, o);
  const action = normalizeAutoSanction(config.threadSpamAction, 'DELETE');
  const user = member?.user ?? (await client.users.fetch(ownerId).catch(() => null));
  if (burst && action !== 'DELETE' && user) {
    // La durée anti-spam ne vaut que pour le timeout : ban et quarantaine restent permanents.
    const durationMin = action === 'TIMEOUT' ? config.timeoutMinutes : null;
    const result = await applyAutoSanction({
      client,
      guild,
      user,
      member,
      action,
      durationMin,
      reason: m.threadspam_reason({}, o),
    });
    const label = autoSanctionLabel(result.applied, durationMin);
    sanction = result.done ? label : m.threadspam_sanction_failed({ sanction: label }, o);
  }

  const channel = await resolveEventLogChannel(guild, 'automod_spam', 'AntiSpam', {
    moduleChannelId: config.alertChannelId,
  });
  if (!channel) return;

  const embed = new EmbedBuilder()
    .setColor(failed.length > 0 ? COLORS.danger : COLORS.warning)
    .setTitle(burst ? m.threadspam_log_title({}, o) : m.threadspam_log_title_followup({}, o))
    .addFields({ name: m.x8_spam_field_member({}, o), value: `<@${ownerId}> (\`${ownerId}\`)`, inline: true })
    .setTimestamp();
  if (burst) embed.addFields({ name: m.x8_spam_field_action({}, o), value: sanction, inline: true });
  if (deleted.length > 0) {
    embed.addFields({ name: m.threadspam_log_deleted({ count: deleted.length }, o), value: truncate(deleted.join('\n'), 1000) });
  }
  if (failed.length > 0) {
    embed.addFields({ name: m.threadspam_log_failed({ count: failed.length }, o), value: truncate(failed.join('\n'), 1000) });
  }

  await (channel as TextChannel).send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
  await mirrorModlogToStaffServer(client, guild.id, embed).catch(() => null);
}
