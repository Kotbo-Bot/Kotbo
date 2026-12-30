/**
 * Salon d'alerte de la cellule de suivi, fermé au MCP.
 *
 * Il garde la trace des accès aux dossiers (accès d'urgence, consultations).
 * Une clé capable de le lire, de vider ses messages ou de changer ses
 * permissions lirait ou effacerait ce qui surveille la cellule. La garde se
 * pose sur tous les outils à la fois : un argument de salon ou de fil qui le
 * désigne fait refuser l'appel, quel que soit l'outil, y compris ceux à venir.
 */
import { err, type McpToolHandler } from './toolResult.js';

export interface ChannelRef {
  id: string;
  name: string | null;
}

/** `channel`, `channel_id`, `channel_ids`, `log_channel_id`, `allowed_channels`, `thread`... mais pas `channel_type`. */
const CHANNEL_ARG = /(channel|thread)s?(_ids?)?$/;

export function channelArgValues(args: Record<string, unknown>): string[] {
  return Object.entries(args ?? {}).flatMap(([key, value]) =>
    (Array.isArray(value) ? value : [value]).flatMap((item) => {
      if (item && typeof item === 'object') return channelArgValues(item as Record<string, unknown>);
      return CHANNEL_ARG.test(key) && typeof item === 'string' && item.trim() !== '' ? [item] : [];
    }),
  );
}

const bareName = (raw: string) => raw.trim().replace(/^#/, '').toLowerCase();
const channelIdOf = (raw: string) => raw.trim().match(/^<#(\d+)>$/)?.[1] ?? raw.trim();

/**
 * Même lecture que les outils : id, mention `<#id>`, nom avec ou sans `#`, puis
 * morceau de nom. Un salon qui porte exactement le nom demandé l'emporte.
 */
export function refersToChannel(raw: string, target: ChannelRef, otherNames: ReadonlySet<string> = new Set()): boolean {
  if (channelIdOf(raw) === target.id) return true;
  if (!target.name) return false;
  const name = bareName(raw);
  const targetName = target.name.toLowerCase();
  return name === targetName || (targetName.includes(name) && !otherNames.has(name));
}

export type AlertChannel = ChannelRef & {
  /** Noms, en minuscules, des autres salons textuels du serveur. */
  otherNames?: ReadonlySet<string>;
};

export function withWellbeingChannelGuard(
  handler: McpToolHandler,
  loadAlertChannel: () => Promise<AlertChannel | null>,
  parentIdOf: (channelId: string) => Promise<string | null> = async () => null,
): McpToolHandler {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (args: any) => {
    const values = channelArgValues(args);
    if (values.length > 0) {
      const alert = await loadAlertChannel();
      if (alert) {
        for (const value of values) {
          const id = channelIdOf(value);
          const inside = /^\d{16,20}$/.test(id) && (await parentIdOf(id)) === alert.id;
          if (inside || refersToChannel(value, alert, alert.otherNames)) {
            return err("Ce salon est celui des alertes de la cellule de suivi : il n'est pas accessible par le MCP ni par l'API. Si tu en visais un autre, donne son nom exact ou son ID.");
          }
        }
      }
    }
    return handler(args);
  };
}

export interface RoleRef {
  id: string;
  name: string | null;
}

/** Outils qui changent un rôle lui-même. L'attribuer est refusé dans les outils concernés. */
const ROLE_EDIT_TOOLS = new Set(['update_role', 'delete_role', 'update_role_permissions', 'reorder_roles']);

export function refersToCellRole(args: Record<string, unknown>, cellRoles: RoleRef[]): boolean {
  return Object.entries(args ?? {}).some(([key, value]) =>
    (Array.isArray(value) ? value : [value]).some((item) => {
      if (item && typeof item === 'object') return refersToCellRole(item as Record<string, unknown>, cellRoles);
      return key === 'role' && typeof item === 'string'
        && cellRoles.some((role) => role.id === item || role.name?.toLowerCase() === item.toLowerCase());
    }),
  );
}

/** Modifier ou supprimer un rôle de la cellule reviendrait à en régler les accès. */
export function withCellRoleGuard(
  toolName: string,
  handler: McpToolHandler,
  loadCellRoles: () => Promise<RoleRef[]>,
): McpToolHandler {
  if (!ROLE_EDIT_TOOLS.has(toolName)) return handler;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (args: any) => {
    if (refersToCellRole(args, await loadCellRoles())) {
      return err('Ce rôle donne accès à la cellule de suivi : il ne se modifie que depuis Discord.');
    }
    return handler(args);
  };
}
