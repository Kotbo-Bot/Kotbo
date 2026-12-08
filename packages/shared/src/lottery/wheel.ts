/**
 * Roue animee de l'annonce d'une loterie : regles pures, sans dessin.
 *
 * Chaque membre recoit une part proportionnelle a ses tickets. Les parts trop fines pour
 * etre lues se fondent en une part "Autres", posee en dernier. La roue ne decide rien :
 * elle s'arrete dans la part du gagnant deja tire au sort.
 */

/** Sous cette part du total, un membre rejoint la part "Autres". */
export const LOTTERY_WHEEL_MIN_SHARE = 0.03;
/** Parts nommees au plus : au-dela, la roue devient illisible et les avatars trop nombreux. */
export const LOTTERY_WHEEL_MAX_SLICES = 12;

export interface LotteryWheelSlice {
  /** `null` pour la part "Autres". */
  userId: string | null;
  tickets: number;
  /** Membres representes : 1 pour une part nommee. */
  members: number;
  /** Debut et fin de la part, en fraction de tour depuis le haut, dans le sens horaire. */
  start: number;
  end: number;
}

export function lotteryWheelSlices(entries: ReadonlyArray<{ userId: string; tickets: number }>): LotteryWheelSlice[] {
  const sorted = entries
    .filter((entry) => entry.tickets > 0)
    .sort((a, b) => b.tickets - a.tickets || a.userId.localeCompare(b.userId));
  const total = sorted.reduce((sum, entry) => sum + entry.tickets, 0);
  if (total === 0) return [];

  let named = sorted.filter((entry, index) => index < LOTTERY_WHEEL_MAX_SLICES && entry.tickets / total >= LOTTERY_WHEEL_MIN_SHARE);
  // Une part "Autres" pour un seul membre cacherait un nom sans rien simplifier.
  if (sorted.length - named.length === 1) named = sorted;
  const rest = sorted.slice(named.length);

  const parts = named.map((entry) => ({ userId: entry.userId as string | null, tickets: entry.tickets, members: 1 }));
  if (rest.length > 0) {
    parts.push({ userId: null, tickets: rest.reduce((sum, entry) => sum + entry.tickets, 0), members: rest.length });
  }

  let cumulative = 0;
  return parts.map((part, index) => {
    const start = cumulative / total;
    cumulative += part.tickets;
    return { ...part, start, end: index === parts.length - 1 ? 1 : cumulative / total };
  });
}

/** Part ou s'arrete la roue : celle du gagnant, ou "Autres" s'il y a ete regroupe. */
export function lotteryWheelSliceOf(slices: readonly LotteryWheelSlice[], winnerId: string): LotteryWheelSlice | null {
  return slices.find((slice) => slice.userId === winnerId) ?? slices.find((slice) => slice.userId === null) ?? null;
}

/**
 * Rotation finale, en tours dans le sens horaire, qui amene sous le pointeur (en haut)
 * un point de la part visee, tire hors des bords pour que l'arret ne prete pas a doute.
 */
export function lotteryWheelStopTurns(slice: LotteryWheelSlice, spins: number, random: () => number): number {
  const position = slice.start + (slice.end - slice.start) * (0.15 + 0.7 * random());
  return spins - position;
}

/** Ralentissement de la roue : rapide au depart, douce a l'arret. */
export function lotteryWheelEase(t: number): number {
  return 1 - (1 - t) ** 3;
}
