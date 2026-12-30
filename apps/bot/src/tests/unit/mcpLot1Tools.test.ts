/** Outils MCP Loterie et Tournois : la route appelée et ce qui lui est envoyé. */
import { describe, expect, test } from 'bun:test';
import { registerLotteryTools } from '../../api/mcp/tools/lotteries.js';
import { registerTournamentTools } from '../../api/mcp/tools/tournaments.js';
import { mcpDashboardTools, MEMBRE, OWNER, SALON } from '../helpers/mcpDashboardTools.js';

describe('Loterie', () => {
  test("agit au nom du propriétaire de la clé, et refuse une clé sans propriétaire", async () => {
    const { tool, calls, actors } = mcpDashboardTools(registerLotteryTools);
    await tool('publish_lottery', { lottery_id: 'l1' });
    expect(calls).toEqual([{ route: 'POST lotteries/l1/publish', body: {} }]);
    expect(actors).toEqual([OWNER]);

    const orphan = mcpDashboardTools(registerLotteryTools, {}, null);
    expect((await orphan.tool('get_lotteries')).isError).toBe(true);
    expect(orphan.calls).toEqual([]);
  });

  test("un identifiant trafiqué n'atteint aucune route", async () => {
    const { tool, calls } = mcpDashboardTools(registerLotteryTools);
    expect((await tool('delete_lottery_draft', { lottery_id: '..' })).isError).toBe(true);
    expect((await tool('settle_lottery_prize', { lottery_id: 'l1', action: 'reroll' })).isError).toBe(true);
    expect(calls).toEqual([]);
  });

  test('seuls les champs fournis partent, salon retrouvé par son nom', async () => {
    const { tool, calls } = mcpDashboardTools(registerLotteryTools);
    await tool('update_lottery', { lottery_id: 'l1', channel: 'annonces', request_channel: null });
    expect(calls[0]).toEqual({ route: 'PUT lotteries/l1', body: { channelId: SALON, requestChannelId: null } });
  });

  test('un salon inconnu arrête avant la route', async () => {
    const { tool, calls } = mcpDashboardTools(registerLotteryTools);
    expect((await tool('create_lottery', { title: 'x', channel: 'absent' })).isError).toBe(true);
    expect(calls).toEqual([]);
  });
});

describe('Tournois', () => {
  test("le code d'équipe ne sort pas", async () => {
    const { tool } = mcpDashboardTools(registerTournamentTools, {
      'GET tournaments/t1': { id: 't1', entrants: [{ id: 'e1', name: 'Rouges', teamCode: 'SECRET' }] },
    });
    expect((await tool('get_tournament', { tournament_id: 't1' })).data.entrants).toEqual([{ id: 'e1', name: 'Rouges' }]);
  });

  test("un résultat s'écrit, et s'efface sans scores ni places", async () => {
    const { tool, calls } = mcpDashboardTools(registerTournamentTools);
    const match = { tournament_id: 't1', phase: 0, stage: 'W', round: 1, position: 0 };
    await tool('set_tournament_result', { ...match, scores: [2, 1] });
    await tool('set_tournament_result', match);
    expect(calls).toEqual([
      { route: 'PUT tournaments/t1/results/0/W/1/0', body: { scores: [2, 1] } },
      { route: 'DELETE tournaments/t1/results/0/W/1/0', body: {} },
    ]);
  });

  test('un participant se remplace et passe forfait en deux appels', async () => {
    const { tool, calls } = mcpDashboardTools(registerTournamentTools);
    await tool('update_tournament_entrant', { tournament_id: 't1', entrant_id: 'e1', member: MEMBRE, withdrawn: true });
    expect(calls).toEqual([
      { route: 'PATCH tournaments/t1/entrants/e1', body: { userId: MEMBRE } },
      { route: 'PUT tournaments/t1/entrants/e1/withdrawn', body: { withdrawn: true } },
    ]);
  });
});
