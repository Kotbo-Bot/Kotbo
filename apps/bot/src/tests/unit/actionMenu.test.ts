import { describe, expect, test } from 'bun:test';
import { ButtonBuilder, ButtonStyle } from 'discord.js';
import { actionCard, actionRows, authorGroup, memberGroup, staffGroup } from '../../utils/actionMenu.js';
import * as m from '../../lib/paraglide/messages.js';
import { actionsOf, nodesOf } from '../helpers/actionNodes.js';

const locale = 'fr' as const;
const button = (id: string) => new ButtonBuilder().setCustomId(`t:${id}`).setLabel(id).setStyle(ButtonStyle.Secondary);
const staff = staffGroup(locale, [{ id: 't:resolve', label: 'Trancher', description: 'Administrateurs' }]);

describe('menu d’actions', () => {
  test('la section staff porte toujours le même titre et dit qui y a droit', () => {
    const { menu, staffItems } = actionsOf({ components: actionRows([], [staff]) });
    expect(menu).toEqual([{ label: m.action_menu_staff({}, { locale }), actions: ['resolve'] }]);
    expect(staffItems[0]?.description).toBe('Administrateurs');
  });

  test('un groupe vide est ignoré, et sans groupe il n’y a pas de menu', () => {
    expect(actionRows([], [memberGroup(locale, [])])).toHaveLength(0);
    expect(actionsOf({ components: actionRows([button('a')], [memberGroup(locale, [])]) })).toMatchObject({ buttons: ['a'], menu: [] });
  });

  test('les sections portent les mêmes titres partout', () => {
    const entry = { id: 't:x', label: 'X' };
    const { menu } = actionsOf({ components: actionRows([], [authorGroup(locale, [entry]), memberGroup(locale, [{ url: 'https://example.com', label: 'Lien' }]), staff]) });
    expect(menu.map((group) => group.label)).toEqual([
      m.action_menu_author({}, { locale }), m.action_menu_member({}, { locale }), m.action_menu_staff({}, { locale }),
    ]);
  });

  test('un troisième bouton visible est refusé', () => {
    expect(() => actionRows(['a', 'b', 'c'].map(button), [])).toThrow(RangeError);
  });

  test('le cadre porte le titre, le contenu, la ligne discrète puis les actions', () => {
    const payload = actionCard({
      color: 0, title: 'Titre', body: ['Corps', ''], meta: ['un', 'deux'], rows: actionRows([button('a')], [staff]), content: 'Annonce',
    });
    expect(nodesOf(payload).flatMap((node) => node.content ?? [])).toEqual(['Annonce', '### Titre', 'Corps', '-# un · deux']);
    expect(actionsOf({ components: [payload.components[1]] }).buttons).toEqual(['a']);
    expect(payload.allowedMentions).toEqual({ parse: [] });
  });
});
