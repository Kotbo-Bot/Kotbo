/**
 * Renvoyer un membre au captcha : il perd ses rôles, repasse la vérification et
 * les retrouve à la réussite (voir `completeCaptcha`).
 */
import { PermissionFlagsBits, type GuildMember } from 'discord.js';
import { getRaidProtectionConfig } from './raidProtectionService.js';
import { startCaptchaChallenge } from './captchaService.js';
import { getActiveJail } from './jailService.js';
import { LocalizedError } from '../../utils/userFacingError.js';
import * as m from '../../lib/paraglide/messages.js';

type RoleLike = { id: string; managed: boolean };

/** Rôles à retirer puis rendre : ni @everyone, ni les rôles gérés par Discord, ni celui du captcha. */
export function rolesToHold(roles: Iterable<RoleLike>, guildId: string, unverifiedRoleId: string): string[] {
  return [...roles].filter((r) => r.id !== guildId && r.id !== unverifiedRoleId && !r.managed).map((r) => r.id);
}

export async function reverifyMember(target: GuildMember, moderator: GuildMember): Promise<void> {
  const refuse = (key: (inputs: Record<string, never>, options: { locale: 'fr' | 'en' }) => string) =>
    new LocalizedError((locale) => key({}, { locale }));

  if (target.user.bot) throw refuse(m.rv_bot);
  if (target.id === moderator.id) throw refuse(m.rv_self);

  const guild = target.guild;
  // Relu chez Discord : ses rôles vont être réécrits d'un bloc.
  const member = await guild.members.fetch({ user: target.id, force: true });
  const outranked = moderator.id !== guild.ownerId && moderator.roles.highest.comparePositionTo(member.roles.highest) <= 0;
  if (member.id === guild.ownerId || outranked) throw refuse(m.rv_hierarchy);

  const config = await getRaidProtectionConfig(guild.id);
  if (!config?.captchaEnabled || !config.captchaChannelId || !config.captchaUnverifiedRoleId) throw refuse(m.rv_not_configured);

  const unverified = guild.roles.cache.get(config.captchaUnverifiedRoleId);
  const me = guild.members.me;
  if (!me?.permissions.has(PermissionFlagsBits.ManageRoles) || !unverified?.editable || !member.manageable) throw refuse(m.rv_unmanageable);
  if (await getActiveJail(guild.id, member.id)) throw refuse(m.rv_jailed);

  await startCaptchaChallenge(member, config, {
    reverify: {
      roleIds: rolesToHold(member.roles.cache.values(), guild.id, unverified.id),
      reason: `Renvoyé au captcha par ${moderator.user.tag}`,
    },
  });
}
