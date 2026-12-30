/** Outils MCP Rôles par réaction, Confessions et Drops. */
import { expect, test } from 'bun:test';
import { registerConfessionTools } from '../../api/mcp/tools/confessions.js';
import { registerDropTools } from '../../api/mcp/tools/drops.js';
import { registerReactionRoleTools } from '../../api/mcp/tools/reaction-roles.js';
import { mcpDashboardTools, SALON } from '../helpers/mcpDashboardTools.js';

const ROLE = '400000000000000004';

test('un menu de rôles accepte un rôle existant ou à créer, pas un bouton vide', async () => {
  const { tool, calls } = mcpDashboardTools(registerReactionRoleTools);
  const menu = { title: 'Couleurs', channel: SALON };
  await tool('create_reaction_role_menu', { ...menu, buttons: [{ label: 'A', role_id: ROLE }, { label: 'B', new_role: { name: 'Bleu', color: '#0000ff' } }] });
  expect(calls[0]).toEqual({
    route: 'POST reaction-roles',
    body: { title: 'Couleurs', channelId: SALON, options: [{ label: 'A', roleId: ROLE }, { label: 'B', newRole: { name: 'Bleu', color: 255 } }] },
  });
  expect((await tool('create_reaction_role_menu', { ...menu, buttons: [{ label: 'C' }] })).isError).toBe(true);
  expect(calls).toHaveLength(1);
});

test("les confessions sortent sans les révélations, et l'affichage des auteurs garde sa valeur", async () => {
  const config = { channelId: null, logChannelId: null, cooldownSeconds: 60, replyCooldownSeconds: 30, showAuthor: false, reviewEnabled: false };
  const { tool, calls } = mcpDashboardTools(registerConfessionTools, {
    'GET confessions': { config, confessions: [{ number: 1 }], reveals: [{ revealedBy: '1' }] },
  });
  expect((await tool('get_confessions')).data).toEqual({ config, confessions: [{ number: 1 }] });
  await tool('update_confession_settings', { channel: SALON, review_enabled: true, showAuthor: true });
  expect(calls.at(-1)).toEqual({ route: 'PATCH confessions/config', body: { ...config, channelId: SALON, reviewEnabled: true } });
});

test('drops : une règle de ramassage part seule, et un drop rend ses gagnants', async () => {
  const { tool, calls } = mcpDashboardTools(registerDropTools);
  await tool('update_drop_settings', { daily_limit: 3 });
  await tool('get_drop_history', { drop_id: 'd1' });
  await tool('get_drop_history', { type: 'XP' });
  expect(calls).toEqual([
    { route: 'PUT drops', body: { dropClaimRules: { dailyLimit: 3 } } },
    { route: 'GET drops/history/d1' },
    { route: 'GET drops/history?type=XP' },
  ]);
});
