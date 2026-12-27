import { describe, expect, test } from 'bun:test';
import * as m from '../../lib/paraglide/messages.js';
import { tournamentActionRows, type MessageEntrant, type MessageTournament } from '../../services/features/tournaments/tournamentMessage.js';
import { actionsOf } from '../helpers/actionNodes.js';

const locale = 'fr' as const;
const STAFF = m.action_menu_staff({}, { locale });
const MEMBER = m.action_menu_member({}, { locale });
const player: MessageEntrant = { id: 'e1', userId: 'u1', name: 'Ana' };

function actions(overrides: Partial<MessageTournament>, entrants = [player], betsAvailable = false) {
  const tournament: MessageTournament = {
    id: 't1', title: 'Coupe', description: '', status: 'RUNNING', maxEntrants: 0, requiredRoleIds: [], voteMinutes: 0, teamSize: 1, ...overrides,
  };
  return actionsOf({ components: tournamentActionRows(tournament, entrants, locale, 'https://example.com/t1', betsAvailable) });
}

describe('actions d’un tournoi', () => {
  test('en cours, résultats et pronostics sont dans la section staff', () => {
    expect(actions({}, [player], true)).toMatchObject({ buttons: ['mymatch'], menu: [{ label: STAFF, actions: ['report', 'bets'] }] });
  });

  test('sans le module Paris, seul le résultat est proposé', () => {
    expect(actions({}).menu).toEqual([{ label: STAFF, actions: ['report'] }]);
  });

  test('à l’inscription, se désinscrire est dans le menu', () => {
    expect(actions({ status: 'REGISTRATION' })).toMatchObject({ buttons: ['join'], menu: [{ label: MEMBER, actions: ['leave'] }] });
  });

  test('en équipes, créer et rejoindre restent visibles', () => {
    expect(actions({ status: 'REGISTRATION', teamSize: 3 })).toMatchObject({
      buttons: ['teamnew', 'teamjoin'], menu: [{ label: MEMBER, actions: ['teammine', 'leave'] }],
    });
  });

  test('terminé, il ne reste que le lien', () => {
    expect(actions({ status: 'FINISHED' })).toMatchObject({ buttons: [], menu: [] });
  });
});
