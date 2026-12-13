/**
 * Relance des non vérifiés : les jours choisis, le rôle non vérifié est
 * mentionné dans le salon du captcha, puis le message est supprimé.
 */
import { PermissionFlagsBits, type Client } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { resolveGuildTimezone } from '../../utils/timezone.js';
import * as m from '../../lib/paraglide/messages.js';

/** Heure locale du serveur à partir de laquelle la relance du jour part. */
export const REMINDER_HOUR = 18;

/** Date du jour dans le fuseau si une relance est due maintenant, sinon null. */
export function reminderDue(now: Date, timeZone: string, days: number[], lastDate: string | null): string | null {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (date === lastDate || !days.includes(weekday) || Number(parts.hour) < REMINDER_HOUR) return null;
  return date;
}

export async function runCaptchaReminders(client: Client): Promise<void> {
  const configs = await prisma.raidProtectionConfig.findMany({
    where: { captchaEnabled: true, captchaReminderDays: { isEmpty: false }, guildId: { in: [...client.guilds.cache.keys()] } },
    select: { guildId: true, captchaChannelId: true, captchaUnverifiedRoleId: true, captchaReminderDays: true, captchaReminderLastDate: true },
  });

  for (const config of configs) {
    const { guildId, captchaChannelId, captchaUnverifiedRoleId: roleId } = config;
    const guild = client.guilds.cache.get(guildId);
    if (!guild || !captchaChannelId || !roleId) continue;

    const date = reminderDue(new Date(), await resolveGuildTimezone(guildId), config.captchaReminderDays, config.captchaReminderLastDate);
    if (!date) continue;
    // Écrit avant l'envoi : un échec ne doit pas relancer le rôle toutes les heures.
    await prisma.raidProtectionConfig.update({ where: { guildId }, data: { captchaReminderLastDate: date } });

    const role = guild.roles.cache.get(roleId);
    const channel = await guild.channels.fetch(captchaChannelId).catch(() => null);
    if (!role || !channel?.isSendable()) continue;
    const me = guild.members.me;
    if (!role.mentionable && !(me && channel.permissionsFor(me)?.has(PermissionFlagsBits.MentionEveryone))) {
      logger.warn('Captcha', `Relance sans effet sur ${guildId} : le rôle @${role.name} n'est pas mentionnable par Kotbo`);
      continue;
    }

    const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
    const sent = await channel
      .send({ content: m.rv_reminder({ role: `<@&${roleId}>` }, { locale }), allowedMentions: { roles: [roleId] } })
      .catch(() => null);
    if (sent) setTimeout(() => void sent.delete().catch(() => null), 5_000);
  }
}
