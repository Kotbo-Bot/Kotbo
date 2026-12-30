/** Outils MCP Campagnes, Actualités et Réseaux sociaux. */
import { expect, test } from 'bun:test';
import { registerCampaignTools } from '../../api/mcp/tools/campaigns.js';
import { registerNewsTools } from '../../api/mcp/tools/news.js';
import { registerSocialFollowTools } from '../../api/mcp/tools/social-follows.js';
import { mcpDashboardTools, SALON } from '../helpers/mcpDashboardTools.js';

test("une campagne se prépare sans cibler d'autre serveur, puis se lance à part", async () => {
  const { tool, calls } = mcpDashboardTools(registerCampaignTools);
  await tool('create_campaign', { name: 'Rentrée', targetGuildIds: ['2'], steps: [{ channel: 'annonces', content: 'Bonjour' }] });
  await tool('launch_campaign', { campaign_id: 'c1' });
  expect(calls).toEqual([
    { route: 'POST campaigns', body: { name: 'Rentrée', steps: [{ offsetMinutes: 0, delivery: 'CHANNEL', channelId: SALON, content: 'Bonjour' }] } },
    { route: 'POST campaigns/c1/status', body: { status: 'SCHEDULED' } },
  ]);
});

test('une étape en salon sans salon est refusée', async () => {
  const { tool, calls } = mcpDashboardTools(registerCampaignTools);
  expect((await tool('create_campaign', { name: 'x', steps: [{ content: 'y' }] })).isError).toBe(true);
  expect(calls).toEqual([]);
});

test('un article reste en brouillon tant que publish_news_article ne passe pas', async () => {
  const { tool, calls } = mcpDashboardTools(registerNewsTools);
  await tool('create_news_article', { title: 'T', content: 'C', published: true });
  await tool('publish_news_article', { article_id: 'a1' });
  expect(calls).toEqual([
    { route: 'POST news', body: { title: 'T', content: 'C' } },
    { route: 'PATCH news/a1', body: { published: true } },
  ]);
});

test('un suivi GitHub garde les choix du dashboard pour ce qui manque', async () => {
  const { tool, calls } = mcpDashboardTools(registerSocialFollowTools);
  await tool('save_github_social_follow', { repo: 'a/b', channel: SALON, issues: true });
  expect(calls).toEqual([{ route: 'POST social-follows/github', body: { discordChannelId: SALON, repo: 'a/b', notifyIssues: true } }]);
});
