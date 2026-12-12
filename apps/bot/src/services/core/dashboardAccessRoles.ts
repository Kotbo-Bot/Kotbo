import type { Guild } from 'discord.js';

type GuildRoles = Pick<Guild, 'roles'>;

/**
 * Un rôle géré par Discord (bot, intégration, booster) ne porte aucun droit sur
 * le dashboard : l'interface ne l'affiche pas, une règle posée dessus ne
 * pourrait plus être retirée, et un humain qui l'obtiendrait en hériterait.
 */
export function isManagedRole(guild: GuildRoles | null | undefined, roleId: string): boolean {
  return guild?.roles.cache.get(roleId)?.managed === true;
}

/**
 * Règles qui comptent : ni rôle de bot, ni rôle supprimé de Discord. Une règle
 * sur un rôle supprimé n'apparaît plus dans la matrice, ne peut plus être
 * retirée, et gardait la section fermée à tout le monde.
 * Sans serveur en cache, on ne sait rien : tout est gardé.
 */
export function withoutUnusableRoles<T extends { roleId: string }>(guild: GuildRoles | null | undefined, rules: T[]): T[] {
  if (!guild) return rules;
  return rules.filter((rule) => {
    const role = guild.roles.cache.get(rule.roleId);
    return !!role && !role.managed;
  });
}
