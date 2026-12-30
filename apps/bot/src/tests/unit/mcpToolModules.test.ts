/**
 * Rattachement des outils MCP à leur module.
 *
 * Les outils MCP ne passaient par aucune garde de module : une clé pouvait
 * créditer de l'XP ou créer un giveaway sur un serveur qui avait coupé le
 * module correspondant.
 */
import { describe, expect, mock, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { channelArgValues } from '../../api/mcp/wellbeingGuard.js';
import { getModuleDefinition, isRestrictedModule } from '@kotbo/contracts';
import { mcpKeyModule, mcpToolModule, mcpToolRight, withKeyAccessGate, withModuleGate, type McpKeyRight, type McpKeyRule } from '../../api/mcp/toolModules.js';

/** Noms réellement enregistrés, lus dans les sources des outils. */
function registeredToolNames(): string[] {
  const dir = path.resolve(import.meta.dir, '../../api/mcp/tools');
  const names = new Set<string>();
  for (const file of readdirSync(dir).filter((name) => name.endsWith('.ts'))) {
    const source = readFileSync(path.join(dir, file), 'utf8');
    for (const match of source.matchAll(/registerTool\(\s*['"]([a-z0-9_]+)['"]/g)) names.add(match[1]);
  }
  return [...names];
}

describe('module d\'un outil MCP', () => {
  test('les outils lus dans les sources sont bien trouvés', () => {
    expect(registeredToolNames().length).toBeGreaterThan(300);
  });

  test('tout outil rattaché l\'est à un module du registre', () => {
    for (const name of registeredToolNames()) {
      const moduleKey = mcpToolModule(name);
      if (moduleKey) expect(getModuleDefinition(moduleKey)?.key).toBe(moduleKey);
      const keyModule = mcpKeyModule(name);
      if (keyModule) expect(getModuleDefinition(keyModule)?.key).toBe(keyModule);
    }
  });

  test.each([
    ['admin_adjust_xp', 'leveling'],
    ['get_member_level', 'leveling'],
    ['create_level_role_reward', 'leveling'],
    ['get_xp_boosts', 'leveling'],
    ['create_xp_boost', 'leveling'],
    ['stop_xp_boost', 'leveling'],
    ['admin_adjust_coins', 'economy'],
    ['get_rpg_quests', 'economy'],
    ['start_rpg_tower_season', 'economy'],
    ['get_rpg_leaderboard', 'economy'],
    ['decide_shop_order', 'economy'],
    ['get_marketplace_listings', 'marketplace'],
    ['get_member_quests', 'quests'],
    ['get_season_leaderboard', 'seasons'],
    ['get_reputation_leaderboard', 'reputation'],
    ['get_member_reputation', 'reputation'],
    ['adjust_reputation', 'reputation'],
    ['get_starboard', 'starboard'],
    ['get_birthdays', 'birthdays'],
    ['update_birthday_config', 'birthdays'],
    ['remove_starboard_message', 'starboard'],
    ['restore_starboard_message', 'starboard'],
    ['create_giveway', 'giveaways'],
    ['send_ticket_macro', 'tickets'],
    ['get_sticky_messages', 'auto_thread'],
    ['save_sticky_message', 'auto_thread'],
    ['request_ban_appeal_info', 'ban_appeals'],
    ['import_sanction_discord_transcripts', 'sanctions'],
    ['analyze_channel_health', 'channel_health'],
    ['get_channel_analytics', 'analytics'],
    ['save_site_vote_site', 'site'],
    ['reorder_welcome_menu_pages', 'welcome_goodbye'],
    ['vote_staff_poll', 'polls'],
    ['sync_staff_hierarchies', 'staff_roles'],
    ['add_staff_member_to_hierarchy', 'staff_roles'],
    ['get_staff_member', 'staff_directory'],
    ['promote_staff', 'staff_directory'],
    ['demote_staff', 'staff_directory'],
    ['get_bettor_standings', 'clans'],
    ['get_site_analytics', 'site'],
    ['get_lotteries', 'lottery'],
    ['settle_lottery_prize', 'lottery'],
    ['get_tournament', 'tournaments'],
    ['create_reaction_role_menu', 'reaction_roles'],
    ['get_confessions', 'confessions'],
    ['update_drop_type', 'drops'],
    ['reset_fun_game', 'fun'],
    ['get_archipelago', 'archipelago'],
    ['set_prestige_tier_role', 'prestige'],
    ['launch_campaign', 'campaigns'],
    ['publish_news_article', 'news'],
    ['save_github_social_follow', 'social_networks'],
    ['get_bump_status', 'bump_reminder'],
    ['update_doing_list_item', 'doing_lists'],
    ['get_tutoring', 'tutoring'],
    ['update_server_log_events', 'logs'],
    ['update_security_verification', 'security_verification'],
  ])('%s relève de %s', (name, moduleKey) => {
    expect(mcpToolModule(name)).toBe(moduleKey);
  });

  test.each([
    'set_module_activation',
    'set_feature_configuration',
    'request_staff_approval',
    'search_audit_logs',
    'get_widget_subscriptions',
    'update_guild_settings',
    'send_message',
    'create_channel',
  ])('%s ne relève d\'aucun module', (name) => {
    expect(mcpToolModule(name)).toBeUndefined();
  });
});

describe('garde d\'un outil MCP', () => {
  const handler = mock(async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));

  test('module éteint : l\'outil refuse sans appeler son gestionnaire', async () => {
    handler.mockClear();
    const gated = withModuleGate('admin_adjust_xp', handler, async () => false);
    const result = await gated({});
    expect(handler).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('Leveling');
  });

  test('module allumé : le gestionnaire répond', async () => {
    handler.mockClear();
    const gated = withModuleGate('admin_adjust_xp', handler, async () => true);
    await gated({});
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test('outil sans module : le gestionnaire est rendu tel quel', () => {
    expect(withModuleGate('send_message', handler, async () => false)).toBe(handler);
  });
});

describe('droits d\'une clé MCP par module', () => {
  const handler = mock(async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));
  const rule = (featureKey: string, over: Partial<McpKeyRule> = {}): McpKeyRule => ({
    featureKey, canView: false, canModerate: false, canConfigure: false, canDelete: false, ...over,
  });

  test.each<[string, McpKeyRight]>([
    ['get_tickets', 'canView'],
    ['reply_ticket', 'canModerate'],
    ['update_ticket_system_config', 'canConfigure'],
    ['delete_ticket_macro', 'canDelete'],
  ])('%s demande %s', (name, right) => {
    expect(mcpToolRight(name)).toBe(right);
  });

  test('clé sans règle : permissions globales, rien n\'est filtré', async () => {
    handler.mockClear();
    await withKeyAccessGate('reply_ticket', handler, async () => [])({});
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test('clé avec règles : droit coché passe, droit manquant refuse', async () => {
    handler.mockClear();
    const rules = [rule('tickets', { canView: true })];
    await withKeyAccessGate('get_tickets', handler, async () => rules)({});
    expect(handler).toHaveBeenCalledTimes(1);

    const refused = await withKeyAccessGate('reply_ticket', handler, async () => rules)({});
    expect(handler).toHaveBeenCalledTimes(1);
    expect(refused.isError).toBe(true);
  });

  test('clé avec règles : un module sans règle est fermé, un geste générique aussi', async () => {
    handler.mockClear();
    const rules = [rule('tickets', { canView: true })];
    const refused = await withKeyAccessGate('get_giveaways', handler, async () => rules)({});
    expect(refused.isError).toBe(true);
    const generic = await withKeyAccessGate('send_message', handler, async () => rules)({});
    expect(generic.isError).toBe(true);
    expect(handler).not.toHaveBeenCalled();
  });
});

describe('cellule de suivi fermée au MCP', () => {
  const handler = mock(async () => ({ content: [{ type: 'text' as const, text: 'ok' }] }));

  test('le registre marque la cellule comme module confidentiel', () => {
    expect(isRestrictedModule('wellbeing')).toBe(true);
    expect(isRestrictedModule('tickets')).toBe(false);
  });

  test('un outil de la cellule refuse même module allumé, sans appeler son gestionnaire', async () => {
    handler.mockClear();
    expect(mcpToolModule('get_wellbeing_cases')).toBe('wellbeing');
    const gated = withModuleGate('get_wellbeing_cases', handler, async () => true);
    const result = await gated({});
    expect(handler).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });

  test("aucune règle de clé n'ouvre la cellule", async () => {
    handler.mockClear();
    const rules: McpKeyRule[] = [{ featureKey: 'wellbeing', canView: true, canModerate: true, canConfigure: true, canDelete: true }];
    const result = await withKeyAccessGate('get_wellbeing_cases', handler, async () => rules)({});
    expect(handler).not.toHaveBeenCalled();
    expect(result.isError).toBe(true);
  });
});

describe('bascule des modules par le MCP', () => {
  test("set_module_activation refuse d'allumer ou d'éteindre un module confidentiel", () => {
    const source = readFileSync(path.resolve(import.meta.dir, '../../api/mcp/tools/write-community-2.ts'), 'utf8');
    const tool = source.slice(source.indexOf("'set_module_activation'"));
    expect(tool.indexOf('isRestrictedModule(moduleKey)')).toBeGreaterThan(-1);
    expect(tool.indexOf('isRestrictedModule(moduleKey)')).toBeLessThan(tool.indexOf('setDashboardModuleStatus('));
  });
});

test('la garde bien-être voit les salons imbriqués dans une liste', () => {
  expect(channelArgValues({ items: [{ channel: 'alertes', category: 'x' }], channel_type: 'text' })).toEqual(['alertes']);
});
