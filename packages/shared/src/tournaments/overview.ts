/** Gestion des listes du dashboard : tournois rangés par moment, avancement, participants collés ou déplacés. */
import { cleanTournamentEntrantName } from './policy.js';
import type { TournamentBoard } from './types.js';

export type TournamentGroupId = 'running' | 'upcoming' | 'over';

const groupOf = (status: string): TournamentGroupId =>
  status === 'RUNNING' ? 'running' : status === 'DRAFT' || status === 'REGISTRATION' ? 'upcoming' : 'over';

/** En cours, à venir (les datés d'abord, du plus proche au plus lointain), terminés. Les groupes vides sont retirés. */
export function groupTournaments<T extends { status: string; scheduledAt: string | null }>(items: T[]): Array<{ id: TournamentGroupId; items: T[] }> {
  const time = (item: T) => (item.scheduledAt ? Date.parse(item.scheduledAt) : Number.MAX_SAFE_INTEGER);
  return (['running', 'upcoming', 'over'] as const)
    .map((id) => {
      const group = items.filter((item) => groupOf(item.status) === id);
      return { id, items: id === 'upcoming' ? group.sort((a, b) => time(a) - time(b)) : group };
    })
    .filter((group) => group.items.length > 0);
}

/** Matchs joués sur l'ensemble de ceux qui se jouent, exemptions exclues. */
export function tournamentProgress(board: TournamentBoard): { played: number; total: number } {
  const matches = board.phases.flatMap((phase) => phase.stages.flatMap((stage) => stage.rounds.flat())).filter((match) => match.status !== 'bye');
  return { played: matches.filter((match) => match.status === 'done').length, total: matches.length };
}

/** Noms collés, un par ligne. Les doublons, entre eux ou avec `existing`, sont comptés et écartés. */
export function parseTournamentNames(text: string, existing: string[] = []): { names: string[]; duplicates: number } {
  const seen = new Set(existing.map((name) => name.toLowerCase()));
  const names: string[] = [];
  let duplicates = 0;
  for (const line of text.split('\n')) {
    const name = cleanTournamentEntrantName(line);
    if (!name) continue;
    if (seen.has(name.toLowerCase())) {
      duplicates++;
      continue;
    }
    seen.add(name.toLowerCase());
    names.push(name);
  }
  return { names, duplicates };
}

/** La liste avec l'élément `from` amené à la place `to`, les autres décalés. */
export function moveInList<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  if (!(from in list) || !(to in list)) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
