/**
 * Fonctions pures d'Admin Permission Lock : détection de la permission
 * ADMINISTRATOR dans un bitfield, et résolution du bypass (owner / rôles
 * sécurité). Aucune dépendance à Prisma/DB ou au client Discord - gardé
 * séparé de adminLockService.ts pour rester unitairement testable en
 * isolation (voir apps/bot/src/tests/unit/adminLockService.test.ts).
 */

import { PermissionsBitField } from 'discord.js';

export function roleGrantsAdministrator(bits: bigint): boolean {
  return new PermissionsBitField(bits).has(PermissionsBitField.Flags.Administrator);
}

type RoleWithPermissions = { permissions: { bitfield: bigint }; id?: string; guild?: { id: string } };
type GuildWithRoles = { roles: { cache: { get(id: string): RoleWithPermissions | undefined } } };

/**
 * Rôle qu'un octroi automatique (réglage, palier, boutique, workflow...) peut
 * donner : jamais l'admin, qui passe par l'Admin Lock et son approbation humaine.
 */
export function isAutoGrantableRole(role: RoleWithPermissions | null | undefined): boolean {
  if (!role) return false;
  // @everyone (même identifiant que le serveur) ne s'octroie à personne : tout le monde l'a déjà.
  if (role.id && role.id === role.guild?.id) return false;
  return !roleGrantsAdministrator(role.permissions.bitfield);
}

/** Variante par identifiant, résolue dans le cache des rôles du serveur. */
export function isAutoGrantableRoleId(guild: GuildWithRoles, roleId: string): boolean {
  return isAutoGrantableRole(guild.roles.cache.get(roleId));
}

/** Grades staff : un rôle Administrateur ne passe que si le propriétaire l'a activé (`adminLockStaffGrantAdmin`). */
export function isStaffGradeGrantable(guild: GuildWithRoles & { id?: string }, roleId: string, grantAdmin: boolean): boolean {
  if (isAutoGrantableRoleId(guild, roleId)) return true;
  return grantAdmin && roleId !== guild.id && !!guild.roles.cache.get(roleId);
}

/**
 * Un octroi est-il légitime ? Les rôles que l'exécutant vient de se donner ne
 * comptent pas : s'ajouter un rôle sécurité ne s'autorise pas soi-même.
 */
export function isTrustedGrant(p: {
  executorId: string;
  targetId: string | null;
  ownerId: string;
  executorRoleIds: string[];
  securityRoleIds: string[];
  addedRoleIds: string[];
}): boolean {
  const held = p.executorId === p.targetId ? p.executorRoleIds.filter((id) => !p.addedRoleIds.includes(id)) : p.executorRoleIds;
  return isAdminLockBypassedCore(p.executorId, p.ownerId, held, p.securityRoleIds);
}

export function isAdminLockBypassedCore(
  actorId: string,
  ownerId: string,
  actorRoleIds: string[],
  securityRoleIds: string[]
): boolean {
  if (actorId === ownerId) return true;
  return actorRoleIds.some((id) => securityRoleIds.includes(id));
}
