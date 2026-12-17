import { describe, expect, test } from 'bun:test';
import { lotteryPlanningItem, tournamentPlanningItem, xpBoostPlanningItem } from '../../services/staff/planningServerItems.js';

const range = { start: new Date('2027-03-01T00:00:00.000Z'), end: new Date('2027-03-31T23:59:59.000Z') };
const day = (d: number, h = 18) => new Date(Date.UTC(2027, 2, d, h));

describe('tournois dans le planning', () => {
  const tournament = {
    id: 't1', title: 'Coupe de mars', description: 'Phases de poules', status: 'REGISTRATION',
    scheduledAt: day(10) as Date | null, startedAt: null as Date | null, finishedAt: null as Date | null, entrantCount: 12,
  };

  test('à son début prévu, tant qu il n est pas lancé', () => {
    expect(tournamentPlanningItem(tournament, range)).toEqual({
      kind: 'tournament', id: 't1', title: 'Coupe de mars', start: day(10).toISOString(), end: null,
      description: 'Phases de poules', href: '/tournaments', externalUrl: null,
      meta: { status: 'REGISTRATION', entrants: 12 },
    });
  });

  test('une fois lancé, sur sa vraie période', () => {
    const played = { ...tournament, status: 'FINISHED', startedAt: day(11, 20), finishedAt: day(11, 23) };
    expect(tournamentPlanningItem(played, range)).toMatchObject({ start: day(11, 20).toISOString(), end: day(11, 23).toISOString() });
  });

  test('sans date, annulé ou hors de la période : absent', () => {
    expect(tournamentPlanningItem({ ...tournament, scheduledAt: null }, range)).toBeNull();
    expect(tournamentPlanningItem({ ...tournament, status: 'CANCELLED' }, range)).toBeNull();
    expect(tournamentPlanningItem({ ...tournament, scheduledAt: new Date('2027-04-02T18:00:00.000Z') }, range)).toBeNull();
  });

  test('un tournoi qui déborde sur la période y reste', () => {
    const long = { ...tournament, status: 'RUNNING', startedAt: new Date('2027-02-27T18:00:00.000Z'), finishedAt: day(2) };
    expect(tournamentPlanningItem(long, range)).not.toBeNull();
  });
});

describe('loteries dans le planning', () => {
  const lottery = {
    id: 'l1', title: 'Loterie du printemps', description: '', status: 'OPEN',
    endsAt: day(20), drawnAt: null as Date | null, ticketCount: 42,
  };

  test('au tirage prévu', () => {
    expect(lotteryPlanningItem(lottery, range)).toEqual({
      kind: 'lottery', id: 'l1', title: 'Loterie du printemps', start: day(20).toISOString(), end: null,
      description: null, href: '/lotteries', externalUrl: null,
      meta: { status: 'OPEN', tickets: 42 },
    });
  });

  test('tirée plus tôt : au tirage réel', () => {
    expect(lotteryPlanningItem({ ...lottery, status: 'DRAWN', drawnAt: day(15) }, range)).toMatchObject({ start: day(15).toISOString() });
  });

  test('annulée ou hors de la période : absente', () => {
    expect(lotteryPlanningItem({ ...lottery, status: 'CANCELLED' }, range)).toBeNull();
    expect(lotteryPlanningItem({ ...lottery, endsAt: new Date('2027-04-02T18:00:00.000Z') }, range)).toBeNull();
  });
});

describe('boosts d\'XP dans le planning', () => {
  const boost = { id: 'b1', label: 'Week-end double' as string | null, multiplier: 2, startsAt: day(6, 0), endsAt: day(8, 0), announceChannelId: null as string | null };

  test('sur toute sa période, avec son multiplicateur', () => {
    expect(xpBoostPlanningItem(boost, range)).toEqual({
      kind: 'xp_boost', id: 'b1', title: 'Week-end double', start: day(6, 0).toISOString(), end: day(8, 0).toISOString(),
      description: null, href: '/leveling/gains', externalUrl: null,
      meta: { multiplier: 2, channelId: null },
    });
  });

  test('sans nom : le titre reste vide, le dashboard affiche le multiplicateur', () => {
    expect(xpBoostPlanningItem({ ...boost, label: null }, range)).toMatchObject({ title: '' });
  });

  test('commencé avant la période et encore en cours : présent ; terminé avant : absent', () => {
    expect(xpBoostPlanningItem({ ...boost, startsAt: new Date('2027-02-27T00:00:00.000Z') }, range)).not.toBeNull();
    expect(xpBoostPlanningItem({ ...boost, startsAt: new Date('2027-02-20T00:00:00.000Z'), endsAt: new Date('2027-02-22T00:00:00.000Z') }, range)).toBeNull();
  });
});
