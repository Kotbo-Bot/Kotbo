/**
 * Permissions Discord qui ouvrent le dashboard ou la distribution des rôles :
 * les accorder par le MCP demande l'accord d'un administrateur. Le verrou
 * Administrateur d'AutoMod, éteint par défaut, passe avant quand il est actif.
 */
import { PermissionFlagsBits, type Client } from 'discord.js';
import { CELL_ROLE_REFUSAL, cellRoleIds } from '../../services/staff/wellbeingRoles.js';
import { consumeApproval } from './staffApproval.js';
import { err, type McpToolHandler } from './toolResult.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

const ELEVATED = ['Administrator', 'ManageGuild', 'ManageRoles'] as const;

/** Permissions sensibles présentes dans `after` et absentes de `before`. */
export function gainedElevatedPermissions(before: bigint, after: bigint): string[] {
  if ((before & PermissionFlagsBits.Administrator) !== 0n) return [];
  const gained = after & ~before;
  return ELEVATED.filter((name) => (gained & PermissionFlagsBits[name]) !== 0n);
}

/** Refus à rendre tel quel, ou `null` si rien de sensible n'est accordé ou si l'accord est valide. */
export async function elevationRefusal(
  guildId: string,
  approvalId: string | undefined,
  actionName: string,
  gained: string[],
): Promise<CallToolResult | null> {
  if (gained.length === 0 || (await consumeApproval(guildId, approvalId, actionName))) return null;
  return err(
    `Cette action accorde ${gained.join(', ')} : il faut l'accord d'un administrateur. Utilise request_staff_approval (action_name ${actionName}), attends son clic, puis rappelle cet outil avec approval_id.`,
  );
}

/**
 * Réglages qui feront donner un rôle par le bot (grade, palier, boutique,
 * automatisation...) : sans cette garde, ils contourneraient l'accord demandé
 * pour l'attribuer directement.
 */
const AUTO_GRANT_TOOLS = /^(create|update)_(auto_response|season|staff_role|staff_hierarchy|workflow|welcome_menu_page|ticket_macro|quest_definition|lottery|reaction_role_menu)$|^save_(shop_offer|rpg_quest|rpg_tower_reward|rpg_fishbook_reward)$|^create_level_role_reward$|^update_(birthday_config|security_verification)$|^set_prestige_tier_role$/;
const GRANTED_ROLE_ARG = /^(role|role_id|roleId|gift_role_id|top_role_id|role_to_add|add_role_id|discord_role_id)$/;
const ROLE_GIVING_ACTIONS = new Set(['AddRole', 'AddTemporaryRole']);

/** Rôles (id ou nom) que l'appel demande au bot de distribuer. */
export function autoGrantedRoleRefs(toolName: string, args: Record<string, unknown> | undefined): string[] {
  if (!AUTO_GRANT_TOOLS.test(toolName)) return [];
  const refs: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    const node = value as Record<string, unknown>;
    // Une automatisation cite aussi des rôles pour se déclencher, les tester ou les retirer.
    if (node.kind === 'action') {
      const role = (node.values as { role?: { roleId?: unknown; template?: unknown } } | undefined)?.role;
      const ref = role?.roleId ?? role?.template;
      if (ROLE_GIVING_ACTIONS.has(String(node.action)) && typeof ref === 'string') refs.push(ref);
      return;
    }
    for (const [key, item] of Object.entries(node)) {
      if (key === 'tests' || key === 'trigger') continue;
      if (typeof item === 'string') {
        if (GRANTED_ROLE_ARG.test(key)) refs.push(item);
      } else visit(item);
    }
  };
  visit(args);
  return refs;
}

/** Raison de refuser qu'un réglage fasse donner ce rôle (id, mention ou nom), ou `null`. Un rôle inconnu passe : c'est à l'outil de le signaler. */
export async function autoGrantRoleRefusal(client: Client, guildId: string, ref: string): Promise<string | null> {
  const roles = client.guilds.cache.get(guildId)?.roles.cache;
  const wanted = ref.trim().replace(/^@/, '').toLowerCase();
  const role = roles?.get(ref.match(/\d{16,20}/)?.[0] ?? '') ?? roles?.find((r) => r.name.toLowerCase() === wanted);
  if (!role) return null;
  if ((await cellRoleIds(guildId)).has(role.id)) return CELL_ROLE_REFUSAL;
  const powers = gainedElevatedPermissions(0n, role.permissions.bitfield);
  return powers.length > 0
    ? `Le rôle ${role.name} donne ${powers.join(', ')} : un réglage qui l'attribue automatiquement se fait depuis le dashboard.`
    : null;
}

/** `refusalOf` rend la raison du refus pour un rôle, ou `null` s'il peut être distribué. */
export function withAutoGrantGuard(
  toolName: string,
  handler: McpToolHandler,
  refusalOf: (roleRef: string) => Promise<string | null>,
): McpToolHandler {
  if (!AUTO_GRANT_TOOLS.test(toolName)) return handler;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (args: any) => {
    for (const ref of autoGrantedRoleRefs(toolName, args)) {
      const refusal = await refusalOf(ref);
      if (refusal) return err(refusal);
    }
    return handler(args);
  };
}

export const APPROVAL_ID_DESCRIPTION =
  "Identifiant d'une demande request_staff_approval approuvée. Exigé seulement si l'action accorde Administrator, ManageGuild ou ManageRoles : le refus donne l'action_name à utiliser. Usage unique.";
