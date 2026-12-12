/**
 * Qui fait quoi sur un type de ticket. Réglages lus à chaque appel : un rôle
 * ajouté après coup vaut aussi pour les tickets déjà ouverts.
 */

export type TicketRoles = {
  /** Traitent le type : ses rôles, sinon les rôles staff de base du serveur. */
  staff: string[];
  /** Voient et gèrent en plus du staff : supervision du serveur et du type. */
  supervisors: string[];
  /** Mentionnés à l'ouverture : ceux du type, sinon du serveur, sinon le staff. */
  ping: string[];
  /** Seuls autorisés à ouvrir ce type. Vide = tout le monde. */
  openers: string[];
};

export type TicketRoleRef = { staffRoleId?: string | null; ticketTypeId?: string | null };

function ids(...values: unknown[]): string[] {
  return [...new Set(values.flat().filter((id): id is string => typeof id === 'string' && id.trim().length > 0))];
}

export function resolveTicketRoles(config: object | null | undefined, ticket: TicketRoleRef = {}): TicketRoles {
  const guild = (config ?? {}) as Record<string, unknown>;
  const types = Array.isArray(guild.ticketTypes) ? (guild.ticketTypes as Array<Record<string, unknown> | null>) : [];
  const type = ticket.ticketTypeId ? types.find((entry) => entry?.id === ticket.ticketTypeId) : undefined;

  const own = ids(type?.staffRoleId, type?.staffRoleIds);
  const staff = own.length ? own : ids(guild.ticketStaffRoleId, guild.ticketStaffRoleIds);
  const typePing = ids(type?.pingRoleIds);
  const guildPing = ids(guild.ticketPingRoleIds);

  return {
    // Le rôle mémorisé sur le ticket (serveur staff, ancien réglage) garde la main dessus.
    staff: ids(ticket.staffRoleId, staff),
    supervisors: ids(guild.ticketSupervisorRoleIds, type?.supervisorRoleIds),
    ping: typePing.length ? typePing : guildPing.length ? guildPing : ids(ticket.staffRoleId ?? staff),
    openers: ids(type?.openerRoleIds),
  };
}

/** Rôles à qui le salon d'un ticket est ouvert, modérateur compris. */
export function ticketAccessRoleIds(config: object | null | undefined, ticket: TicketRoleRef = {}): string[] {
  const { staff, supervisors } = resolveTicketRoles(config, ticket);
  return ids(staff, supervisors, (config as { moderatorRoleId?: unknown } | null | undefined)?.moderatorRoleId);
}

export function canOpenTicketType(config: object | null | undefined, ticketTypeId: string | null, memberRoleIds: string[]): boolean {
  const { openers, staff, supervisors } = resolveTicketRoles(config, { ticketTypeId });
  return openers.length === 0 || [...openers, ...staff, ...supervisors].some((id) => memberRoleIds.includes(id));
}

export const roleMentions = (roleIds: string[]): string | null => roleIds.map((id) => `<@&${id}>`).join(' ') || null;
