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

/** Sous-réglages de l'onglet Configuration, ouverts par `/tickets/config#id` (palette Ctrl+K). */
export const TICKET_SETTING_SECTIONS = [
  { id: 'channels', icon: 'users', label: () => m.e1_tickets_sec_channels_title() },
  { id: 'gatekeeping', icon: 'shield', label: () => m.e1_tickets_sec_gatekeeping_title() },
  { id: 'quotas', icon: 'sliders', label: () => m.tq_title() },
  { id: 'sla', icon: 'clock', label: () => m.th_sla_section_title() },
  { id: 'inactivity', icon: 'bell', label: () => m.e1_tickets_sec_inactivity_title() },
  { id: 'hours', icon: 'clock', label: () => m.tkh_section_title(), keywords: 'horaire heures ouverture hours' },
  { id: 'ai', icon: 'sparkles', label: () => m.tkai_section_title() },
  { id: 'kb', icon: 'file-text', label: () => m.kbl_section_title() },
  { id: 'embed', icon: 'message-square', label: () => m.e1_tickets_sec_embed_title(), keywords: 'apparence des messages embed panneau' },
  { id: 'welcome', icon: 'sparkles', label: () => m.e1_tickets_sec_welcome_title(), keywords: 'apparence des messages bienvenue' },
  { id: 'recording', icon: 'info', label: () => m.tn_section_title() },
  { id: 'satisfaction', icon: 'star', label: () => m.e1_tickets_sec_satisfaction_title() },
  { id: 'archive', icon: 'archive', label: () => m.e1_tickets_cfg_archive_title() },
  { id: 'storage', icon: 'archive', label: () => m.tks_section_title() },
  { id: 'github', icon: 'link', label: () => m.tkgh_section_title() },
  { id: 'external', icon: 'link', label: () => m.tkc2_external_title(), keywords: 'web email e-mail mail formulaire' },
  { id: 'types', icon: 'sliders', label: () => m.e1_tickets_sec_types_title() },
] as const;

export type TicketSettingSection = (typeof TICKET_SETTING_SECTIONS)[number]['id'];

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
