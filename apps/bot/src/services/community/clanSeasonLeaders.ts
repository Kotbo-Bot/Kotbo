/**
 * Chefs de clan d'une saison : leurs rôles et leur annonce dans les QG.
 */
import { EmbedBuilder, type Guild } from 'discord.js';
import { logger } from '../../utils/logger.js';
import type { BotLocale } from '../../utils/i18n.js';
import prisma from '../../utils/db.js';
import type { ClanLeaders } from './clanSeasonPolicy.js';
import * as m from '../../lib/paraglide/messages.js';

interface ClanHeadquarters {
  id: string;
  name: string;
  generalChannelId: string | null;
}

/** Publie dans le QG d'un clan, s'il en a un ; un refus de Discord n'arrête pas la clôture. */
export async function sendToClanHeadquarters(guild: Guild, clan: ClanHeadquarters, embed: EmbedBuilder): Promise<void> {
  if (!clan.generalChannelId) return;
  try {
    const channel = guild.channels.cache.get(clan.generalChannelId)
      || await guild.channels.fetch(clan.generalChannelId).catch(() => null);
    if (channel?.isTextBased()) await channel.send({ embeds: [embed] });
  } catch (err) {
    logger.warn('ClanService', `Impossible d'envoyer l'annonce de fin de saison dans le QG de ${clan.name}:`, err);
  }
}

/** Annonce à chaque clan son ou ses chefs. Un clan sans contributeur n'a personne à annoncer. */
export async function announceClanLeaders({ guild, clans, leaders, season, locale }: {
  guild: Guild;
  clans: ClanHeadquarters[];
  leaders: ReadonlyMap<string, ClanLeaders>;
  season: number;
  locale: BotLocale;
}): Promise<void> {
  for (const clan of clans) {
    const best = leaders.get(clan.id);
    if (!best || best.userIds.length === 0) continue;

    const params = {
      season,
      mentions: best.userIds.map((id) => `<@${id}>`).join(', '),
      xp: best.xp.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-US'),
    };
    await sendToClanHeadquarters(guild, clan, new EmbedBuilder()
      .setTitle(m.x3_clan_leader_title({ clan: clan.name, season }, { locale }))
      .setDescription(best.userIds.length > 1 ? m.x3_clan_leader_desc_many(params, { locale }) : m.x3_clan_leader_desc_one(params, { locale }))
      .setColor(0xF59E0B)
      .setTimestamp());
  }
}

/** Points de chaque membre sur une saison, tels que `clanSeasonResults` les attend. */
export function readSeasonContributions(guildId: string, season: number) {
  return prisma.clanMemberContribution.findMany({
    where: { guildId, season },
    select: { clanId: true, userId: true, xp: true },
  });
}

/** Retire le rôle de chef à ses porteurs, puis le donne aux chefs de la saison. */
export async function replaceLeaderRoles({ guild, clans, leaders, removeReason, addReason }: {
  guild: Guild;
  clans: Array<{ id: string; name: string; leaderRoleId: string | null }>;
  leaders: ReadonlyMap<string, ClanLeaders>;
  removeReason: string;
  addReason: (clanName: string) => string;
}): Promise<void> {
  // Tous les retraits d'abord : deux clans peuvent partager le même rôle de chef.
  for (const { leaderRoleId } of clans) {
    if (!leaderRoleId) continue;
    const role = guild.roles.cache.get(leaderRoleId) || await guild.roles.fetch(leaderRoleId).catch(() => null);
    if (!role) continue;
    await Promise.all([...role.members.values()].map((member) => member.roles.remove(leaderRoleId, removeReason).catch(() => null)));
  }

  for (const clan of clans) {
    if (!clan.leaderRoleId) continue;
    for (const userId of leaders.get(clan.id)?.userIds ?? []) {
      const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
      await member?.roles.add(clan.leaderRoleId, addReason(clan.name)).catch((err) => {
        logger.warn('ClanService', `Impossible d'attribuer le rôle de chef du clan ${clan.name} à ${member.user.tag}:`, err);
      });
    }
  }
}
