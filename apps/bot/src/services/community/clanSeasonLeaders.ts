/**
 * Messages de fin de saison dans les QG des clans.
 */
import { EmbedBuilder, type Guild } from 'discord.js';
import { logger } from '../../utils/logger.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

/** Meilleurs contributeurs d'un clan sur la saison : plusieurs en cas d'ex æquo. */
export interface ClanLeaders {
  userIds: string[];
  xp: number;
}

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
