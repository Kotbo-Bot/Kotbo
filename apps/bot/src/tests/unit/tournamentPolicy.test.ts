import { describe, expect, test } from 'bun:test';
import {
  TOURNAMENT_TITLE_MAX,
  orderTournamentEntrants,
  readTournamentPhases,
  sameTournamentRules,
  tournamentRegistrationBlocker,
  tournamentStartBlocker,
  tournamentStatusAfterResult,
  validateTournamentDetails,
} from '@kotbo/shared';

describe('détails d un tournoi', () => {
  test('titre requis et borné, description et places nettoyées', () => {
    expect(validateTournamentDetails({ title: '  ' })).toEqual({ error: 'TITLE_REQUIRED' });
    expect(validateTournamentDetails({ title: 'x'.repeat(TOURNAMENT_TITLE_MAX + 1) })).toEqual({ error: 'TITLE_TOO_LONG' });
    expect(validateTournamentDetails({ title: ' Coupe ', description: 7, maxEntrants: -3, requiredRoleIds: ['123456789012345678', 'nope'] })).toEqual({
      details: { title: 'Coupe', description: '', maxEntrants: 0, requiredRoleIds: ['123456789012345678'], scheduledAt: null },
    });
  });

  test('début prévu facultatif : une date lisible, sinon aucune', () => {
    const at = (scheduledAt: unknown) => {
      const read = validateTournamentDetails({ title: 'Coupe', scheduledAt });
      return 'details' in read ? read.details.scheduledAt : undefined;
    };
    expect(at('2027-03-01T18:00:00.000Z')).toEqual(new Date('2027-03-01T18:00:00.000Z'));
    expect(at(new Date('2027-03-01T18:00:00.000Z'))).toEqual(new Date('2027-03-01T18:00:00.000Z'));
    expect(at('pas une date')).toBeNull();
    expect(at('')).toBeNull();
    expect(at(null)).toBeNull();
    expect(at(undefined)).toBeNull();
  });
});

describe('inscription par le bouton', () => {
  const open = { status: 'REGISTRATION', entrantCount: 3, maxEntrants: 4, alreadyIn: false, hasRequiredRole: true };

  test('ouverte : rien ne bloque', () => {
    expect(tournamentRegistrationBlocker(open)).toBeNull();
  });

  test('fermée, déjà inscrit, complet, rôle manquant', () => {
    expect(tournamentRegistrationBlocker({ ...open, status: 'RUNNING' })).toBe('closed');
    expect(tournamentRegistrationBlocker({ ...open, alreadyIn: true })).toBe('already');
    expect(tournamentRegistrationBlocker({ ...open, entrantCount: 4 })).toBe('full');
    expect(tournamentRegistrationBlocker({ ...open, entrantCount: 400, maxEntrants: 0 })).toBeNull();
    expect(tournamentRegistrationBlocker({ ...open, hasRequiredRole: false })).toBe('role');
  });
});

describe('lancement', () => {
  test('il faut deux participants, et un tournoi pas encore lancé', () => {
    expect(tournamentStartBlocker({ status: 'REGISTRATION', entrantCount: 1 })).toBe('NOT_ENOUGH_ENTRANTS');
    expect(tournamentStartBlocker({ status: 'RUNNING', entrantCount: 8 })).toBe('ALREADY_STARTED');
    expect(tournamentStartBlocker({ status: 'DRAFT', entrantCount: 2 })).toBeNull();
  });

  test('ordre des têtes de série : valeur, puis date d inscription, puis tirage', () => {
    const entrants = [
      { id: 'c', seed: 0, createdAt: new Date(3) },
      { id: 'a', seed: 2, createdAt: new Date(1) },
      { id: 'b', seed: 0, createdAt: new Date(2) },
    ];
    expect(orderTournamentEntrants(entrants).map((e) => e.id)).toEqual(['b', 'c', 'a']);
    // Le tirage mélange avec la fonction donnée : ici, elle renverse l'ordre.
    const reverse = (n: number) => n - 1;
    expect(orderTournamentEntrants(entrants, (max) => reverse(max)).map((e) => e.id)).toEqual(['b', 'c', 'a'].reverse());
  });
});

describe('modifier les phases d un tournoi lancé', () => {
  const phases = readTournamentPhases([{ kind: 'GROUPS', groupCount: 2, advance: 4 }, { kind: 'SINGLE' }]);

  test('nom et affiches peuvent changer', () => {
    const renamed = readTournamentPhases([{ kind: 'GROUPS', groupCount: 2, advance: 4, name: 'Poules', layout: [['a', 'b']] }, { kind: 'SINGLE' }]);
    expect(sameTournamentRules(phases, renamed)).toBe(true);
  });

  test('le format, lui, est figé', () => {
    const changed = readTournamentPhases([{ kind: 'GROUPS', groupCount: 3, advance: 4 }, { kind: 'SINGLE' }]);
    expect(sameTournamentRules(phases, changed)).toBe(false);
    expect(sameTournamentRules(phases, phases.slice(0, 1))).toBe(false);
  });
});

describe('état après un résultat', () => {
  test('fini quand le tableau est complet, de nouveau en cours après une correction', () => {
    expect(tournamentStatusAfterResult('RUNNING', true)).toBe('FINISHED');
    expect(tournamentStatusAfterResult('FINISHED', false)).toBe('RUNNING');
    expect(tournamentStatusAfterResult('CANCELLED', true)).toBe('CANCELLED');
  });
});
