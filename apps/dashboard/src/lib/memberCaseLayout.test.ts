import { describe, expect, test } from 'bun:test';
import {
  MEMBER_CASE_LAYOUT_TABS,
  moveRule,
  moveTab,
  orderedTabs,
  ruleForRoles,
  toggleTab,
  visibleTabs,
  type LayoutRule,
} from './memberCaseLayout';

const rule = (extra: Partial<LayoutRule> = {}): LayoutRule => ({ name: 'Règle', roleIds: [], tabOrder: [], hiddenTabs: [], ...extra });
const ids = (tabs: ReadonlyArray<{ id: string }>) => tabs.map((tab) => tab.id);
const DEFAULT_IDS = ids(MEMBER_CASE_LAYOUT_TABS);

describe('catalogue des onglets', () => {
  test('le résumé ouvre la fiche, chaque onglet a une icône', () => {
    expect(DEFAULT_IDS[0]).toBe('resume');
    expect(new Set(DEFAULT_IDS).size).toBe(DEFAULT_IDS.length);
    expect(MEMBER_CASE_LAYOUT_TABS.every((tab) => tab.icon)).toBe(true);
  });
});

describe('orderedTabs', () => {
  test('sans ordre enregistré, l\'ordre par défaut', () => {
    expect(ids(orderedTabs(rule()))).toEqual(DEFAULT_IDS);
  });

  test('les onglets classés passent devant, les autres suivent dans l\'ordre par défaut', () => {
    const order = ids(orderedTabs(rule({ tabOrder: ['notes', 'sanctions'] })));
    expect(order.slice(0, 2)).toEqual(['notes', 'sanctions']);
    expect(order.slice(2)).toEqual(DEFAULT_IDS.filter((id) => id !== 'notes' && id !== 'sanctions'));
  });
});

describe('visibleTabs', () => {
  test('sans règle, la fiche est complète', () => {
    expect(ids(visibleTabs(null))).toEqual(DEFAULT_IDS);
  });

  test('retire les onglets masqués mais jamais le résumé', () => {
    const visible = ids(visibleTabs(rule({ hiddenTabs: ['logs', 'resume'] })));
    expect(visible).not.toContain('logs');
    expect(visible).toContain('resume');
  });
});

describe('moveTab', () => {
  test('échange un onglet avec son voisin et fige l\'ordre complet', () => {
    const order = moveTab(rule(), 'identite', -1);
    expect(order.slice(0, 2)).toEqual(['identite', 'resume']);
    expect(order).toHaveLength(DEFAULT_IDS.length);
  });

  test('aux extrémités, rien ne bouge', () => {
    expect(moveTab(rule(), 'resume', -1)).toEqual(DEFAULT_IDS);
    expect(moveTab(rule(), DEFAULT_IDS.at(-1)!, 1)).toEqual(DEFAULT_IDS);
  });
});

describe('toggleTab', () => {
  test('masque puis réaffiche un onglet', () => {
    const hidden = toggleTab(rule(), 'logs');
    expect(hidden).toEqual(['logs']);
    expect(toggleTab(rule({ hiddenTabs: hidden }), 'logs')).toEqual([]);
  });

  test('le résumé ne se masque pas', () => {
    expect(toggleTab(rule(), 'resume')).toEqual([]);
  });
});

describe('ruleForRoles', () => {
  const rules = [rule({ name: 'Modération', roleIds: ['1', '2'] }), rule({ name: 'Staff', roleIds: ['2', '3'] })];

  test('la première règle qui contient un des rôles s\'applique', () => {
    expect(ruleForRoles(rules, ['2'])?.name).toBe('Modération');
    expect(ruleForRoles(rules, ['3'])?.name).toBe('Staff');
  });

  test('aucun rôle commun : pas de règle', () => {
    expect(ruleForRoles(rules, ['9'])).toBeNull();
    expect(ruleForRoles(rules, [])).toBeNull();
  });
});

describe('moveRule', () => {
  const rules = [rule({ name: 'A' }), rule({ name: 'B' }), rule({ name: 'C' })];

  test('déplace une règle d\'un cran sans toucher aux autres', () => {
    expect(moveRule(rules, 2, -1).map((r) => r.name)).toEqual(['A', 'C', 'B']);
    expect(moveRule(rules, 0, 1).map((r) => r.name)).toEqual(['B', 'A', 'C']);
  });

  test('aux extrémités, la liste reste la même', () => {
    expect(moveRule(rules, 0, -1).map((r) => r.name)).toEqual(['A', 'B', 'C']);
    expect(moveRule(rules, 2, 1).map((r) => r.name)).toEqual(['A', 'B', 'C']);
  });
});
