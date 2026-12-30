/** Outils MCP Listes de suivi, Tutorat, Logs et Vérification de sécurité. */
import { expect, test } from 'bun:test';
import { registerDoingListTools } from '../../api/mcp/tools/doing-lists.js';
import { registerSecurityVerificationTools } from '../../api/mcp/tools/security-verification.js';
import { registerServerLogTools } from '../../api/mcp/tools/server-logs.js';
import { registerTutoringTools } from '../../api/mcp/tools/tutoring.js';
import { mcpDashboardTools, MEMBRE, OWNER, SALON } from '../helpers/mcpDashboardTools.js';

test('une carte se confie à la fiche staff du membre, sinon refus', async () => {
  const { tool, calls } = mcpDashboardTools(registerDoingListTools, { 'GET doing-lists/assignees': { members: [{ id: 's1', userId: MEMBRE }] } });
  await tool('update_doing_list_item', { list_id: 'l', item_id: 'i', assignee: MEMBRE });
  expect(calls.at(-1)).toEqual({ route: 'PATCH doing-lists/l/items/i', body: { assigneeId: 's1' } });
  expect((await tool('update_doing_list_item', { list_id: 'l', item_id: 'i', assignee: OWNER })).isError).toBe(true);
});

test("aucun outil du tutorat ne donne de rôle, d'accès ni de décision", async () => {
  const { tool, calls, permissions } = mcpDashboardTools(registerTutoringTools);
  expect(Object.keys(permissions).sort()).toEqual(['create_tutoring_objective', 'create_tutoring_report', 'get_tutoring', 'update_tutoring_settings']);
  await tool('create_tutoring_objective', { title: 'Accueil', grantRoleIds: ['1'], grantDashboardSection: 'tickets' });
  expect(calls).toEqual([{ route: 'POST tutoring/items', body: { title: 'Accueil' } }]);
});

test('les types et les familles de journaux non cités gardent leur réglage', async () => {
  const { tool, calls } = mcpDashboardTools(registerServerLogTools, {
    'GET logs/event-configs': { configs: [{ eventType: 'member_ban', enabled: false, channelId: SALON }] },
    'GET logs/settings': { categoryChannels: { voice: SALON } },
  });
  await tool('update_server_log_events', { events: [{ type: 'member_ban', enabled: true }] });
  expect(calls.at(-1)).toEqual({ route: 'PUT logs/event-configs', body: { configs: [{ eventType: 'member_ban', enabled: true, channelId: SALON }] } });
  await tool('update_server_log_settings', { category_channels: [{ category: 'roles', channel: SALON }] });
  expect(calls.at(-1)).toEqual({ route: 'PUT logs/settings', body: { categoryChannels: { voice: SALON, roles: SALON } } });
  expect((await tool('update_server_log_events', { events: [{ type: 'inconnu' }] })).isError).toBe(true);
});

test("la vérification ne montre pas les réglages d'autres modules", async () => {
  const { tool } = mcpDashboardTools(registerSecurityVerificationTools, { 'GET verification': { verificationMode: 'DM', warnDecayDays: 3, banHygieneEnabled: true } });
  expect((await tool('get_security_verification')).data).toEqual({ verificationMode: 'DM' });
});
