/** Outils MCP Salons fun, L'Archipel et Prestige. */
import { expect, test } from 'bun:test';
import { registerArchipelagoTools } from '../../api/mcp/tools/archipelago.js';
import { registerFunChannelTools } from '../../api/mcp/tools/fun-channels.js';
import { registerPrestigeTools } from '../../api/mcp/tools/prestige.js';
import { mcpDashboardTools, MEMBRE, SALON } from '../helpers/mcpDashboardTools.js';

test('salons fun : un rébus se crée ou se modifie selon son identifiant', async () => {
  const { tool, calls } = mcpDashboardTools(registerFunChannelTools);
  const riddle = { emojis: 'xx', answers: ['roi'] };
  await tool('save_fun_riddle', riddle);
  await tool('save_fun_riddle', { ...riddle, riddle_id: 'r1' });
  await tool('reset_fun_game', { game: 'word-chain' });
  expect(calls.map(({ route }) => route)).toEqual(['POST fun/emoji-riddles', 'PATCH fun/emoji-riddles/r1', 'POST fun/word-chain/reset']);
});

test("Archipel : les doublons d'un membre s'ajoutent à la vue de la mer", async () => {
  const { tool } = mcpDashboardTools(registerArchipelagoTools, {
    'GET archipelago': { sea: { number: 2 } },
    [`GET archipelago/purses/${MEMBRE}`]: { doubloons: 12 },
  });
  expect((await tool('get_archipelago', { member: MEMBRE })).data).toEqual({ sea: { number: 2 }, member: { userId: MEMBRE, doubloons: 12 } });
});

test("prestige : un palier reçoit un rôle, ou perd le sien", async () => {
  const { tool, calls } = mcpDashboardTools(registerPrestigeTools);
  await tool('set_prestige_tier_role', { tier_key: 'or', role_id: '400000000000000004' });
  await tool('set_prestige_tier_role', { tier_key: 'or' });
  await tool('update_prestige_settings', { settings: { rpPerXp: 2 }, announce_channel: SALON });
  expect(calls).toEqual([
    { route: 'PUT ranked/tier-roles/or', body: { roleId: '400000000000000004' } },
    { route: 'DELETE ranked/tier-roles/or', body: {} },
    { route: 'PATCH ranked/config', body: { rpPerXp: 2, announceChannelId: SALON } },
  ]);
});
