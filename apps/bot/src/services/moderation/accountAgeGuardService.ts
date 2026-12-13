import { EmbedBuilder, PermissionFlagsBits, type GuildMember } from 'discord.js';
import type { RaidProtectionConfig } from '@prisma/client';
import { logger } from '../../utils/logger.js';
import { COLORS } from '../../utils/embeds.js';
import { notifyJoinBlocked } from '../notifications/notifyService.js';
import { registerBanSanction, registerJailSanction, registerKickSanction } from './sanctionService.js';
import { isJailConfigured } from './jailService.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const DAY_MS = 24 * 60 * 60 * 1000;

// JAIL : quarantaine jusqu'à l'âge requis ; TEMPBAN : banni jusqu'à cette date.
type GuardAction = 'ALERT' | 'KICK' | 'BAN' | 'JAIL' | 'TEMPBAN';
const GUARD_ACTIONS: GuardAction[] = ['ALERT', 'KICK', 'BAN', 'JAIL', 'TEMPBAN'];

export function computeAccountAgeCutoff(value: number, unit: string, now = new Date()): Date {
  if (unit === 'MONTHS') {
    // setMonth seul déborde : le 31 mars moins un mois donnerait le 3 mars.
    const cutoff = new Date(now);
    const day = cutoff.getUTCDate();
    cutoff.setUTCDate(1);
    cutoff.setUTCMonth(cutoff.getUTCMonth() - value);
    const lastDay = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate();
    cutoff.setUTCDate(Math.min(day, lastDay));
    return cutoff;
  }
  return new Date(now.getTime() - value * DAY_MS);
}

/** Date à laquelle un compte créé à `createdAt` atteint l'âge requis. */
export function accountAgeReachedAt(createdAt: number, value: number, unit: string): Date {
  if (unit === 'MONTHS') {
    const reached = new Date(createdAt);
    const day = reached.getUTCDate();
    reached.setUTCDate(1);
    reached.setUTCMonth(reached.getUTCMonth() + value);
    const lastDay = new Date(Date.UTC(reached.getUTCFullYear(), reached.getUTCMonth() + 1, 0)).getUTCDate();
    reached.setUTCDate(Math.min(day, lastDay));
    return reached;
  }
  return new Date(createdAt + value * DAY_MS);
}

function daysLabel(count: number, locale: BotLocale): string {
  return count > 1 ? m.y5_accountAgeGuardService_day_many({ count }, { locale }) : m.y5_accountAgeGuardService_day_one({ count }, { locale });
}

function thresholdLabel(value: number, unit: string, locale: BotLocale): string {
  if (unit === 'MONTHS') return m.y5_accountAgeGuardService_months({ count: value }, { locale });
  return daysLabel(value, locale);
}

function formatAge(ms: number, locale: BotLocale): string {
  const hours = Math.floor(ms / (60 * 60 * 1000));
  if (hours < 24) return `${Math.max(hours, 0)} h`;
  const days = Math.floor(ms / DAY_MS);
  return daysLabel(days, locale);
}

/**
 * Refoule les comptes Discord créés trop récemment. Retourne true quand le membre
 * a été expulsé ou banni, pour que la suite du parcours d'arrivée soit ignorée.
 */
export async function handleJoinAccountAgeGuard(member: GuildMember, config: RaidProtectionConfig): Promise<boolean> {
  if (!config.accountAgeGuardEnabled || config.accountAgeMinValue <= 0) return false;
  if (member.user.bot) return false;
  if ((config.accountAgeWhitelist ?? []).includes(member.id)) return false;

  const cutoff = computeAccountAgeCutoff(config.accountAgeMinValue, config.accountAgeMinUnit);
  if (member.user.createdTimestamp <= cutoff.getTime()) return false;

  const guild = member.guild;
  const me = guild.members.me;
  const requested: GuardAction = GUARD_ACTIONS.includes(config.accountAgeAction as GuardAction)
    ? (config.accountAgeAction as GuardAction)
    : 'ALERT';
  const reachedAt = accountAgeReachedAt(member.user.createdTimestamp, config.accountAgeMinValue, config.accountAgeMinUnit);

  // Sans la permission, on retombe sur l'alerte plutôt que d'échouer en silence.
  // Sans rôle Jail, la quarantaine devient un bannissement jusqu'à la même date.
  let action: GuardAction = requested;
  if (action === 'JAIL' && (!(await isJailConfigured(guild)) || !member.manageable)) action = 'TEMPBAN';
  if ((action === 'BAN' || action === 'TEMPBAN') && (!me?.permissions.has(PermissionFlagsBits.BanMembers) || !member.bannable)) action = 'ALERT';
  if (action === 'KICK' && (!me?.permissions.has(PermissionFlagsBits.KickMembers) || !member.kickable)) action = 'ALERT';

  const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
  const threshold = thresholdLabel(config.accountAgeMinValue, config.accountAgeMinUnit, locale);
  const reason = m.y5_accountAgeGuardService_reason({ threshold }, { locale });
  const target = { id: member.id, tag: member.user.tag };
  const moderator = { id: member.client.user.id, tag: member.client.user.tag };

  // isSync coupe la synchronisation vers les comptes liés et les autres serveurs :
  // sans ça, bannir un double compte déclaré de bonne foi bannirait aussi le compte
  // principal. Il coupe aussi le MP au staff par sanction, qui inonderait pendant
  // un raid ; le salon d'alerte ci-dessous en tient lieu.
  try {
    if (action === 'JAIL' || action === 'TEMPBAN') {
      const when = `<t:${Math.floor(reachedAt.getTime() / 1000)}:F>`;
      await notifyJoinBlocked(
        guild.id,
        member.id,
        (action === 'TEMPBAN' ? m.y5_accountAgeGuardService_join_tempban : m.y5_accountAgeGuardService_join_jail)({ message: config.accountAgeMessage, server: guild.name, when }, { locale }),
      );
    } else if (action !== 'ALERT') {
      await notifyJoinBlocked(guild.id, member.id, config.accountAgeMessage);
    }

    if (action === 'JAIL') {
      await registerJailSanction({
        guildId: guild.id,
        target,
        moderator,
        reason,
        durationMs: Math.max(60_000, reachedAt.getTime() - Date.now()),
        member,
        source: 'ACCOUNT_AGE',
      });
    } else if (action === 'TEMPBAN') {
      await member.ban({ reason });
      await registerBanSanction({ guildId: guild.id, target, moderator, reason, isSync: true, temporaryDurationMs: Math.max(60_000, reachedAt.getTime() - Date.now()) }).catch(() => null);
    } else if (action === 'BAN') {
      await member.ban({ reason });
      await registerBanSanction({ guildId: guild.id, target, moderator, reason, isSync: true }).catch(() => null);
    } else if (action === 'KICK') {
      await member.kick(reason);
      await registerKickSanction({ guildId: guild.id, target, moderator, reason, isSync: true }).catch(() => null);
    }
  } catch (err) {
    logger.error('AccountAgeGuard', `Action ${action} impossible pour ${member.id} sur ${guild.id}`, err);
    action = 'ALERT';
  }

  await sendAccountAgeAlert(member, config, requested, action, threshold, locale);
  return action !== 'ALERT';
}

async function sendAccountAgeAlert(
  member: GuildMember,
  config: RaidProtectionConfig,
  requested: GuardAction,
  applied: GuardAction,
  threshold: string,
  locale: BotLocale
): Promise<void> {
  if (!config.accountAgeAlertChannelId) return;
  const channel = await member.guild.channels.fetch(config.accountAgeAlertChannelId).catch(() => null);
  if (!channel?.isSendable()) return;

  const o = { locale };
  const actionLabel: Record<GuardAction, string> = {
    ALERT: m.y5_accountAgeGuardService_action_alert({}, o),
    KICK: m.y5_accountAgeGuardService_action_kick({}, o),
    BAN: m.y5_accountAgeGuardService_action_ban({}, o),
    JAIL: m.y5_accountAgeGuardService_action_jail({}, o),
    TEMPBAN: m.y5_accountAgeGuardService_action_tempban({}, o),
  };
  const createdAt = Math.floor(member.user.createdTimestamp / 1000);

  const embed = new EmbedBuilder()
    .setColor(applied === 'ALERT' ? COLORS.warning : COLORS.danger)
    .setTitle(m.y5_accountAgeGuardService_alert_title({}, o))
    .setDescription(m.y5_accountAgeGuardService_alert_desc({ user: member.id, tag: member.user.tag, threshold }, o))
    .addFields(
      { name: m.y5_accountAgeGuardService_field_created({}, o), value: `<t:${createdAt}:R> (${formatAge(Date.now() - member.user.createdTimestamp, locale)})`, inline: true },
      { name: m.y5_accountAgeGuardService_field_action({}, o), value: actionLabel[applied], inline: true },
    )
    .setFooter({ text: m.y5_accountAgeGuardService_footer_id({ id: member.id }, o) })
    .setTimestamp();

  if (requested !== applied) {
    embed.addFields({
      name: m.y5_accountAgeGuardService_field_warning({}, o),
      value: m.y5_accountAgeGuardService_not_applied({ action: actionLabel[requested] }, o),
    });
  }

  await channel.send({ embeds: [embed] }).catch(() => null);
}
