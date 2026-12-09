/**
 * Sur téléphone, les sept onglets des tickets tiennent en quatre sections : une rangée
 * de sept se coupait au bord de l'écran. Stats et Outils regroupent leurs onglets,
 * choisis dans une seconde rangée.
 */
import { m } from './i18n';

export type TicketTab = 'tickets' | 'performance' | 'transcripts' | 'satisfaction' | 'macros' | 'blacklist' | 'config';

export const TICKET_SECTIONS: ReadonlyArray<{ id: string; tabs: readonly TicketTab[]; label: () => string }> = [
  { id: 'tickets', tabs: ['tickets'], label: () => m.e1_tickets_tab_tickets() },
  { id: 'stats', tabs: ['performance', 'satisfaction'], label: () => m.tkt3_section_stats() },
  { id: 'tools', tabs: ['transcripts', 'macros', 'blacklist'], label: () => m.tkt3_section_tools() },
  { id: 'config', tabs: ['config'], label: () => m.e1_tickets_tab_config() },
];

export function sectionOf(tab: TicketTab): number {
  return TICKET_SECTIONS.findIndex((section) => section.tabs.includes(tab));
}

/** Dernier onglet vu dans chaque section : y revenir rouvre celui-là, pas toujours le premier. */
const lastSeen = new Map<number, TicketTab>();

export function rememberTab(tab: TicketTab) {
  lastSeen.set(sectionOf(tab), tab);
}

export function tabForSection(index: number): TicketTab {
  return lastSeen.get(index) ?? TICKET_SECTIONS[index].tabs[0];
}

export function forgetTabs() {
  lastSeen.clear();
}
