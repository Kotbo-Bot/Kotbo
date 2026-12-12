/**
 * Réactions emoji sur le Wrapped serveur. Logique pure (état, bascule optimiste) ; les appels réseau et l'état de
 * l'interface sont dans `stores/wrappedReactions.svelte.ts`.
 *
 * Forme provisoire de la réponse serveur : `counts[slideId][emoji]` et `mine[slideId]` (emojis posés par moi). À
 * aligner sur le contrat `packages/contracts` de la branche serveur à la fusion : seule `normalizeReactions` change.
 */
import type { WrappedReactionsRead } from '../api/wrapped';

export interface ReactionState {
  counts: Record<string, Record<string, number>>;
  mine: Record<string, string[]>;
}

export const emptyReactions = (): ReactionState => ({ counts: {}, mine: {} });

/** Écarte ce qu'un serveur pourrait renvoyer de bancal : compteurs négatifs ou non numériques, listes absentes. */
export function normalizeReactions(read: Partial<WrappedReactionsRead> | null | undefined, allowed: readonly string[]): ReactionState {
  const state = emptyReactions();
  for (const [slide, byEmoji] of Object.entries(read?.counts ?? {})) {
    for (const [emoji, count] of Object.entries(byEmoji ?? {})) {
      if (allowed.includes(emoji) && typeof count === 'number' && count > 0) (state.counts[slide] ??= {})[emoji] = Math.floor(count);
    }
  }
  for (const [slide, list] of Object.entries(read?.mine ?? {})) {
    const own = (Array.isArray(list) ? list : []).filter((emoji) => allowed.includes(emoji));
    if (own.length) state.mine[slide] = own;
  }
  return state;
}

export const countOf = (state: ReactionState, slideId: string, emoji: string): number => state.counts[slideId]?.[emoji] ?? 0;
export const isMine = (state: ReactionState, slideId: string, emoji: string): boolean => state.mine[slideId]?.includes(emoji) ?? false;

/** État après avoir posé ou retiré `emoji` ; ne modifie pas l'entrée. */
export function toggled(state: ReactionState, slideId: string, emoji: string): { next: ReactionState; adding: boolean } {
  const adding = !isMine(state, slideId, emoji);
  const counts = { ...state.counts, [slideId]: { ...state.counts[slideId] } };
  const mine = { ...state.mine };
  const base = countOf(state, slideId, emoji);
  if (adding) {
    counts[slideId][emoji] = base + 1;
    mine[slideId] = [...(state.mine[slideId] ?? []), emoji];
  } else {
    if (base > 1) counts[slideId][emoji] = base - 1;
    else delete counts[slideId][emoji];
    mine[slideId] = (state.mine[slideId] ?? []).filter((e) => e !== emoji);
  }
  return { next: { counts, mine }, adding };
}

/** « 1,2 k » au-delà de 999, pour que la pastille reste étroite. */
export function compactCount(n: number, locale = 'fr'): string {
  return n >= 1000 ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(n / 1000)} k` : String(n);
}
