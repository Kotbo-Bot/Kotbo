/**
 * Rattachement des outils MCP aux modules du registre.
 *
 * Les routes du dashboard refusent quand leur module est éteint ; les outils
 * MCP, qui appellent les mêmes services, n'avaient aucune garde. Une clé
 * pouvait donc créditer de l'XP ou ouvrir un giveaway sur un serveur qui avait
 * coupé le module.
 *
 * Le rattachement se lit dans le nom de l'outil, première règle gagnante :
 * l'ordre compte (`get_rpg_quests` est de l'économie avant d'être une quête).
 * Un outil qu'aucune règle ne reconnaît reste sans garde - c'est le cas des
 * gestes Discord génériques (salons, rôles, messages) et des outils qui
 * rallument les modules : la garde ne doit pas fermer ce qu'elle ne sait pas
 * décrire.
 */
import { getModuleDefinition, isRestrictedModule } from '@kotbo/contracts';
import { err, type McpToolHandler } from './toolResult.js';

const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  // En tête : un outil qui toucherait la cellule ne doit relever d'aucun autre module.
  [/wellbeing/, 'wellbeing'],
  [/marketplace/, 'marketplace'],
  [/lotter(y|ies)/, 'lottery'],
  [/tournament/, 'tournaments'],
  [/reaction_role/, 'reaction_roles'],
  [/confession/, 'confessions'],
  [/(^|_)drops?(_|$)/, 'drops'],
  [/(^|_)fun(_|$)/, 'fun'],
  [/archipelago/, 'archipelago'],
  [/prestige/, 'prestige'],
  [/campaign/, 'campaigns'],
  [/(^|_)news(_|$)/, 'news'],
  [/social_follow/, 'social_networks'],
  [/(^|_)bump(_|$)/, 'bump_reminder'],
  [/doing_list/, 'doing_lists'],
  [/tutoring/, 'tutoring'],
  [/server_log/, 'logs'],
  [/security_verification/, 'security_verification'],
  [/rpg|economy|gambling|_coins$|^get_shop|_shop_/, 'economy'],
  [/ticket/, 'tickets'],
  [/sticky/, 'auto_thread'],
  [/giveaway|giveway/, 'giveaways'],
  [/(^|_)site(_|$)/, 'site'],
  [/ban_appeal/, 'ban_appeals'],
  [/sanction/, 'sanctions'],
  [/automod|banned_words/, 'automod'],
  [/nickname/, 'nickname_moderation'],
  [/link(ed)?_accounts/, 'double_accounts'],
  [/auto_response/, 'auto_responses'],
  [/workflow/, 'workflows'],
  [/(^|_)quests?(_|$)/, 'quests'],
  [/clan|bettor/, 'clans'],
  [/season/, 'seasons'],
  [/reputation/, 'reputation'],
  [/leveling|level_role|_xp$|xp_boost|^get_member_level$|^get_leaderboard$/, 'leveling'],
  [/suggestion/, 'suggestions'],
  [/starboard/, 'starboard'],
  [/custom_form/, 'custom_forms'],
  [/custom_event|^get_events$|^delete_event$|^update_event_status$/, 'events'],
  [/channel_health|overloaded_channel|inactive_channel/, 'channel_health'],
  [/regulation/, 'regulation'],
  [/welcome/, 'welcome_goodbye'],
  [/staff_absence/, 'absences'],
  [/staff_meeting/, 'meetings'],
  [/staff_poll/, 'polls'],
  [/staff_role|hierarch/, 'staff_roles'],
  [/staff_evaluation/, 'evaluations'],
  [/recruitment/, 'recruitment'],
  [/^get_staff_(list|member)$|^(promote|demote)_staff$/, 'staff_directory'],
  [/analytics|pulse|hourly_activity|member_daily_stats|prediction/, 'analytics'],
  [/digest/, 'digest'],
  [/birthday/, 'birthdays'],
];

/**
 * Rattachement des gestes sans module, pour les seuls droits d'une clé : une clé
 * limitée aux tickets pouvait encore supprimer un salon. L'état du module n'entre
 * pas en jeu ici, sinon un réglage ne pourrait plus se préparer module éteint.
 */
const KEY_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/antiraid/, 'raid_protection'],
  [/staff_api_key/, 'recruitment'],
  [/manager_note|call_permission|staff_(call|task|notification|alert|calendar)/, 'staff_directory'],
  [/audit_logs/, 'activity'],
  [/feature_access|feature_configuration|management_center|module_/, 'modules'],
  [/widget|overview_layout/, 'dashboard'],
  [/member|voice|invite|^(add|remove)_role$/, 'members'],
];

/** Salons, rôles, messages, webhooks... : rangés sous « Paramètres ». */
const KEY_FALLBACK_MODULE = 'settings';

/** Repères sans lesquels aucun autre outil ne s'emploie, et demande d'accord au staff. */
const OPEN_TOOLS = new Set(['get_guide', 'list_channels', 'list_roles', 'get_server_info', 'request_staff_approval']);

/** Refus d'un module confidentiel (voir `ModuleDefinition.restricted`). */
export function closedModuleMessage(moduleKey: string): string {
  return `Le module « ${getModuleDefinition(moduleKey)?.name ?? moduleKey} » n'est pas accessible par le MCP ni par l'API.`;
}

/** Ni l'état du module ni les règles de la clé n'ouvrent un module confidentiel. */
function closedModuleHandler(moduleKey: string): McpToolHandler {
  return async () => err(closedModuleMessage(moduleKey));
}

/** Module dont relève l'outil, ou `undefined` s'il n'en relève d'aucun. */
export function mcpToolModule(toolName: string): string | undefined {
  return RULES.find(([pattern]) => pattern.test(toolName))?.[1];
}

/** Module dont une clé doit avoir le droit, ou `undefined` si l'outil lui reste ouvert. */
export function mcpKeyModule(toolName: string): string | undefined {
  if (OPEN_TOOLS.has(toolName)) return undefined;
  return mcpToolModule(toolName) ?? KEY_RULES.find(([pattern]) => pattern.test(toolName))?.[1] ?? KEY_FALLBACK_MODULE;
}

export type McpKeyRight = 'canView' | 'canModerate' | 'canConfigure' | 'canDelete';
export type McpKeyRule = { featureKey: string } & Record<McpKeyRight, boolean>;

/**
 * Droit qu'un outil demande sur son module, lu dans son nom comme la lecture
 * seule de `restApi.ts`. shortcut: heuristique sur le verbe, sans annotation par
 * outil ; à remplacer si un outil est mal rangé.
 */
export function mcpToolRight(toolName: string): McpKeyRight {
  if (/^(get|list|search|read|export|check|analyze)_/.test(toolName)) return 'canView';
  if (/^(delete|remove|dissolve|void|revoke|cancel)_/.test(toolName)) return 'canDelete';
  if (/^(update|set|save|reorder)_/.test(toolName)) return 'canConfigure';
  return 'canModerate';
}

/**
 * Droits par module d'une clé : une clé sans règle garde ses permissions
 * globales (comportement d'avant) ; dès une règle, tout module sans règle lui
 * est fermé, gestes Discord génériques compris (voir `mcpKeyModule`).
 */
export function withKeyAccessGate(
  toolName: string,
  handler: McpToolHandler,
  loadRules: () => Promise<McpKeyRule[]>,
): McpToolHandler {
  const moduleKey = mcpKeyModule(toolName);
  if (!moduleKey) return handler;
  if (isRestrictedModule(moduleKey)) return closedModuleHandler(moduleKey);
  const right = mcpToolRight(toolName);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (args: any) => {
    const rules = await loadRules();
    if (rules.length === 0 || rules.find((r) => r.featureKey === moduleKey)?.[right]) return handler(args);
    const moduleName = getModuleDefinition(moduleKey)?.name ?? moduleKey;
    return err(`Cette clé n'a pas le droit « ${right} » sur le module « ${moduleName} » (Centre de gestion).`);
  };
}

/**
 * Enveloppe le gestionnaire d'un outil : il refuse quand son module est éteint
 * sur le serveur de la clé. L'état est lu à chaque appel, pas à
 * l'enregistrement - une session MCP dure plus longtemps qu'une bascule.
 */
export function withModuleGate(
  toolName: string,
  handler: McpToolHandler,
  isEnabled: (moduleKey: string) => Promise<boolean>,
): McpToolHandler {
  const moduleKey = mcpToolModule(toolName);
  if (!moduleKey) return handler;
  if (isRestrictedModule(moduleKey)) return closedModuleHandler(moduleKey);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return async (args: any) => {
    if (await isEnabled(moduleKey)) return handler(args);
    const moduleName = getModuleDefinition(moduleKey)?.name ?? moduleKey;
    return err(`Le module « ${moduleName} » est désactivé sur ce serveur.`);
  };
}
