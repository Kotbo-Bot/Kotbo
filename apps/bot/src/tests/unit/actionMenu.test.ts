import { describe, expect, test } from 'bun:test';
import { ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { actionMessage, actionRows, menuGroup, staffGroup } from '../../utils/actionMenu.js';
import * as m from '../../lib/paraglide/messages.js';
import { actionsOf } from '../helpers/actionNodes.js';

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
    expect(actionRows([], [menuGroup('Vide', [])])).toHaveLength(0);
    expect(actionsOf({ components: actionRows([button('a')], [menuGroup('Vide', [])]) })).toMatchObject({ buttons: ['a'], menu: [] });
  });

  test('le menu passe à la ligne quand cinq boutons occupent déjà la rangée', () => {
    const rows = actionRows(['a', 'b', 'c', 'd', 'e'].map(button), [staff]);
    expect(rows.map((row) => row.components.length)).toEqual([5, 1]);
  });

  test('les actions sont rangées dans le cadre de l’embed', () => {
    const payload = actionMessage(new EmbedBuilder().setTitle('Titre'), actionRows([button('a')], [staff]), 'Annonce');
    expect(payload.components).toHaveLength(2);
    expect(actionsOf({ components: [payload.components[1]] }).buttons).toEqual(['a']);
    expect(payload.allowedMentions).toEqual({ parse: [] });
  });
});
