import { describe, expect, test } from 'bun:test';
import { betActions, winnableSides } from './clanBetDecision';

const member = (status: string) => ({ status });
const side = (label: string, ...statuses: string[]) => ({ label, members: statuses.map(member) });

describe('décision sur un pari', () => {
  test('seul un pari en cours se tranche, un pari en attente ne peut que s\'annuler', () => {
    expect(betActions('ACTIVE')).toEqual({ resolve: true, void: true });
    expect(betActions('PENDING')).toEqual({ resolve: false, void: true });
    for (const status of ['LOCKED', 'RESOLVED', 'REFUNDED', 'EXPIRED']) expect(betActions(status)).toEqual({ resolve: false, void: false });
  });

  test('un camp sans parieur engagé ne peut pas l\'emporter', () => {
    const sides = [side('Oui', 'JOINED', 'INVITED'), side('Non', 'INVITED'), side('Peut-être')];
    expect(winnableSides(sides).map((entry) => entry.label)).toEqual(['Oui']);
  });
});
