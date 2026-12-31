/** Ce que le staff peut décider sur un pari, avec les mêmes règles que le bot. */
export function betActions(status: string): { resolve: boolean; void: boolean } {
  return { resolve: status === 'ACTIVE', void: status === 'ACTIVE' || status === 'PENDING' };
}

/** Camps où quelqu'un a misé : les autres n'ont personne à qui verser le pot. */
export function winnableSides<T extends { members: Array<{ status: string }> }>(sides: T[]): T[] {
  return sides.filter((side) => side.members.some((member) => member.status === 'JOINED'));
}
