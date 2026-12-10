import { orderFromKeys, resolveLayout, type PhaseInput, type PhaseOutcome } from './context.js';
import { serpentine } from './seeding.js';
import type { TournamentEntrant, TournamentMatch, TournamentPhase } from './types.js';

export const HEATS_STAGE_ID = 'H';
/** Garde-fou : chaque tour retire au moins un joueur par salon, on n'en fait jamais autant. */
const MAX_ROUNDS = 64;

type Survivor = { entrant: TournamentEntrant; place: number };

/** Salons d'au plus lobbySize joueurs, répartis en serpentin pour équilibrer le niveau. */
const split = (players: TournamentEntrant[], lobbySize: number) => serpentine(players, Math.ceil(players.length / lobbySize));

/**
 * Tours de salons à élimination : dans chaque salon, les `keep` premiers passent au
 * tour suivant, les autres s'arrêtent. Quand tout le monde tient dans un salon, c'est
 * le salon final. Un salon d'un seul joueur ne se joue pas : il passe d'office.
 * Place finale : le tour atteint d'abord, puis la place dans son dernier salon.
 */
export function heatsStage({ ctx, index, phase, entrants }: PhaseInput<Extract<TournamentPhase, { kind: 'HEATS' }>>): PhaseOutcome {
  const manual = resolveLayout(phase.layout, entrants, 'rooms');
  const keys = new Map<string, number>();
  const rounds: TournamentMatch[][] = [];
  let lobbies = (manual.rooms as TournamentEntrant[][] | null) ?? split(entrants, phase.lobbySize);

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const final = lobbies.length === 1;
    const heats: TournamentMatch[] = [];
    const survivors: Survivor[] = [];
    lobbies.forEach((members, lobby) => {
      if (members.length === 1 && !final) {
        survivors.push({ entrant: members[0], place: 1 });
        return;
      }
      const heat = ctx.heat(index, HEATS_STAGE_ID, round, lobby, members);
      heats.push(heat);
      const keep = final ? 0 : Math.min(phase.keep, members.length - 1);
      if (heat.status !== 'done' || !heat.scores) {
        for (let k = 0; k < keep; k++) {
          survivors.push({ entrant: { id: `?h${index}-${round}-${lobby}-${k}`, name: '', seed: Number.MAX_SAFE_INTEGER, placeholder: true }, place: k + 1 });
        }
        return;
      }
      heat.scores.forEach((place, i) => {
        const entrant = heat.slots[i]!;
        if (place <= keep) survivors.push({ entrant, place });
        else keys.set(entrant.id, round * 1000 - place);
      });
    });
    rounds.push(heats);
    if (final) break;
    // Les premiers de salon d'abord, puis les deuxièmes…, à rang égal par tête de série.
    // Une place réservée prend son rang parmi les qualifiés : « 3e qualifié ».
    const next = survivors
      .sort((a, b) => a.place - b.place || a.entrant.seed - b.entrant.seed)
      .map(({ entrant }, rank) => (entrant.placeholder ? { ...entrant, seed: rank + 1 } : entrant));
    lobbies = split(next, phase.lobbySize);
  }

  return { stages: [{ id: HEATS_STAGE_ID, kind: 'heats', rounds }], keys, order: orderFromKeys(entrants, keys), layout: manual.status };
}
