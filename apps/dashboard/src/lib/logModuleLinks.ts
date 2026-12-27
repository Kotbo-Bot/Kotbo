import { getModuleDefinition } from '@kotbo/contracts';
import { resolveLegacyHref } from './config/pages';

/**
 * Page du dashboard qui correspond au « module » d'une entrée du journal
 * d'actions. Le champ est du texte libre posé par le bot, d'où la table :
 * un module absent reste un simple texte, jamais un lien cassé.
 *
 * Toujours l'adresse du menu, jamais une ancienne qui y mène encore : le menu
 * ne surligne que les siennes.
 */
export const MODULE_PAGES: Record<string, string> = {
  'staff management': '/staff-management/members',
  staff: '/staff-management/members',
  staff_directory: '/staff-management/members',
  discipline: '/staff-management/warnings',
  dashboard: '/management',
  économie: '/economy',
  economy: '/economy',
  sanctions: '/security/sanctions',
  modération: '/security/sanctions',
  moderation: '/security/sanctions',
  clans: '/clans',
  tickets: '/tickets',
  invitations: '/invitations',
  'gestion des salons': '/channels-management',
  salons: '/channels-management',
  fun: '/fun',
  confessions: '/confessions',
  raidprotection: '/security/anti-raid',
  mcp: '/mcp-settings',
  sauvegardes: '/backups',
  réputation: '/reputation',
  règlement: '/regulation',
  actualités: '/news',
  news: '/news',
  suggestions: '/suggestions',
  planificateur: '/schedules',
  leveling: '/leveling',
  leaderboard: '/leveling',
  giveaways: '/giveaways',
  vérification: '/security/accounts/verification',
  'modération des pseudos': '/security/filters/nicknames',
  membres: '/members',
  campagnes: '/campaigns',
  automod: '/security/filters',
  seasons: '/seasons',
  prestige: '/prestige',
  announcement: '/announcement',
  drops: '/drops',
  antispam: '/security/filters',
  'auto-modération': '/security/filters',
  'mots bannis': '/security/filters',
  'automod des tags': '/security/filters/tags',
  'kotbo vision': '/security/anti-raid/vision',
  ban_appeals: '/security/sanctions/appeals',
  appeal: '/security/sanctions/appeals',
  'vérification de sécurité': '/security/accounts/verification',
  'logs avancés': '/logs/settings',
  logs: '/logs/settings',
  messages: '/message-search',
  commandes: '/command-access',
  transcriptions: '/logs/transcripts',
  'audit logger': '/logs/audit',
  securityaudit: '/security',
  'auto-thread': '/channels-management/auto-thread',
  channel_health: '/channel-health',
  configuration: '/setup',
  reprise: '/migration',
  accueil: '/announcement/experiments',
  welcomethread: '/announcement/thread',
  reactionroles: '/reaction-roles',
  embedbuilder: '/embed-builder',
  starboard: '/starboard',
  starlight: '/starboard',
  anniversaires: '/birthdays',
  birthdays: '/birthdays',
  events: '/events',
  quests: '/quests',
  loterie: '/lotteries',
  lottery: '/lotteries',
  tournois: '/tournaments',
  tournaments: '/tournaments',
  wrapped: '/wrapped',
  recruitment: '/recruitment',
  absences: '/planning/absence',
  tutoring: '/tutoring',
  'listes de suivi': '/doing-lists',
  members: '/members',
  'fiche membre': '/members',
  invitelineage: '/invitations',
  'ghost members': '/analytics/ghosts',
  twitch: '/social-networks/twitch',
  youtube: '/social-networks/youtube',
  github: '/social-networks/github',
  'hugging face': '/social-networks/huggingface',
  workflows: '/triggers',
  "l'archipel": '/archipelago',
  'webhooks sortants': '/webhooks',
  site: '/site',
  'pages publiques': '/public-pages',
  'custom bot': '/custom-bot',
  'mises à jour': '/updates',
  notifications: '/notifications',
  inbox: '/notifications',
};

/**
 * Modules fourre-tout : le bot range sous un même nom des actions faites sur des
 * pages différentes (tout le RPG est « Économie »). L'intitulé de l'action
 * départage ; la première règle qui correspond gagne, sinon la page du module.
 */
export const ACTION_PAGES: Record<string, [RegExp, string][]> = {
  économie: [
    [/tour\b/i, '/rpg/tour'],
    [/joueur/i, '/economy/players'],
    [/monstre|bestiaire/i, '/rpg/bestiaire'],
    [/donjon/i, '/rpg/donjons'],
    [/raid/i, '/rpg/raid'],
    [/quête/i, '/rpg/quetes'],
    [/titre/i, '/rpg/titres'],
    [/recette/i, '/rpg/recettes'],
    [/voyage/i, '/rpg/aventures'],
    [/guilde/i, '/rpg/guildes'],
    [/poisson|pêche/i, '/rpg/peche'],
    [/boutique|prix RPG/i, '/economy/items'],
  ],
  'staff management': [
    [/réunion/i, '/planning/meeting'],
    [/absence/i, '/planning/absence'],
    [/appel/i, '/planning/call'],
    [/tâche/i, '/planning/task'],
    [/avertissement/i, '/staff-management/warnings'],
    [/blacklist/i, '/staff-management/blacklist'],
    [/sondage/i, '/staff-management/polls'],
    [/rôle|hiérarchie|habilitation/i, '/staff-management/roles'],
    [/^rapport tuteur/i, '/tutoring'],
  ],
  membres: [[/compte (lié|principal)/i, '/security/accounts']],
  automod: [
    [/aegis/i, '/security/aegis'],
    [/emoji/i, '/security/filters/emojis'],
  ],
  'gestion des salons': [
    [/sticky/i, '/channels-management/sticky'],
    [/temporaire|vocaux/i, '/channels-management/temp-voice'],
  ],
  dashboard: [[/commandes/i, '/command-access']],
  configuration: [
    [/accès/i, '/management/acces'],
    [/module/i, '/modules'],
  ],
};

export function logModuleHref(module: string, action = ''): string | null {
  const key = module.trim().toLowerCase();
  const rules = Object.hasOwn(ACTION_PAGES, key) ? ACTION_PAGES[key] : [];
  const rule = rules.find(([pattern]) => pattern.test(action));
  if (rule) return rule[1];
  if (Object.hasOwn(MODULE_PAGES, key)) return MODULE_PAGES[key];
  // Activer ou désactiver un module journalise sa clé du registre.
  const path = getModuleDefinition(key)?.paths?.[0];
  return path ? resolveLegacyHref(path) ?? path : null;
}
