import { describe, expect, test } from 'bun:test';
import { canOpenTicketType, resolveTicketRoles, ticketAccessRoleIds } from '../../services/features/ticketRoles.js';

const config = {
  ticketStaffRoleId: 'base',
  ticketStaffRoleIds: ['base', 'base2'],
  ticketSupervisorRoleIds: ['chef'],
  ticketPingRoleIds: [],
  moderatorRoleId: 'modo',
  ticketTypes: [
    { id: 'aide' },
    { id: 'rh', staffRoleId: 'rh1', staffRoleIds: ['rh1', 'rh2'], supervisorRoleIds: ['drh'], pingRoleIds: ['rh2'], openerRoleIds: ['membre'] },
  ],
};

describe('rôles des tickets', () => {
  test('un type sans rôle suit la base du serveur et la mentionne', () => {
    const roles = resolveTicketRoles(config, { ticketTypeId: 'aide' });
    expect(roles.staff).toEqual(['base', 'base2']);
    expect(roles.supervisors).toEqual(['chef']);
    expect(roles.ping).toEqual(['base', 'base2']);
  });

  test('un type avec ses rôles remplace la base, la supervision s’ajoute', () => {
    expect(ticketAccessRoleIds(config, { ticketTypeId: 'rh' })).toEqual(['rh1', 'rh2', 'chef', 'drh', 'modo']);
    expect(resolveTicketRoles(config, { ticketTypeId: 'rh' }).ping).toEqual(['rh2']);
  });

  test('le rôle mémorisé sur le ticket reste autorisé', () => {
    expect(resolveTicketRoles(config, { ticketTypeId: 'rh', staffRoleId: 'ancien' }).staff).toContain('ancien');
  });

  test('l’ouverture se réserve à des rôles, le staff du type passe toujours', () => {
    expect(canOpenTicketType(config, 'aide', [])).toBe(true);
    expect(canOpenTicketType(config, 'rh', ['autre'])).toBe(false);
    expect(canOpenTicketType(config, 'rh', ['membre'])).toBe(true);
    expect(canOpenTicketType(config, 'rh', ['drh'])).toBe(true);
  });
});
