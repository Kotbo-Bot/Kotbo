import { describe, expect, test } from 'bun:test';
import {
  buildTournament,
  holdTournamentMatches,
  maskTournamentDraw,
  publicTournamentView,
  readTournamentPhases,
  tournamentDrawPollMs,
  tournamentDrawState,
  tournamentDrawStepMs,
  tournamentHasManualDraw,
  tournamentMatchesToPlay,
  tournamentStartBlocker,
  type TournamentEntrant,
} from '@kotbo/shared';

const players = (n: number): TournamentEntrant[] => Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Joueur ${i + 1}`, seed: i + 1 }));
const startsAt = new Date('2026-12-11T20:00:00Z');
const after = (ms: number) => new Date(startsAt.getTime() + ms);
const state = (ms: number, total = 4) => tournamentDrawState({ drawStartsAt: startsAt, drawStepMs: 1000, total, now: after(ms) });

describe('tirage au sort en direct', () => {
  test('rythme : 4 s par nom au plus, trois minutes au plus pour les grands tournois', () => {
    expect(tournamentDrawStepMs(8)).toBe(4000);
    expect(tournamentDrawStepMs(90)).toBe(2000);
    expect(tournamentDrawStepMs(1024) * 1024).toBeLessThanOrEqual(260_000);
  });

  test('un nom par pas, le dernier reste affiché un pas avant la fin', () => {
    expect(state(-5000)?.revealed).toBe(0);
    expect(state(999)?.revealed).toBe(0);
    expect(state(1000)?.revealed).toBe(1);
    expect(state(4500)?.revealed).toBe(4);
    expect(state(5000)).toBeNull();
  });

  test('relecture : juste après le prochain nom, jamais plus d une fois toutes les deux secondes', () => {
    expect(tournamentDrawPollMs(state(1200)!, after(1200))).toBe(2000);
    const slow = { startsAt: startsAt.toISOString(), stepMs: 4000, total: 8, revealed: 1 };
    expect(tournamentDrawPollMs(slow, after(4500))).toBe(4000);
    // Avant le premier nom, inutile de relire en boucle ; une horloge fausse ne bloque pas la page.
    expect(tournamentDrawPollMs({ ...slow, revealed: 0 }, after(-10_000))).toBe(14_500);
    expect(tournamentDrawPollMs(slow, after(-3_600_000))).toBe(25_000);
  });

  test('sans tirage en direct, rien', () => {
    expect(tournamentDrawState({ drawStartsAt: null, drawStepMs: 0, total: 4, now: startsAt })).toBeNull();
  });

  test('les noms pas encore sortis ne sont nulle part dans le tableau', () => {
    const board = buildTournament(readTournamentPhases([{ kind: 'SINGLE' }]), maskTournamentDraw(players(4), 2), []);
    const text = JSON.stringify(board);
    expect(text).toContain('Joueur 1');
    expect(text).toContain('Joueur 2');
    expect(text).not.toContain('Joueur 3');
    expect(text).not.toContain('e4');
    expect(tournamentMatchesToPlay(board)).toEqual([]);
  });

  test('rien ne se joue avant la fin, même entre deux noms sortis', () => {
    const board = buildTournament(readTournamentPhases([{ kind: 'GROUPS', groupCount: 1 }]), maskTournamentDraw(players(4), 2), []);
    expect(tournamentMatchesToPlay(board)).toHaveLength(1);
    expect(tournamentMatchesToPlay(holdTournamentMatches(board))).toEqual([]);
  });

  test('tout sorti : le tableau normal', () => {
    expect(maskTournamentDraw(players(3), 3)).toEqual(players(3));
  });

  test('la page publique ne donne la place que des noms sortis', () => {
    const phases = readTournamentPhases([{ kind: 'SINGLE' }]);
    const draw = state(1000);
    const view = publicTournamentView(
      { id: 't', title: 'T', description: '', status: 'RUNNING', phases, teamSize: 1, startedAt: startsAt, finishedAt: null },
      players(4).map((p) => ({ id: p.id, name: p.name, avatarUrl: null })),
      buildTournament(phases, maskTournamentDraw(players(4), 1), []),
      draw,
    )!;
    expect(view.draw).toEqual(draw);
    expect(view.entrants.map((entrant) => entrant.seed)).toEqual([1, 0, 0, 0]);
  });

  test('refusé avec des affiches choisies à la main', () => {
    const manual = readTournamentPhases([{ kind: 'SINGLE', layout: [['e1', 'e2']] }]);
    expect(tournamentHasManualDraw(manual)).toBe(true);
    expect(tournamentHasManualDraw(readTournamentPhases([{ kind: 'SINGLE' }]))).toBe(false);
    expect(tournamentStartBlocker({ status: 'DRAFT', entrantCount: 2, liveDraw: true, manualDraw: true })).toBe('DRAW_WITH_LAYOUT');
    expect(tournamentStartBlocker({ status: 'DRAFT', entrantCount: 2, liveDraw: false, manualDraw: true })).toBeNull();
  });
});
