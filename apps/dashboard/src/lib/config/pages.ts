import { m } from '../i18n';
import { lowestPlanWithModule } from '@kotbo/contracts';

export interface PageConfig {
  name: string;
  icon?: string;
  href: string;
  featureKey?: string;
  /** Affiche le badge BETA dans la sidebar et la bannière page */
  beta?: boolean;
  /** Affiche le badge WIP dans la sidebar et l'overlay page */
  wip?: boolean;
  /** Message custom sur l'overlay WIP (remplace le texte par défaut) */
  wipMessage?: string;
  /**
   * Hors du menu, mais toujours déclarée : ses droits d'accès se déduisent
   * d'ici, et la palette de commandes la propose. Sert aux pages que l'on
   * atteint depuis un hub (les configurations rapides, depuis Prise en main).
   */
  hidden?: boolean;
  /** Groupe Studio : réservé aux admins (l'outil écrit sur le serveur). */
  adminOnly?: boolean;
  /**
   * Couronne du menu, pour les pages dont l'offre ne se lit pas dans le
   * registre des modules (verrou porté par l'API) ou qui sont bridées en
   * gratuit (`freemium`). Sinon déduite de `featureKey` par `pagePlan`.
   */
  plan?: 'plus' | 'freemium';
}

/** `plus` : réservée aux offres payantes. `freemium` : gratuite, avec un plafond que Plus lève. */
export function pagePlan(page: PageConfig): 'plus' | 'freemium' | null {
  if (page.plan) return page.plan;
  return page.featureKey && lowestPlanWithModule(page.featureKey) ? 'plus' : null;
}

export function isPageBeta(page: PageConfig): boolean {
  return page.beta === true;
}

export function isPageWip(page: PageConfig): boolean {
  return page.wip === true;
}

export const generalItems: PageConfig[] = [
  { get name() { return m.nav_home(); },           icon: "home",      href: "/",          featureKey: "dashboard", beta: false, wip: false },
  // Identité du bot juste après l'accueil : c'est ce qui fait que le bot est
  // celui du serveur. Réservée aux offres payantes, verrou porté par l'API.
  { get name() { return m.nav_custom_bot(); },     icon: "bot",       href: "/custom-bot", featureKey: "settings", beta: false, wip: false, plan: "plus" },
  // Prise en main juste apres l'accueil : c'est la page qu'on ouvre en
  // arrivant, et celle vers laquelle on revient pour verifier qu'il ne
  // manque rien.
  // « Créer mon serveur » y a été fusionné : monter la structure et vérifier
  // ce qu'il reste à régler sont le même moment.
  { get name() { return m.nav_setup(); },           icon: "compass",   href: "/setup",     featureKey: "settings", beta: false, wip: false },
  // « Reprise » a quitte le menu : la detection des autres bots et la
  // recuperation de ce qui est lisible du serveur se font desormais dans le
  // parcours de configuration, imposees des qu'on repond « serveur existant ».
  // C'est le bon moment - avant que Kotbo ne pose quoi que ce soit - et c'est
  // aussi le seul ou l'on y pense. La route `/migration` repond toujours, pour
  // les liens en favori et pour un second passage apres l'arrivee d'un
  // nouveau bot ; elle n'a simplement plus a occuper une ligne du menu de tous
  // les serveurs, y compris ceux qui n'ont jamais eu d'autre bot.
  { get name() { return m.nav_pulse(); },        icon: "activity",  href: "/pulse",     featureKey: "dashboard", beta: false, wip: false },
  { get name() { return m.nav_inbox(); },             icon: "inbox",     href: "/notifications", beta: false, wip: false },
  { get name() { return m.nav_updates(); },           icon: "newspaper", href: "/updates",       beta: false, wip: false },
  { get name() { return m.nav_analytics(); },         icon: "pie-chart", href: "/analytics", featureKey: "analytics", beta: false, wip: false, plan: "freemium" },
  // Avis pour qui voit le salon des avis sans avoir Tickets (masqué sinon, voir navigation).
  { get name() { return m.nav_ticket_reviews(); },     icon: "star",      href: "/ticket-reviews", featureKey: "ticket_reviews", beta: false, wip: false },
];

export const moderationItems: PageConfig[] = [
  { get name() { return m.nav_members(); },             icon: "users",         href: "/members",            featureKey: "members", beta: false, wip: false },
  { get name() { return m.nav_invitations(); },         icon: "mail",          href: "/invitations",        featureKey: "members", beta: false, wip: false },
  { get name() { return m.nav_discord_logs(); },        icon: "file-text",     href: "/logs",              featureKey: "logs", beta: false, wip: false },
  { get name() { return m.nav_message_search(); },  icon: "search",        href: "/message-search",    featureKey: "logs", beta: false, wip: false },
  { get name() { return m.nav_forms(); },         icon: "clipboard",     href: "/forms",             featureKey: "custom_forms", beta: false, wip: false },
];

/**
 * Groupe Securite : une page-hub puis quatre pages thematiques, chacune
 * decoupee en onglets. Le decoupage suit le cycle de vie d'une menace
 * (entree -> contenu -> identite -> suite donnee) plutot que l'historique
 * des modules, qui avait disperse une meme fonction sur plusieurs pages.
 *
 * Les pseudos et les appels de ban sont des onglets de Filtres et de
 * Sanctions : leurs entrees restent declarees (droits d'acces, palette) mais
 * quittent le menu, qui depassait sept lignes.
 * AegisAI a quitte les onglets de Filtres pour sa propre page : reglages,
 * file de revue et modules derives en faisaient une page dans la page.
 */
export const securityItems: PageConfig[] = [
  { get name() { return m.nav_security_overview(); },  icon: "shieldcheck",   href: "/security",           featureKey: "raid_protection", beta: false, wip: false },
  { get name() { return m.nav_security_quick_setup(); }, icon: "sparkles",    href: "/security/quick-setup", featureKey: "automod", beta: false, wip: false, hidden: true },
  { get name() { return m.nav_security_antiraid(); },  icon: "shieldwarning", href: "/security/anti-raid", featureKey: "raid_protection", beta: false, wip: false },
  { get name() { return m.nav_security_filters(); },   icon: "shield-alert",  href: "/security/filters",   featureKey: "automod", beta: false, wip: false },
  { get name() { return m.nav_nicknames(); },          icon: "user",          href: "/security/filters/nicknames", featureKey: "nickname_moderation", beta: false, wip: false, hidden: true },
  { get name() { return m.nav_aegis(); },              icon: "eye",           href: "/security/aegis",     featureKey: "automod", beta: false, wip: false, plan: "plus" },
  { get name() { return m.nav_security_accounts(); },  icon: "shield",        href: "/security/accounts",  featureKey: "double_accounts", beta: false, wip: false },
  { get name() { return m.nav_security_sanctions(); }, icon: "alert-triangle",href: "/security/sanctions", featureKey: "sanctions", beta: false, wip: false },
  { get name() { return m.nav_ban_appeals(); },        icon: "gavel",         href: "/security/sanctions/appeals", featureKey: "ban_appeals", beta: false, wip: false, hidden: true },
];

/**
 * Anciennes URL -> nouvel onglet. Sert a la fois aux redirections de routes
 * et a la reecriture des favoris deja enregistres en localStorage.
 *
 * `/security/verification` n'a jamais ete une page : c'est l'adresse que le
 * registre declare pour le module « Verification de securite », donc celle du
 * bouton « Configurer » du catalogue. Elle mene a l'onglet qui porte vraiment
 * ces reglages, au lieu de ne mener nulle part.
 */
export const SECURITY_LEGACY_REDIRECTS: Record<string, string> = {
  '/automod':               '/security/filters',
  '/raid-protection':       '/security/anti-raid',
  '/security-audit':        '/security',
  '/double-accounts':       '/security/accounts',
  '/detections':            '/security/accounts/detections',
  '/nickname-moderation':   '/security/filters/nicknames',
  '/sanctions':             '/security/sanctions',
  '/appeals':               '/security/sanctions/appeals',
  '/admin-lock':            '/security/sanctions/admin-approval',
  '/security/verification': '/security/accounts/verification',
  '/security/filters/ai':   '/security/aegis',
};

/**
 * Resout une URL heritee vers sa destination, en conservant les segments
 * d'onglet qui suivent la base (`/double-accounts/network` -> `/security/accounts/network`).
 */
export function resolveSecurityRedirect(path: string): string | null {
  const direct = SECURITY_LEGACY_REDIRECTS[path];
  if (direct) return direct;

  for (const [legacy, target] of Object.entries(SECURITY_LEGACY_REDIRECTS)) {
    if (path.startsWith(`${legacy}/`)) {
      return `${target}/${path.slice(legacy.length + 1)}`;
    }
  }
  return null;
}

/**
 * Pages fondues dans l'onglet d'une autre, ou renommees. Leurs routes redirigent vers
 * l'onglet (App.svelte) ; cette table sert aux favoris et recents deja
 * enregistres, qui doivent viser une entree du menu et non un onglet.
 */
export const MERGED_PAGE_REDIRECTS: Record<string, string> = {
  '/meetings': '/planning',
  '/absences': '/planning',
  '/transcripts-list': '/tickets',
  '/workflows': '/triggers',
  '/welcome': '/announcement',
};

/** Ancienne URL d'une page de menu -> son adresse actuelle, sinon null. */
export function resolveLegacyHref(path: string): string | null {
  return resolveSecurityRedirect(path) ?? MERGED_PAGE_REDIRECTS[path] ?? null;
}

export const levelingItems: PageConfig[] = [
  { get name() { return m.nav_leveling(); },       icon: "chevrons-up",   href: "/leveling",         featureKey: "leveling", beta: false, wip: false },
  { get name() { return m.nav_prestige(); },            icon: "crown",         href: "/prestige",         featureKey: "prestige", beta: false, wip: false },
  { get name() { return m.nav_seasons(); },             icon: "flag",          href: "/seasons",          featureKey: "seasons", beta: false, wip: false },
  { get name() { return m.nav_reputation(); },          icon: "award",         href: "/reputation",       featureKey: "reputation", beta: false, wip: false },
  { get name() { return m.nav_clans(); },               icon: "swords",        href: "/clans",            featureKey: "clans", beta: false, wip: false },
  { get name() { return m.nav_drops(); },               icon: "arrow-down-box", href: "/drops",            featureKey: "drops", beta: false, wip: false },
];

export const economyItems: PageConfig[] = [
  // En tete du groupe : un rythme touche aux gains, au delai du daily et a l'energie a la
  // fois, il ne releve donc d'aucun onglet de la page, et c'est par la qu'on commence.
  { get name() { return m.nav_economy_quick_setup(); }, icon: "sparkles", href: "/economy-setup",    featureKey: "economy",  beta: false, wip: false, hidden: true },
  { get name() { return m.nav_economy(); },      icon: "coins",         href: "/economy",          featureKey: "economy",  beta: false, wip: false },
  { get name() { return m.nav_rpg(); },          icon: "gamepad-2",     href: "/rpg",              featureKey: "economy",  beta: false, wip: false },
  { get name() { return m.nav_archipelago(); },  icon: "sailboat",      href: "/archipelago",      featureKey: "archipelago",  beta: true, wip: false },
  { get name() { return m.nav_marketplace(); },              icon: "shopping-bag",  href: "/marketplace",      featureKey: "marketplace",  beta: false, wip: false },
  { get name() { return m.nav_quests(); },              icon: "target",        href: "/quests",           featureKey: "quests",  beta: false, wip: false },
];

/**
 * Communaute et Communication etaient un seul groupe de treize lignes : au-dela
 * de sept, on ne parcourt plus un menu, on le fouille. Le decoupage suit ce que
 * l'on vient faire : faire vivre le serveur (ici) ou y publier (ci-dessous).
 */
export const communityItems: PageConfig[] = [
  { get name() { return m.nav_events(); },          icon: "zap",           href: "/events",            featureKey: "events", beta: false, wip: false },
  { get name() { return m.nav_giveaways(); },           icon: "sparkles",      href: "/giveaways",        featureKey: "giveaways", beta: false, wip: false },
  { get name() { return m.nav_lottery(); },             icon: "ticket",        href: "/lotteries",        featureKey: "lottery", beta: false, wip: false },
  // Les tournois sont un type d'événement : on les ouvre depuis les onglets de la page Événements.
  { get name() { return m.nav_tournaments(); },         icon: "trophy",        href: "/tournaments",      featureKey: "tournaments", beta: true, wip: false, hidden: true },
  { get name() { return m.nav_birthdays(); },           icon: "gift",          href: "/birthdays",        featureKey: "birthdays", beta: true, wip: false },
  { get name() { return m.nav_daily_questions(); },     icon: "HelpCircle",  href: "/daily-questions",  featureKey: "events", beta: true, wip: false },
  { get name() { return m.nav_suggestions(); },         icon: "thumbs-up",     href: "/suggestions",      featureKey: "suggestions", beta: false, wip: false },
  { get name() { return m.nav_reaction_roles(); },      icon: "mouse-pointer", href: "/reaction-roles",   featureKey: "reaction_roles", beta: false, wip: false },
  { get name() { return m.nav_starboard(); },           icon: "bookmark",      href: "/starboard",        featureKey: "starboard", beta: true, wip: false },
  { get name() { return m.nav_fun_channels(); },          icon: "smile",         href: "/fun",              featureKey: "fun",  beta: false, wip: false },
  { get name() { return m.nav_confessions(); },         icon: "message-circle", href: "/confessions",     featureKey: "confessions", beta: true, wip: false },
  { get name() { return m.nav_triggers(); },        icon: "git-branch",    href: "/triggers",         featureKey: "workflows", beta: false, wip: false },
];

export const communicationItems: PageConfig[] = [
  { get name() { return m.nav_announcements(); }, icon: "megaphone",    href: "/announcement",     featureKey: "welcome_goodbye", beta: false, wip: false },
  { get name() { return m.nav_campaigns(); },       icon: "send",         href: "/campaigns",        featureKey: "campaigns", beta: true, wip: false },
  { get name() { return m.nav_regulation(); },           icon: "book",          href: "/regulation",       featureKey: "regulation", beta: false, wip: false },
  { get name() { return m.nav_news(); },    icon: "rss",           href: "/news",             featureKey: "news", beta: false, wip: false },
  { get name() { return m.nav_social_networks(); },     icon: "share-2",       href: "/social-networks",  featureKey: "social_networks", beta: false, wip: false },
  { get name() { return m.nav_site(); },    icon: "globe",         href: "/site",             featureKey: "site", beta: true, wip: false },
];

export const staffItems: PageConfig[] = [
  { get name() { return m.nav_staff_directory(); },            icon: "user-check",    href: "/staff-management/members", featureKey: "staff_directory", beta: false, wip: false },
  { get name() { return m.nav_staff_hierarchy(); },  icon: "layers",        href: "/staff-management/roles",   featureKey: "staff_roles", beta: false, wip: false },
  { get name() { return m.nav_recruitment(); },         icon: "user-plus",     href: "/recruitment",      featureKey: "recruitment", beta: false, wip: false },
  { get name() { return m.nav_tickets(); }, icon: "message-square",href: "/tickets",          featureKey: "tickets", beta: false, wip: false },
// { name: m.nav_staff_evaluations(),   icon: "award",         href: "/evaluations",      featureKey: "staff_directory", beta: true, wip: false },
  { get name() { return m.nav_tutoring(); },             icon: "book-open",     href: "/tutoring",         featureKey: "tutoring", beta: false, wip: false },
  { get name() { return m.wb_title(); },                icon: "heart",         href: "/wellbeing",        featureKey: "wellbeing", beta: true, wip: false },
  { get name() { return m.nav_planning(); },            icon: "calendar",      href: "/planning",         featureKey: "absences", beta: false, wip: false },
  { get name() { return m.nav_doing_lists(); },         icon: "list-checks",   href: "/doing-lists",      featureKey: "doing_lists", beta: true, wip: false },
  // Sondages et Discipline sont des onglets de la page staff : ils quittent le
  // menu (huit lignes, une de trop) mais restent dans la palette et les onglets.
  { get name() { return m.nav_polls(); },            icon: "bar-chart",     href: "/staff-management/polls",    featureKey: "polls", beta: false, wip: false, hidden: true },
  { get name() { return m.nav_discipline(); },          icon: "alert-circle",  href: "/staff-management/warnings", featureKey: "discipline", beta: false, wip: false, hidden: true },
];

export const crossServerItems: PageConfig[] = [
  { get name() { return m.nav_channel_links(); },        icon: "link",          href: "/channel-links",      featureKey: "channel_links", beta: false, wip: false },
  { get name() { return m.nav_staff_servers(); },         icon: "server",        href: "/staff-server",       featureKey: "staff_server", beta: false, wip: false },
];

export const configItems: PageConfig[] = [
  { get name() { return m.nav_management_center(); },   icon: "sliders-horizontal", href: "/management",           featureKey: "centralized_config", beta: false, wip: false },
  { get name() { return m.nav_modules(); },             icon: "package",       href: "/modules",              featureKey: "modules", beta: false, wip: false },
  { get name() { return m.nav_channel_health(); },        icon: "radar",         href: "/channel-health",       featureKey: "channel_health", beta: true, wip: false },
  { get name() { return m.nav_channels(); },              icon: "hash",          href: "/channels-management",  featureKey: "auto_thread", beta: false, wip: false },
  { get name() { return m.nav_ai_features(); },        icon: "lightbulb",      href: "/ai-features",          featureKey: "settings", beta: false, wip: false, plan: "plus" },
  { get name() { return m.nav_commands(); },           icon: "terminal",      href: "/command-access",       featureKey: "commands", beta: false, wip: false },
  { get name() { return m.nav_backups(); },         icon: "archive",        href: "/backups",              featureKey: "settings", beta: false, wip: false },
  { get name() { return m.nav_schedules(); },      icon: "clock",         href: "/schedules",            featureKey: "settings", beta: false, wip: false },
  { get name() { return m.nav_public_pages(); },    icon: "panel-left-open", href: "/public-pages",         featureKey: "settings", beta: false, wip: false },
];

/** Ce qui relie Kotbo a l'exterieur : agents, services tiers, autres serveurs. */
export const integrationItems: PageConfig[] = [
  { get name() { return m.nav_mcp_api(); },             icon: "cpu",           href: "/mcp-settings",         featureKey: "mcp_integrations", beta: false, wip: false, plan: "plus" },
  { get name() { return m.nav_outgoing_webhooks(); },   icon: "arrow-up-right", href: "/webhooks",             featureKey: "settings", beta: true, wip: false },
  { get name() { return m.nav_extensions(); },          icon: "puzzle",           href: "/extensions",           featureKey: "settings", beta: true, wip: false },
  { get name() { return m.nav_network(); },             icon: "network",       href: "/network",              featureKey: "settings", beta: false, wip: false, plan: "plus" },
];

// Outils de fabrication, sans réglage de module : leur propre groupe plutôt
// qu'une ligne de plus dans un groupe qui en compte déjà sept.
export const studioItems: PageConfig[] = [
  { get name() { return m.nav_studio(); },              icon: "palette",       href: "/studio",               featureKey: "settings", beta: true, wip: false, adminOnly: true },
  { get name() { return m.nav_stickers(); },            icon: "sticker",       href: "/stickers",             featureKey: "settings", beta: true, wip: false, adminOnly: true },
  { get name() { return m.nav_posters(); },             icon: "camera",        href: "/posters",              featureKey: "absences", beta: true, wip: false },
  { get name() { return m.nav_role_colors(); },         icon: "pipette",       href: "/role-colors",          featureKey: "settings", beta: true, wip: false, adminOnly: true },
  { get name() { return m.nav_channel_names(); },       icon: "type",          href: "/channel-names",        featureKey: "settings", beta: true, wip: false, adminOnly: true },
  { get name() { return m.nav_embeds(); },              icon: "file-plus",     href: "/embed-builder",    featureKey: "embed_builder", beta: false, wip: false },
  { get name() { return m.nav_banners(); },             icon: "image",         href: "/banners",              featureKey: "embed_builder", beta: true, wip: false },
];

export const otherPages: PageConfig[] = [
  { get name() { return m.nav_administration(); },      icon: "lock",          href: "/admin",                beta: false, wip: false },
  // Hors des groupes de navigation : la facturation vit en bas de la barre
  // laterale, au-dessus du profil, comme l'entree Administration. Elle ne
  // s'affiche pas pour tout le monde (le payeur, l'administrateur, ou tout le
  // staff quand le serveur l'a autorise), et `featureKey: "settings"` - un
  // module du coeur - garantit qu'un serveur sans abonnement peut encore
  // l'atteindre pour souscrire.
  { get name() { return m.nav_billing(); },             icon: "credit-card",   href: "/billing",              featureKey: "settings", beta: false, wip: false },
  { get name() { return m.nav_my_profile(); },          icon: "user",          href: "/profile",              beta: false, wip: false },
  { get name() { return m.nav_user_settings(); }, icon: "settings",   href: "/userSettings",         beta: false, wip: false },
];

export const allPages: PageConfig[] = [
  ...generalItems,
  ...moderationItems,
  ...securityItems,
  ...levelingItems,
  ...economyItems,
  ...communityItems,
  ...communicationItems,
  ...staffItems,
  ...crossServerItems,
  ...configItems,
  ...integrationItems,
  ...studioItems,
  ...otherPages
];

/**
 * Clef de fonctionnalite qui garde une route, deduite de la barre laterale.
 *
 * App.svelte tenait sa propre table `chemin -> clef`, ecrite a la main a cote
 * de celle-ci. Les deux ont derive : ni `/prestige`, ni `/seasons`, ni
 * `/clans`, ni `/drops`, ni `/forms`, ni `/message-search`, ni
 * `/transcripts-list` n'y figuraient, et ces pages restaient ouvertes a
 * n'importe quel role. La barre laterale devient la source unique.
 *
 * `/billing` est l'exception : sa visibilite melange le niveau Discord, le
 * payeur enregistre et un reglage du serveur, calcules par l'API. La rabattre
 * sur « Parametres » fermerait la page au payeur non administrateur.
 */
const FEATURE_KEY_EXEMPT_PATHS = new Set(['/billing']);

export function resolvePageFeatureKey(path: string): string | null {
  const ordered = [...allPages].sort((a, b) => b.href.length - a.href.length);

  for (const page of ordered) {
    if (!page.featureKey) continue;
    const pPath = page.href.split('?')[0];
    if (FEATURE_KEY_EXEMPT_PATHS.has(pPath)) continue;
    if (path === pPath || (pPath !== '/' && path.startsWith(`${pPath}/`))) {
      return page.featureKey;
    }
  }
  return null;
}

export function getPageStatus(path: string, url: string = path): { beta: boolean; wip: boolean; name: string; wipMessage?: string } | null {
  // Le prefixe le plus long gagne : sans cela `/security` capterait
  // `/security/anti-raid` et la banniere afficherait le mauvais titre.
  const ordered = [...allPages].sort((a, b) => b.href.length - a.href.length);

  for (const page of ordered) {
    const [pPath, pQuery] = page.href.split('?');
    if (pQuery) {
      if (path === pPath && url.includes(pQuery)) {
        return { beta: isPageBeta(page), wip: isPageWip(page), name: page.name, wipMessage: page.wipMessage };
      }
    } else {
      if (path === pPath || (pPath !== '/' && path.startsWith(`${pPath}/`))) {
        return { beta: isPageBeta(page), wip: isPageWip(page), name: page.name, wipMessage: page.wipMessage };
      }
    }
  }
  return null;
}

/**
 * Adresses du menu, sans leur eventuelle requete. Fixes : calculees une fois.
 * Sans les pages `hidden` : absentes du menu, elles eteignaient leur parente
 * (Filtres sur /security/filters/nicknames) sans rien allumer a sa place.
 */
const NAV_BASE_PATHS = allPages.filter((page) => !page.hidden).map((page) => page.href.split('?')[0]);

/**
 * La page staff n'a pas d'entree a sa racine, seulement deux de ses onglets :
 * l'annuaire s'allume pour les autres (sondages, discipline, liste noire).
 */
const SHARED_PAGE_ROOTS: Record<string, string> = {
  '/staff-management/members': '/staff-management',
};

/**
 * Shared active-route test so sidebar and sheet always agree on highlighting.
 *
 * L'entree la plus precise gagne : sans cela `/security` restait allume sur
 * `/security/anti-raid` et deux entrees du meme groupe s'eclairaient ensemble.
 * Une entree sans voisine plus longue garde son prefixe, et les sous-pages
 * absentes du menu - `/admin/servers`, un onglet - continuent d'allumer leur
 * entree parente.
 */
export function isActiveNavItem(href: string, path: string, url: string): boolean {
  if (href === '/') return path === '/';
  const [base, query] = href.split('?');
  if (query) return path === base && url.includes(query);
  if (path === base) return true;
  // Les tournois sont des onglets de la page Événements.
  if (base === '/events' && (path === '/tournaments' || path.startsWith('/tournaments/'))) return true;
  const root = SHARED_PAGE_ROOTS[base] ?? base;
  if (path !== root && !path.startsWith(`${root}/`)) return false;

  return !NAV_BASE_PATHS.some(
    (candidate) => candidate.length > root.length
      && (path === candidate || path.startsWith(`${candidate}/`)),
  );
}
