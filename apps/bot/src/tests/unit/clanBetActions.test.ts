import { describe, expect, test } from 'bun:test';
import * as m from '../../lib/paraglide/messages.js';
import { betActionRows, betSideRows, type FullBet } from '../../services/community/clanBetActions.js';
import { actionsOf } from '../helpers/actionNodes.js';

const locale = 'fr' as const;
const AUTHOR = m.action_menu_author({}, { locale });
const MEMBER = m.action_menu_member({}, { locale });
const STAFF = m.action_menu_staff({}, { locale });

function bet(overrides: Record<string, unknown>, joined = [1, 0], capacity: number | null = null): FullBet {
  return {
    id: 'b1', status: 'PENDING', shape: 'TEAMS', access: 'OPEN',
    sides: joined.map((count, position) => ({
      id: `s${position}`, position, label: `Camp ${position}`, capacity,
      participants: Array.from({ length: count }, () => ({ status: 'JOINED' })),
    })),
    ...overrides,
  } as unknown as FullBet;
}
const actions = (value: FullBet) => actionsOf({ components: betActionRows(value, locale) });

describe('actions d’un pari', () => {
  test('en cours, tout est dans la section staff', () => {
    expect(actions(bet({ status: 'ACTIVE' }))).toMatchObject({ buttons: [], menu: [{ label: STAFF, actions: ['resolve', 'void'] }] });
  });

  test('en attente, seuls les camps à rejoindre restent en boutons', () => {
    expect(actions(bet({}))).toMatchObject({
      buttons: ['join', 'join'],
      menu: [
        { label: AUTHOR, actions: ['cancel'] },
        { label: MEMBER, actions: ['leave'] },
        { label: STAFF, actions: ['void'] },
      ],
    });
  });

  test('au-delà de deux camps, un seul bouton ouvre le choix du camp', () => {
    const value = bet({}, [1, 0, 0]);
    expect(actions(value).buttons).toEqual(['pick']);
    expect(actionsOf({ components: betSideRows(value, locale) }).buttons).toEqual(['join', 'join', 'join']);
  });

  test('l’auteur peut lancer dès que deux camps sont occupés', () => {
    expect(actions(bet({}, [1, 1])).menu[0]).toEqual({ label: AUTHOR, actions: ['start', 'cancel'] });
  });

  test('un duel nominatif ne propose ni de quitter ni de lancer', () => {
    expect(actions(bet({ shape: 'DUEL', access: 'TARGETED' }, [1, 0], 1))).toMatchObject({
      buttons: ['accept', 'decline'],
      menu: [{ label: AUTHOR, actions: ['cancel'] }, { label: STAFF, actions: ['void'] }],
    });
  });

  test('un pari clos n’a plus d’action', () => {
    expect(betActionRows(bet({ status: 'RESOLVED' }), locale)).toHaveLength(0);
  });
});
