import type { TournamentEntrant, TournamentMatch } from './types.js';

export type Tally = { played: number; wins: number; losses: number; setsWon: number; setsLost: number };

export const emptyTally = (): Tally => ({ played: 0, wins: 0, losses: 0, setsWon: 0, setsLost: 0 });

/** Bilan des duels terminés ; les exemptions ne comptent pas ici. Un forfait compte sans aucune manche. */
export function tallyDuels(matches: TournamentMatch[]): Map<string, Tally> {
  const totals = new Map<string, Tally>();
  const get = (id: string) => totals.get(id) ?? totals.set(id, emptyTally()).get(id)!;
  for (const m of matches) {
    if (m.kind !== 'duel' || m.status !== 'done') continue;
    const [a, b] = m.slots;
    const one = get(a!.id);
    const two = get(b!.id);
    one.played++; two.played++;
    const [setsOne, setsTwo] = m.scores ?? [0, 0];
    one.setsWon += setsOne; one.setsLost += setsTwo;
    two.setsWon += setsTwo; two.setsLost += setsOne;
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
