/** Ce que le staff peut décider sur un pari, avec les mêmes règles que le bot. */
export function betActions(status: string): { resolve: boolean; void: boolean } {
  return { resolve: status === 'ACTIVE', void: status === 'ACTIVE' || status === 'PENDING' };
}

/** Camps où quelqu'un a misé : les autres n'ont personne à qui verser le pot. */
export function winnableSides<T extends { members: Array<{ status: string }> }>(sides: T[]): T[] {
  return sides.filter((side) => side.members.some((member) => member.status === 'JOINED'));
}

const OPEN_STATUSES = ['PENDING', 'LOCKED', 'ACTIVE'];

/** Les paris encore en jeu d'un côté, l'historique de l'autre. */
export function splitBets<T extends { status: string }>(bets: T[]): { open: T[]; past: T[] } {
  const isOpen = (bet: T) => OPEN_STATUSES.includes(bet.status);
  return { open: bets.filter(isOpen), past: bets.filter((bet) => !isOpen(bet)) };
}
