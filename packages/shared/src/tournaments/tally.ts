import type { TournamentEntrant, TournamentMatch } from './types.js';

export type Tally = { played: number; wins: number; losses: number; setsWon: number; setsLost: number };

export const emptyTally = (): Tally => ({ played: 0, wins: 0, losses: 0, setsWon: 0, setsLost: 0 });

/** Bilan des duels terminés ; les exemptions ne comptent pas ici. */
export function tallyDuels(matches: TournamentMatch[]): Map<string, Tally> {
  const totals = new Map<string, Tally>();
  const get = (id: string) => totals.get(id) ?? totals.set(id, emptyTally()).get(id)!;
  for (const m of matches) {
    if (m.kind !== 'duel' || m.status !== 'done' || !m.scores) continue;
    const [a, b] = m.slots;
    const one = get(a!.id);
    const two = get(b!.id);
    one.played++; two.played++;
    one.setsWon += m.scores[0]; one.setsLost += m.scores[1];
    two.setsWon += m.scores[1]; two.setsLost += m.scores[0];
    if (m.winner === 0) { one.wins++; two.losses++; } else { two.wins++; one.losses++; }
  }
  return totals;
}

export const tallyOf = (totals: Map<string, Tally>, id: string) => totals.get(id) ?? emptyTally();

/** Victoires, différence de manches, manches gagnées, puis tête de série. */
export const compareByRecord = (totals: Map<string, Tally>) => (a: TournamentEntrant, b: TournamentEntrant) => {
  const ta = tallyOf(totals, a.id);
  const tb = tallyOf(totals, b.id);
  return tb.wins - ta.wins
    || (tb.setsWon - tb.setsLost) - (ta.setsWon - ta.setsLost)
    || tb.setsWon - ta.setsWon
    || a.seed - b.seed;
};
