import { beforeEach, describe, expect, test } from 'bun:test';
import { TICKET_SECTIONS, forgetTabs, rememberTab, sectionOf, tabForSection, type TicketTab } from './ticketSections';

const ALL: TicketTab[] = ['tickets', 'performance', 'transcripts', 'satisfaction', 'macros', 'blacklist', 'config'];

describe('sections des tickets sur téléphone', () => {
  beforeEach(forgetTabs);

  test('chaque onglet appartient à une seule section', () => {
    for (const tab of ALL) expect(TICKET_SECTIONS.filter((s) => s.tabs.includes(tab))).toHaveLength(1);
    expect(TICKET_SECTIONS.flatMap((s) => s.tabs)).toHaveLength(ALL.length);
  });

  test('sectionOf donne le rang de la section', () => {
    expect(sectionOf('tickets')).toBe(0);
    expect(sectionOf('satisfaction')).toBe(1);
    expect(sectionOf('macros')).toBe(2);
    expect(sectionOf('config')).toBe(3);
  });

  test('revenir dans une section rouvre le dernier onglet vu, sinon le premier', () => {
    expect(tabForSection(2)).toBe('transcripts');
    rememberTab('blacklist');
    expect(tabForSection(2)).toBe('blacklist');
    expect(tabForSection(1)).toBe('performance');
  });
});
