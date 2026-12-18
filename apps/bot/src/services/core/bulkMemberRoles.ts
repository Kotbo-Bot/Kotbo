/**
 * Ajout ou retrait d'un rôle à plusieurs membres d'un coup, depuis la liste
 * des membres du dashboard.
 *
 * Mêmes limites que Discord pour la personne qui agit (droit de gérer les
 * rôles, rôle placé sous le sien), plus celles du bot : un rôle administrateur
 * ne se donne pas en masse (Admin Lock le fait approuver un par un), un rôle de
 * la cellule de suivi reste au propriétaire, depuis Discord.
 */

export const BULK_ROLE_MAX_MEMBERS = 50;
const SNOWFLAKE = /^\d{17,20}$/;
/** Appels Discord menés de front : assez pour aller vite, assez peu pour ne pas buter sur le débit. */
const CONCURRENCY = 4;

export type BulkRoleAction = 'add' | 'remove';

export interface BulkRoleRequest {
  action: BulkRoleAction;
  roleId: string;
  userIds: string[];
}

export type BulkRoleError =
  | 'invalid_action'
  | 'invalid_role'
  | 'no_members'
  | 'too_many_members'
  | 'no_manage_roles'
  | 'everyone'
  | 'managed'
  | 'administrator'
  | 'cell'
  | 'above_actor'
  | 'above_bot';

export const BULK_ROLE_ERRORS: Record<BulkRoleError, string> = {
  invalid_action: 'Action invalide : ajouter ou retirer un rôle',
  invalid_role: 'Rôle invalide',
  no_members: 'Aucun membre sélectionné',
  too_many_members: `${BULK_ROLE_MAX_MEMBERS} membres au plus à la fois`,
  no_manage_roles: 'Il faut la permission Discord de gérer les rôles',
  everyone: 'Le rôle @everyone ne se donne ni ne se retire',
  managed: 'Ce rôle est géré par une intégration Discord',
  administrator: 'Ce rôle donne la permission Administrateur : il se donne membre par membre',
  cell: 'Ce rôle donne accès à la cellule de suivi : seul le propriétaire du serveur peut le donner ou le retirer, depuis Discord',
  above_actor: 'Ce rôle est placé au niveau du vôtre ou au-dessus',
  above_bot: 'Ce rôle est placé au niveau de celui du bot ou au-dessus',
};

export function parseBulkRoleRequest(body: unknown): BulkRoleRequest | { error: BulkRoleError } {
  const input = (body ?? {}) as { action?: unknown; roleId?: unknown; userIds?: unknown };
  if (input.action !== 'add' && input.action !== 'remove') return { error: 'invalid_action' };
  if (typeof input.roleId !== 'string' || !SNOWFLAKE.test(input.roleId)) return { error: 'invalid_role' };
  const userIds = Array.isArray(input.userIds)
    ? [...new Set(input.userIds.filter((id): id is string => typeof id === 'string' && SNOWFLAKE.test(id)))]
    : [];
  if (userIds.length === 0) return { error: 'no_members' };
  if (userIds.length > BULK_ROLE_MAX_MEMBERS) return { error: 'too_many_members' };
  return { action: input.action, roleId: input.roleId, userIds };
}

export interface BulkRoleFacts {
  id: string;
  isEveryone: boolean;
  managed: boolean;
  grantsAdministrator: boolean;
  position: number;
}

export interface BulkRoleActor {
  isOwner: boolean;
  canManageRoles: boolean;
  /** Position du plus haut rôle de la personne qui agit. */
  highestPosition: number;
  botHighestPosition: number;
  cellRoleIds: Set<string>;
}

export function bulkRoleRefusal(action: BulkRoleAction, role: BulkRoleFacts, actor: BulkRoleActor): BulkRoleError | null {
  if (!actor.isOwner && !actor.canManageRoles) return 'no_manage_roles';
  if (role.isEveryone) return 'everyone';
  if (role.managed) return 'managed';
  if (actor.cellRoleIds.has(role.id)) return 'cell';
  if (action === 'add' && role.grantsAdministrator) return 'administrator';
  if (!actor.isOwner && role.position >= actor.highestPosition) return 'above_actor';
  if (role.position >= actor.botHighestPosition) return 'above_bot';
  return null;
}

export interface BulkRoleResult {
  /** Rôle donné ou retiré. */
  done: number;
  /** Membre absent du serveur, ou qui avait déjà (ou n'avait pas) le rôle. */
  skipped: number;
  failed: number;
}

export interface BulkRoleDriver<M> {
  fetch: (userId: string) => Promise<M | null>;
  hasRole: (member: M) => boolean;
  apply: (member: M) => Promise<void>;
}

export async function runBulkRole<M>(action: BulkRoleAction, userIds: string[], driver: BulkRoleDriver<M>): Promise<BulkRoleResult> {
  const result: BulkRoleResult = { done: 0, skipped: 0, failed: 0 };
  const queue = [...userIds];

  async function worker(): Promise<void> {
    for (let userId = queue.shift(); userId !== undefined; userId = queue.shift()) {
      const member = await driver.fetch(userId).catch(() => null);
      if (!member || driver.hasRole(member) === (action === 'add')) {
        result.skipped += 1;
        continue;
      }
      try {
        await driver.apply(member);
        result.done += 1;
      } catch {
        result.failed += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, userIds.length) }, worker));
  return result;
}
