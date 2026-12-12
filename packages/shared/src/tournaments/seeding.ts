/**
 * Tirages communs aux tournois : ordre des têtes de série, rencontres d'une
 * poule, répartition équilibrée. Repris par le tournoi du module Événements.
 */

/** Manches à gagner pour remporter un BO (BO3 → 2). */
export const winsNeeded = (bestOf: number) => Math.floor(bestOf / 2) + 1;

export const nextPowerOfTwo = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));

/** Ordre classique des têtes de série : 1-16, 8-9, 4-13… pour que les meilleures se croisent le plus tard. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const next = order.length * 2;
    order = order.flatMap((seed) => [seed, next + 1 - seed]);
  }
  return order;
}

/** La liste dans un ordre tiré au sort (`randomIndex` : entier dans [0, max)). */
export function drawOrder<T>(items: T[], randomIndex: (max: number) => number): T[] {
  const left = [...items];
  const drawn: T[] = [];
  while (left.length) drawn.push(left.splice(randomIndex(left.length), 1)[0]);
  return drawn;
}

/** Toutes les rencontres d'une poule, journée par journée (méthode du cercle). */
export function roundRobin<T>(members: T[]): [T, T][][] {
  const list: (T | null)[] = members.length % 2 ? [...members, null] : [...members];
  const days: [T, T][][] = [];
  for (let day = 0; day < list.length - 1; day++) {
    const pairs: [T, T][] = [];
    for (let i = 0; i < list.length / 2; i++) {
      const a = list[i];
      const b = list[list.length - 1 - i];
      if (a !== null && b !== null) pairs.push([a, b]);
    }
    days.push(pairs);
    list.splice(1, 0, list.pop()!);
  }
  return days;
}

/** Répartition en serpentin (A B C C B A…) d'une liste déjà triée, pour équilibrer le niveau. */
export function serpentine<T>(sorted: T[], count: number): T[][] {
  const buckets: T[][] = Array.from({ length: count }, () => []);
  sorted.forEach((item, i) => {
    const lap = Math.floor(i / count);
    const index = i % count;
    buckets[lap % 2 ? count - 1 - index : index].push(item);
  });
  return buckets;
}
