import { describe, expect, test } from 'bun:test';
import {
  TOURNAMENT_PLACE_MAX,
  TOURNAMENT_TEAM_CODE_LENGTH,
  TOURNAMENT_TEAM_SIZE_MAX,
  applyTournamentSchedule,
  buildTournament,
  cleanTournamentTeamCode,
  drawTournamentTeamCode,
  groupTournaments,
  moveInList,
  parseTournamentNames,
  readTournamentPhases,
  readTournamentSchedule,
  readTournamentTeamSize,
  tournamentAgenda,
  tournamentProgress,
  tournamentStageMatchKind,
  tournamentTeamJoinBlocker,
  type TournamentEntrant,
} from '@kotbo/shared';

const players = (n: number): TournamentEntrant[] => Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Joueur ${i + 1}`, seed: i + 1 }));
const single = (n: number) => buildTournament(readTournamentPhases([{ kind: 'SINGLE' }]), players(n), []);

describe('liste de participants collée', () => {
  test('un nom par ligne, lignes vides et doublons écartés', () => {
    expect(parseTournamentNames(' Ana \r\n\nBob\nana\n\tCléo\t')).toEqual({ names: ['Ana', 'Bob', 'Cléo'], duplicates: 1 });
    expect(parseTournamentNames('  \n ')).toEqual({ names: [], duplicates: 0 });
  });

  test('ceux déjà dans le tournoi comptent comme doublons', () => {
    expect(parseTournamentNames('Ana\nBob', ['ANA'])).toEqual({ names: ['Bob'], duplicates: 1 });
  });
});

describe('déplacer une tête de série', () => {
  test('la ligne prend la place visée, les autres se décalent', () => {
    expect(moveInList(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(moveInList(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveInList(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });
});

describe('liste des tournois', () => {
  const item = (id: string, status: string, scheduledAt: string | null = null) => ({ id, status, scheduledAt });

  test('en cours, à venir par date prévue, puis terminés', () => {
    const groups = groupTournaments([
      item('fini', 'FINISHED'), item('sans-date', 'DRAFT'), item('tard', 'REGISTRATION', '2027-02-01T00:00:00Z'),
      item('joue', 'RUNNING'), item('tot', 'DRAFT', '2027-01-01T00:00:00Z'), item('annule', 'CANCELLED'),
    ]);
    expect(groups.map((group) => [group.id, group.items.map((i) => i.id)])).toEqual([
      ['running', ['joue']],
      ['upcoming', ['tot', 'tard', 'sans-date']],
      ['over', ['fini', 'annule']],
    ]);
  });

  test('une section vide ne s affiche pas', () => {
    expect(groupTournaments([item('a', 'RUNNING')]).map((group) => group.id)).toEqual(['running']);
  });

  test('avancement : les exemptions ne sont pas des matchs', () => {
    expect(tournamentProgress(single(3))).toEqual({ played: 0, total: 2 });
    const played = buildTournament(readTournamentPhases([{ kind: 'SINGLE' }]), players(4), [{ phase: 0, stage: 'W', round: 1, position: 0, entrantIds: ['e1', 'e4'], scores: [1, 0] }]);
    expect(tournamentProgress(played)).toEqual({ played: 1, total: 3 });
  });
});

describe('heure et lieu d un match', () => {
  test('lecture : date lisible et lieu borné', () => {
    expect(readTournamentSchedule({ startsAt: '2027-01-02T20:00:00.000Z', place: ' Vocal 2 ' })).toEqual({ startsAt: new Date('2027-01-02T20:00:00.000Z'), place: 'Vocal 2' });
    expect(readTournamentSchedule({ startsAt: 'demain', place: 4 })).toEqual({ startsAt: null, place: '' });
    expect(readTournamentSchedule({ place: 'x'.repeat(200) }).place).toHaveLength(TOURNAMENT_PLACE_MAX);
  });

  test('posés sur leur match, et l agenda les met dans l ordre', () => {
    const board = applyTournamentSchedule(single(4), [
      { phase: 0, stage: 'W', round: 1, position: 1, startsAt: new Date('2027-01-02T20:00:00.000Z'), place: 'Vocal 2' },
      { phase: 0, stage: 'W', round: 9, position: 0, startsAt: null, place: 'nulle part' },
    ]);
    const agenda = tournamentAgenda(board);
    expect(agenda.map((match) => match.number)).toEqual([2, 1]);
    expect(agenda[0].schedule).toEqual({ startsAt: '2027-01-02T20:00:00.000Z', place: 'Vocal 2' });
    expect(agenda[1].schedule).toBeUndefined();
  });
});

describe('historique', () => {
  test('la section d un match dit si son résultat est un score ou des places', () => {
    for (const kind of ['SINGLE', 'DOUBLE', 'GROUPS', 'SWISS', 'POINTS', 'HEATS']) {
      const board = buildTournament(readTournamentPhases([{ kind, thirdPlace: true }]), players(8), []);
      for (const stage of board.phases[0].stages) for (const match of stage.rounds.flat()) expect(tournamentStageMatchKind(match.stage)).toBe(match.kind);
    }
  });
});

describe('équipes', () => {
  test('taille : 1 pour un tournoi individuel, bornée sinon', () => {
    expect(readTournamentTeamSize(undefined)).toBe(1);
    expect(readTournamentTeamSize(3)).toBe(3);
    expect(readTournamentTeamSize(2.5)).toBe(1);
    expect(readTournamentTeamSize(99)).toBe(TOURNAMENT_TEAM_SIZE_MAX);
  });

  test('code : relu sans tenir compte de la casse ni des espaces', () => {
    const code = drawTournamentTeamCode((max) => max - 1);
    expect(code).toHaveLength(TOURNAMENT_TEAM_CODE_LENGTH);
    expect(cleanTournamentTeamCode(` ${code.toLowerCase().slice(0, 2)} ${code.slice(2)} `)).toBe(code);
    expect(cleanTournamentTeamCode(7)).toBe('');
  });

  test('rejoindre : fermé, déjà dans une équipe, rôle, équipe complète', () => {
    const open = { status: 'REGISTRATION', memberCount: 1, teamSize: 3, alreadyIn: false, hasRequiredRole: true };
    expect(tournamentTeamJoinBlocker(open)).toBeNull();
    expect(tournamentTeamJoinBlocker({ ...open, status: 'RUNNING' })).toBe('closed');
    expect(tournamentTeamJoinBlocker({ ...open, alreadyIn: true })).toBe('already');
    expect(tournamentTeamJoinBlocker({ ...open, hasRequiredRole: false })).toBe('role');
    expect(tournamentTeamJoinBlocker({ ...open, memberCount: 3 })).toBe('team_full');
  });
});
