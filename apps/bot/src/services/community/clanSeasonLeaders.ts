/**
 * Chefs de clan d'une saison : leurs rôles et leur annonce dans les QG.
 */
import { EmbedBuilder, type Guild } from 'discord.js';
import { logger } from '../../utils/logger.js';
import type { BotLocale } from '../../utils/i18n.js';
import prisma from '../../utils/db.js';
import { fetchOrGone } from '../../utils/fetchOrGone.js';
import { clanSeasonResults, type ClanLeaders, type ClanSeasonResults, type SeasonContribution } from './clanSeasonPolicy.js';
import * as m from '../../lib/paraglide/messages.js';

interface ClanHeadquarters {
  id: string;
  name: string;
  generalChannelId: string | null;
}

/** Au-delà, une égalité générale dépasserait la taille d'un message ; l'encart nomme tout le monde. */
const MAX_PINGED_LEADERS = 50;

/**
 * Publie dans le QG d'un clan, s'il en a un, et notifie ses chefs ; un refus de Discord
 * n'arrête pas la clôture. Une mention placée dans un encart ne notifie personne.
 */
export async function sendToClanHeadquarters(guild: Guild, clan: ClanHeadquarters, embed: EmbedBuilder, leaderIds: string[] = []): Promise<void> {
  if (!clan.generalChannelId) return;
  try {
    const channel = guild.channels.cache.get(clan.generalChannelId)
      || await guild.channels.fetch(clan.generalChannelId).catch(() => null);
    const users = leaderIds.slice(0, MAX_PINGED_LEADERS);
    if (channel?.isTextBased()) {
      await channel.send({ content: users.map((id) => `<@${id}>`).join(' ') || undefined, embeds: [embed], allowedMentions: { users } });
    }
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
      .setTimestamp(), best.userIds);
  }
}

/** Points de chaque membre sur une saison, tels que `clanSeasonResults` les attend. */
export function readSeasonContributions(guildId: string, season: number) {
  return prisma.clanMemberContribution.findMany({
    where: { guildId, season },
    select: { clanId: true, userId: true, xp: true },
  });
}

/** Comptes d'une même personne : les points vont à un seul d'entre eux, parfois celui qui est parti. */
async function linkedAccounts(guildId: string, userId: string): Promise<string[]> {
  const { getAllLinkedUserIds } = await import('../moderation/altAccountService.js');
  const linked = await getAllLinkedUserIds(guildId, userId).catch(() => []);
  return [userId, ...linked.filter((id) => id !== userId)];
}

const findMember = async (guild: Guild, userId: string) => guild.members.cache.get(userId) ?? await fetchOrGone(guild.members.fetch(userId));

/** Compte à sacrer pour ce contributeur, `null` si aucun des siens n'est encore dans le clan. */
async function leadingAccount(guild: Guild, clanRoleId: string, userId: string, accountsOf: (userId: string) => Promise<string[]>): Promise<string | null> {
  // Rôle du clan supprimé : plus personne ne le porte, il ne dit donc rien de l'appartenance.
  const roleExists = guild.roles.cache.has(clanRoleId);
  try {
    for (const id of await accountsOf(userId)) {
      const member = await findMember(guild, id);
      if (member && (!roleExists || member.roles.cache.has(clanRoleId))) return id;
    }
    return null;
  } catch {
    // Une panne de Discord ne prouve pas un départ : dans le doute, la personne garde sa place.
    return userId;
  }
}

/** Résultats d'une saison dont les chefs sont encore dans leur clan. */
export async function presentSeasonResults<T extends { id: string; roleId: string }>({ guild, clans, contributions, accountsOf = (userId) => linkedAccounts(guild.id, userId) }: {
  guild: Guild;
  clans: T[];
  contributions: SeasonContribution[];
  accountsOf?: (userId: string) => Promise<string[]>;
}): Promise<ClanSeasonResults<T>> {
  // Compte à sacrer par clan et contributeur ; `null` écarte la personne de la place de chef.
  const accounts = new Map(clans.map((clan) => [clan.id, new Map<string, string | null>()]));
  const roleOf = new Map(clans.map((clan) => [clan.id, clan.roleId]));
  for (;;) {
    const results = clanSeasonResults(clans, contributions, (clanId, userId) => accounts.get(clanId)?.get(userId) !== null);
    const unchecked = [...results.leaders].flatMap(([clanId, best]) =>
      best.userIds.filter((userId) => !accounts.get(clanId)?.has(userId)).map((userId) => ({ clanId, userId })));
    if (unchecked.length === 0) {
      for (const [clanId, best] of results.leaders) best.userIds = best.userIds.map((userId) => accounts.get(clanId)?.get(userId) ?? userId);
      return results;
    }
    await Promise.all(unchecked.map(async ({ clanId, userId }) => {
      accounts.get(clanId)?.set(userId, await leadingAccount(guild, roleOf.get(clanId) ?? '', userId, accountsOf));
    }));
  }
}

/** Nom d'un contributeur, lu sur celui de ses comptes encore présent ; `null` si aucun n'est joignable. */
export async function contributorName(guild: Guild, userId: string): Promise<string | null> {
  for (const id of await linkedAccounts(guild.id, userId)) {
    const member = await findMember(guild, id).catch(() => null);
    if (member) return member.displayName;
  }
  return null;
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
