/**
 * Mettre le cap : les routes en mer connue, du bateau à chaque île déjà aperçue. Le chemin coûte
 * le moins de vivres possible, et contourne une tempête quand le détour reste court.
 */

import { neighbors, type Island, type Sea, type SeaCellKind } from './archipelagoMap.js';

/** `directions` : la route, case après case. `cost` : les vivres qu'elle demande. */
export type Course = { island: Island; directions: number[]; cost: number };

const SUPPLY_COST: Record<SeaCellKind, number> = { CALM: 1, WRECK: 1, STORM: 1, CURRENT: 0 };
/** Vivres de détour qu'on accepte pour éviter une case de tempête. */
const STORM_DETOUR = 2;

type Step = { weight: number; from: string; direction: number };

/** Les îles qu'on peut rallier, de la plus proche à la plus lointaine. Celle qu'on borde déjà n'y est pas. */
export function coursesFrom(sea: Sea, discovered: ReadonlySet<string>, barred: ReadonlySet<string>, start: string): Course[] {
  const steps = new Map<string, Step>([[start, { weight: 0, from: start, direction: 0 }]]);
  /** Cases à visiter, rangées par poids. */
  const queue: (string[] | undefined)[] = [[start]];
  const done = new Set<string>();
  /** Première case atteinte au bord de chaque île. */
  const shores = new Map<number, string>();

  for (let weight = 0; weight < queue.length; weight++) {
    // Un courant ne pèse rien : la rangée s'allonge pendant qu'on la parcourt.
    for (const key of queue[weight] ?? []) {
      if (done.has(key)) continue;
      done.add(key);
      neighbors(key).forEach((next, direction) => {
        const cell = sea.cells.get(next);
        if (!cell || !discovered.has(next)) return;
        if (cell.islandId !== null) {
          if (!shores.has(cell.islandId)) shores.set(cell.islandId, key);
          return;
        }
        if (barred.has(next)) return;
        const total = weight + SUPPLY_COST[cell.kind] + (cell.kind === 'STORM' ? STORM_DETOUR : 0);
        if ((steps.get(next)?.weight ?? Infinity) <= total) return;
        steps.set(next, { weight: total, from: key, direction });
        (queue[total] ??= []).push(next);
      });
    }
  }

  return [...shores].filter(([, shore]) => shore !== start).map(([id, shore]) => {
    const directions: number[] = [];
    let cost = 0;
    for (let key = shore; key !== start;) {
      const { from, direction } = steps.get(key)!;
      directions.unshift(direction);
      cost += SUPPLY_COST[sea.cells.get(key)!.kind];
      key = from;
    }
    return { island: sea.islands[id], directions, cost };
  }).sort((a, b) => a.cost - b.cost || a.directions.length - b.directions.length);
}
