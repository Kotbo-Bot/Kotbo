import { PermissionFlagsBits, type Guild } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';
import { isModuleEnabled } from '../core/moduleGate.js';
import { loadCustomWords } from '../moderation/bannedWordsService.js';
import { getAutomodWarnWeight, registerTimeoutSanction, registerWarnSanction } from '../moderation/sanctionService.js';
import { matchServerWords } from './confessionPolicy.js';

/**
 * Sanctionne un texte contenant un mot interdit par le serveur. Renvoie `true`
 * dès que le texte est interdit, même quand le membre est exempté de sanction.
 */
export async function punishForbiddenWords(guild: Guild, authorId: string, content: string): Promise<boolean> {
  const [serverWords, automodEnabled, automod] = await Promise.all([
    loadCustomWords(guild.id),
    isModuleEnabled(guild.id, 'automod'),
    prisma.autoModConfig.findUnique({
      where: { guildId: guild.id },
      select: {
        customWordsEnabled: true,
        customWords: true,
        customWordsAllowList: true,
        customWordsAction: true,
        customWordsTimeoutSec: true,
        bypassRoles: true,
      },
    }),
  ]);
  const penalty = matchServerWords(content, serverWords, automodEnabled ? automod : null);
  if (!penalty) return false;

  try {
    const member = await guild.members.fetch(authorId);
    const exempt = member.permissions.has(PermissionFlagsBits.Administrator)
      || member.roles.cache.some((role) => automod?.bypassRoles.includes(role.id));
    if (exempt) return true;

    const { client } = guild;
    const base = {
      guildId: guild.id,
      target: { id: member.id, tag: member.user.tag },
      moderator: { id: client.user.id, tag: client.user.tag },
      reason: m.conf_sanction_reason({}, { locale: await resolveGuildLocale(guild.id, guild.preferredLocale) }),
      client,
    };
    if (penalty.type === 'TIMEOUT') await registerTimeoutSanction({ ...base, durationMs: penalty.durationMs, member });
    else await registerWarnSanction({ ...base, weight: await getAutomodWarnWeight(guild.id) });
  } catch (err) {
    logger.warn('Confession', `Sanction automatique impossible sur ${guild.id}`, err);
  }
  return true;
}
