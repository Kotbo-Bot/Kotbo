import { describe, expect, test } from 'bun:test';
import { buildTournament, readTournamentPhases, tournamentMatchesToPlay, type StoredTournamentResult, type TournamentEntrant } from '@kotbo/shared';
import { layoutTournamentPhase, type BoardLabels } from '../../services/features/tournaments/tournamentBoardLayout.js';

const players = (n: number): TournamentEntrant[] =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, name: `Joueur ${i + 1}`, seed: i + 1 }));

const labels: BoardLabels = {
  tbd: 'À venir',
  forfeit: 'Forfait',
  qualifier: (seed) => `Q${seed}`,
  stage: (id) => id,
  match: (n) => `Match ${n}`,
  more: (n) => `+${n}`,
  points: (n) => `${n} pts`,
};

const layout = (phase: object, count: number, results: StoredTournamentResult[] = []) => {
  const board = buildTournament(readTournamentPhases([phase]), players(count), results);
  return { board, ...layoutTournamentPhase(board.phases[0], labels) };
};
type Laid = ReturnType<typeof layout>;
const cards = (laid: Laid) => laid.sections.flatMap((s) => s.cards);

/** Deux cartes ne se recouvrent jamais, et toutes tiennent dans l'image. */
function expectTidy(laid: Laid) {
  const boxes = cards(laid);
  boxes.forEach((a, i) => {
    expect(a.x >= 0 && a.y >= 0 && a.x + a.w <= laid.width && a.y + a.h <= laid.height).toBe(true);
    for (const b of boxes.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
  });
}

describe('image du tableau', () => {
  test('arbre de 8 : sept cartes, chaque match relié au suivant', () => {
    const laid = layout({ kind: 'SINGLE' }, 8);
    expectTidy(laid);
    expect(cards(laid)).toHaveLength(7);
    expect(laid.sections[0].links).toHaveLength(6);
  });

  test('un forfait s écrit à la place du score', () => {
    const entrants = players(2).map((player) => (player.seed === 2 ? { ...player, withdrawn: true } : player));
    const board = buildTournament(readTournamentPhases([{ kind: 'SINGLE' }]), entrants, []);
    const [card] = layoutTournamentPhase(board.phases[0], labels).sections[0].cards;
    expect(card.rows.map((row) => row.value)).toEqual(['', 'Forfait']);
  });

  test('les exemptions ne laissent ni carte ni trou', () => {
    const laid = layout({ kind: 'SINGLE' }, 33);
    expectTidy(laid);
    expect(cards(laid)).toHaveLength(32);
    // 16 matchs de front au plus haut, pas les 32 du premier tour presque vide.
    expect(laid.height).toBeLessThan(2000);
  });

  test('un grand arbre ne montre que ses derniers tours', () => {
    const laid = layout({ kind: 'SINGLE' }, 256);
    expectTidy(laid);
    expect(cards(laid)).toHaveLength(63);
  });

  test('tous les formats tiennent, sans recouvrement', () => {
    for (const phase of [
      { kind: 'SINGLE', thirdPlace: true },
      { kind: 'DOUBLE' },
      { kind: 'GROUPS', groupCount: 5 },
      { kind: 'SWISS' },
      { kind: 'POINTS', lobbySize: 8, games: 3 },
      { kind: 'HEATS', lobbySize: 8, keep: 2 },
    ]) {
      for (const count of [2, 5, 21, 64, 128]) {
        const laid = layout(phase, count);
        expectTidy(laid);
        expect(cards(laid).length).toBeGreaterThan(0);
        expect(laid.height).toBeLessThan(6000);
      }
    }
  });

  test('grande finale rejouée : les deux manches, reliées', () => {
    const results: StoredTournamentResult[] = [];
    const phase = { kind: 'DOUBLE', grandFinalReset: true };
    for (;;) {
      const [match] = tournamentMatchesToPlay(layout(phase, 4, results).board);
      if (!match) break;
      const { phase: index, stage, round, position } = match;
      results.push({ phase: index, stage, round, position, entrantIds: match.slots.map((s) => s!.id), scores: stage === 'GF' ? [0, 1] : [1, 0] });
    }
    const laid = layout(phase, 4, results);
    expectTidy(laid);
    const final = laid.sections.find((section) => section.title === 'GF')!;
    expect(final.cards).toHaveLength(2);
    expect(final.links).toHaveLength(1);
  });

  test('résultat : gagnant en avant, perdant en retrait, score de chacun', () => {
    const { board } = layout({ kind: 'SINGLE' }, 4);
    const [match] = tournamentMatchesToPlay(board);
    const { phase, stage, round, position } = match;
    const laid = layout({ kind: 'SINGLE' }, 4, [{ phase, stage, round, position, entrantIds: match.slots.map((s) => s!.id), scores: [1, 0] }]);
    expect(cards(laid).find((c) => c.title === 'Match 1')!.rows).toEqual([
      { text: 'Joueur 1', value: '1', tone: 'strong' },
      { text: 'Joueur 4', value: '0', tone: 'dim' },
    ]);
    expect(cards(laid).find((c) => c.title === 'Match 3')!.rows.map((r) => r.text)).toEqual(['Joueur 1', 'À venir']);
  });
});
