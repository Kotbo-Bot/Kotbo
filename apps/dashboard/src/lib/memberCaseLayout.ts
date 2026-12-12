/**
 * Disposition des onglets de la fiche membre, par rôle du staff : le
 * catalogue des onglets réglables et la logique des règles. Partagé par la
 * fiche (qui applique la règle du lecteur) et les Réglages du serveur (qui
 * la règlent). Le bot tient la même liste dans `MEMBER_CASE_TABS`.
 */
import { m } from './i18n';

export type LayoutRule = { name: string; roleIds: string[]; tabOrder: string[]; hiddenTabs: string[] };
type Layout = Pick<LayoutRule, 'tabOrder' | 'hiddenTabs'>;

/** Section des Réglages du serveur où se règle la disposition. */
export const MEMBER_CASE_LAYOUT_SECTION = 'fiche-membre';
export const MEMBER_CASE_LAYOUT_SETTINGS_PATH = `/management/${MEMBER_CASE_LAYOUT_SECTION}`;

/** Onglet jamais masquable : la fiche garde toujours son point d'entrée. */
export const ALWAYS_VISIBLE_TAB = 'resume';

/** Onglets réglables, dans l'ordre par défaut de la fiche. */
export const MEMBER_CASE_LAYOUT_TABS = [
  { id: 'resume', icon: 'layout', label: () => m.mcm_tab_summary() },
  { id: 'identite', icon: 'user', label: () => m.mcm_tab_identity() },
  { id: 'activite', icon: 'trending-up', label: () => m.mcm_tab_activity() },
  { id: 'analytics', icon: 'bar-chart-2', label: () => m.mcm_tab_analytics() },
  { id: 'contenu', icon: 'message-square', label: () => m.anx_member_content_tab() },
  { id: 'messages', icon: 'message-square', label: () => m.mcm_tab_messages() },
  { id: 'logs', icon: 'history', label: () => m.mcm_tab_logs() },
  { id: 'sanctions', icon: 'hammer', label: () => m.mcm_tab_sanctions() },
  { id: 'candidatures', icon: 'user-check', label: () => m.mcm_tab_candidates() },
  { id: 'invites', icon: 'mail', label: () => m.mcm_tab_invites() },
  { id: 'connexions', icon: 'link', label: () => m.mcm_tab_connections() },
  { id: 'linked_accounts', icon: 'link-2', label: () => m.mcm_tab_linked() },
  { id: 'notes', icon: 'edit-3', label: () => m.mcm_tab_notes() },
  { id: 'wellbeing', icon: 'heart', label: () => m.wb_tab_label() },
] as const;

export type LayoutTab = (typeof MEMBER_CASE_LAYOUT_TABS)[number];

/**
 * Range des onglets selon une disposition : ceux qu'elle classe d'abord, les
 * autres à la suite dans leur ordre d'origine. Les onglets masqués sont
 * retirés, sauf demande contraire ; le résumé ne l'est jamais.
 */
export function arrangeTabs<T extends { id: string }>(tabs: readonly T[], layout: Layout | null, { keepHidden = false } = {}): T[] {
  const rank = (id: string) => {
    const index = layout?.tabOrder.indexOf(id) ?? -1;
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  return tabs
    .map((tab, index) => ({ tab, index }))
    .filter(({ tab }) => keepHidden || tab.id === ALWAYS_VISIBLE_TAB || !layout?.hiddenTabs.includes(tab.id))
    .sort((a, b) => rank(a.tab.id) - rank(b.tab.id) || a.index - b.index)
    .map(({ tab }) => tab);
}

/** Tous les onglets d'une règle, masqués compris, dans son ordre. */
export function orderedTabs(rule: Layout): LayoutTab[] {
  return arrangeTabs(MEMBER_CASE_LAYOUT_TABS, rule, { keepHidden: true });
}

/** Ce que montre la fiche avec cette règle ; sans règle, tout. */
export function visibleTabs(rule: Layout | null): LayoutTab[] {
  return arrangeTabs(MEMBER_CASE_LAYOUT_TABS, rule);
}

/** Nouvel ordre complet après avoir échangé un onglet avec son voisin. */
export function moveTab(rule: Layout, id: string, delta: -1 | 1): string[] {
  const ids = orderedTabs(rule).map((tab) => tab.id as string);
  const from = ids.indexOf(id);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= ids.length) return ids;
  [ids[from], ids[to]] = [ids[to], ids[from]];
  return ids;
}

/** Onglets masqués après avoir basculé celui-ci. */
export function toggleTab(rule: Layout, id: string): string[] {
  if (id === ALWAYS_VISIBLE_TAB) return [...rule.hiddenTabs];
  return rule.hiddenTabs.includes(id) ? rule.hiddenTabs.filter((tab) => tab !== id) : [...rule.hiddenTabs, id];
}

/** Règle appliquée à qui porte ces rôles : la première qui en contient un (comme le bot). */
export function ruleForRoles<R extends Pick<LayoutRule, 'roleIds'>>(rules: readonly R[], roleIds: readonly string[]): R | null {
  return rules.find((rule) => rule.roleIds.some((id) => roleIds.includes(id))) ?? null;
}

/** Déplace une règle d'un cran : l'ordre décide laquelle s'applique. */
export function moveRule<R>(rules: readonly R[], index: number, delta: -1 | 1): R[] {
  const next = [...rules];
  const to = index + delta;
  if (index < 0 || index >= next.length || to < 0 || to >= next.length) return next;
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}
