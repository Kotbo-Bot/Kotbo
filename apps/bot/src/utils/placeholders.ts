import type { Guild, GuildMember } from 'discord.js';
import { neutralizeMassMentions } from './mentions.js';

export type PlaceholderMember = Pick<GuildMember, 'id' | 'displayName'> & {
  user: Pick<GuildMember['user'], 'username'>;
};

export interface PlaceholderContext {
  guild: Guild;
  member?: PlaceholderMember;
  count?: number;
  goal?: number;
  // Pre-computed guild stats (to avoid re-fetching)
  memberCount?: number;
  botCount?: number;
  onlineCount?: number;
  voiceCount?: number;
  channelCount?: number;
  categoryCount?: number;
  boostCount?: number;
  activityCount?: number;
  roleCount?: number;
}

/** Numéro d'arrivée, noté à l'événement : pendant une vague, le total a déjà bougé quand l'accueil part. */
export const arrivalRanks = new WeakMap<object, number>();

/**
 * Membres sans les bots.
 * shortcut: seuls les bots en cache sont déduits ; un fetch des membres si un grand serveur voit un total trop haut.
 */
export function humanCount(guild: Guild, total = guild.memberCount): number {
  return total - (guild.members?.cache.filter((member) => member.user.bot).size ?? 0);
}

const PLACEHOLDER_MAP: Record<string, (ctx: PlaceholderContext) => string> = {
  // Guild-level
  '{server}': (ctx) => ctx.guild.name,
  '{serveur}': (ctx) => ctx.guild.name,
  '{memberCount}': (ctx) => String(ctx.memberCount ?? ctx.guild.memberCount),
  '{membres}': (ctx) => String(ctx.memberCount ?? ctx.guild.memberCount),
  '{members}': (ctx) => String(ctx.memberCount ?? ctx.guild.memberCount),
  '{server.human_count}': (ctx) => String(humanCount(ctx.guild, ctx.memberCount)),
  '{botCount}': (ctx) => String(ctx.botCount ?? 0),
  '{bots}': (ctx) => String(ctx.botCount ?? 0),
  '{onlineCount}': (ctx) => String(ctx.onlineCount ?? 0),
  '{online}': (ctx) => String(ctx.onlineCount ?? 0),
  '{enLigne}': (ctx) => String(ctx.onlineCount ?? 0),
  '{voiceCount}': (ctx) => String(ctx.voiceCount ?? 0),
  '{vocal}': (ctx) => String(ctx.voiceCount ?? 0),
  '{channelCount}': (ctx) => String(ctx.channelCount ?? ctx.guild.channels.cache.size),
  '{salons}': (ctx) => String(ctx.channelCount ?? ctx.guild.channels.cache.size),
  '{categoryCount}': (ctx) => String(ctx.categoryCount ?? 0),
  '{categories}': (ctx) => String(ctx.categoryCount ?? 0),
  '{boostCount}': (ctx) => String(ctx.boostCount ?? ctx.guild.premiumSubscriptionCount ?? 0),
  '{boosts}': (ctx) => String(ctx.boostCount ?? ctx.guild.premiumSubscriptionCount ?? 0),
  '{activityCount}': (ctx) => String(ctx.activityCount ?? 0),
  '{actifs}': (ctx) => String(ctx.activityCount ?? 0),
  '{roleCount}': (ctx) => String(ctx.roleCount ?? 0),

  // Stat-specific
  '{count}': (ctx) => String(ctx.count ?? 0),
  '{goal}': (ctx) => String(ctx.goal ?? 0),
  '{objectif}': (ctx) => String(ctx.goal ?? 0),
  '{membreObjectif}': (ctx) => String(ctx.goal ?? ctx.memberCount ?? ctx.guild.memberCount),

  // Member-level
  '{user}': (ctx) => ctx.member ? `<@${ctx.member.id}>` : '',
  '{utilisateur}': (ctx) => ctx.member ? `<@${ctx.member.id}>` : '',
  // Le pseudo vient du membre, pas de l'administrateur : un « @everyone » glissé
  // dedans ne doit pas notifier tout le serveur quand le gabarit est envoyé.
  '{username}': (ctx) => neutralizeMassMentions(ctx.member?.user.username ?? ''),
  '{pseudo}': (ctx) => neutralizeMassMentions(ctx.member?.user.username ?? ''),
  // Date de création du compte, rendue dans le fuseau de chaque lecteur.
  '{user.created}': (ctx) => {
    const created = (ctx.member?.user as { createdTimestamp?: number } | undefined)?.createdTimestamp;
    return created ? `<t:${Math.floor(created / 1000)}:D>` : '';
  },
  '{displayName}': (ctx) => neutralizeMassMentions(ctx.member?.displayName ?? ''),
  '{nom}': (ctx) => neutralizeMassMentions(ctx.member?.displayName ?? ''),
};

export function resolvePlaceholders(template: string, ctx: PlaceholderContext): string {
  let result = template;
  for (const [placeholder, resolver] of Object.entries(PLACEHOLDER_MAP)) {
    if (result.includes(placeholder)) {
      result = result.replaceAll(placeholder, resolver(ctx));
    }
  }
  return result;
}
