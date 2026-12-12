import { describe, expect, test } from 'bun:test';
import {
  TOURNAMENT_TITLE_MAX,
  canReportTournament,
  orderTournamentEntrants,
  readTournamentPhases,
  sameTournamentRules,
  tournamentCopy,
  tournamentPlacesLeft,
  tournamentRegistrationBlocker,
  tournamentStartBlocker,
  tournamentStatusAfterResult,
  validateTournamentDetails,
} from '@kotbo/shared';

describe('détails d un tournoi', () => {
  test('titre requis et borné, description et places nettoyées', () => {
    expect(validateTournamentDetails({ title: '  ' })).toEqual({ error: 'TITLE_REQUIRED' });
    expect(validateTournamentDetails({ title: 'x'.repeat(TOURNAMENT_TITLE_MAX + 1) })).toEqual({ error: 'TITLE_TOO_LONG' });
    expect(validateTournamentDetails({ title: ' Coupe ', description: 7, maxEntrants: -3, requiredRoleIds: ['123456789012345678', 'nope'], resultRoleIds: ['223456789012345678', '223456789012345678', 4] })).toEqual({
      details: { title: 'Coupe', description: '', maxEntrants: 0, requiredRoleIds: ['123456789012345678'], resultRoleIds: ['223456789012345678'], scheduledAt: null, voteMinutes: 0, votesAtOnce: 4, teamSize: 1 },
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

describe('saisie des résultats depuis Discord', () => {
  test('qui gère le serveur saisit toujours', () => {
    expect(canReportTournament({ managesGuild: true, roleIds: [] }, [])).toBe(true);
    expect(canReportTournament({ managesGuild: true, roleIds: [] }, ['arbitre'])).toBe(true);
  });

  test('sans rôle choisi, personne d autre', () => {
    expect(canReportTournament({ managesGuild: false, roleIds: ['arbitre'] }, [])).toBe(false);
  });

  test('un seul des rôles choisis suffit', () => {
    expect(canReportTournament({ managesGuild: false, roleIds: ['membre', 'arbitre'] }, ['animateur', 'arbitre'])).toBe(true);
    expect(canReportTournament({ managesGuild: false, roleIds: ['membre'] }, ['animateur', 'arbitre'])).toBe(false);
  });
});

describe('lancement', () => {
  test('il faut deux participants, et un tournoi pas encore lancé', () => {
    expect(tournamentStartBlocker({ status: 'REGISTRATION', entrantCount: 1 })).toBe('NOT_ENOUGH_ENTRANTS');
    expect(tournamentStartBlocker({ status: 'RUNNING', entrantCount: 8 })).toBe('ALREADY_STARTED');
    expect(tournamentStartBlocker({ status: 'DRAFT', entrantCount: 2 })).toBeNull();
    expect(tournamentStartBlocker({ status: 'DRAFT', entrantCount: 2, voteMinutes: 60, channelId: null })).toBe('NO_VOTE_CHANNEL');
    expect(tournamentStartBlocker({ status: 'DRAFT', entrantCount: 2, voteMinutes: 0, channelId: null })).toBeNull();
    expect(tournamentStartBlocker({ status: 'DRAFT', entrantCount: 2, voteMinutes: 60, channelId: '1' })).toBeNull();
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

describe('liste d attente', () => {
  test('places libres : sans limite, restantes, ou aucune si le staff a dépassé', () => {
    expect(tournamentPlacesLeft(0, 400)).toBe(Infinity);
    expect(tournamentPlacesLeft(8, 6)).toBe(2);
    expect(tournamentPlacesLeft(8, 8)).toBe(0);
    expect(tournamentPlacesLeft(8, 10)).toBe(0);
  });
});

describe('copie d un tournoi', () => {
  const source = {
    title: 'Coupe',
    description: 'Règles',
    channelId: '123456789012345678',
    phases: readTournamentPhases([{ kind: 'SINGLE', layout: [['a', 'b']] }]),
    maxEntrants: 8,
    requiredRoleIds: ['123456789012345678'],
    resultRoleIds: ['223456789012345678'],
    voteMinutes: 60,
    votesAtOnce: 2,
    teamSize: 3,
  };

  test('les réglages suivent, pas les affiches ni la date', () => {
    const finished = { ...source, status: 'FINISHED' };
    const copy = tournamentCopy(finished, 'Coupe (copie)');
    expect(copy).toEqual({ ...source, title: 'Coupe (copie)', scheduledAt: null, phases: source.phases.map((phase) => ({ ...phase, layout: null })) });
  });

  test('un titre trop long est raccourci', () => {
    expect(tournamentCopy(source, 'x'.repeat(TOURNAMENT_TITLE_MAX + 20)).title).toHaveLength(TOURNAMENT_TITLE_MAX);
  });
});
