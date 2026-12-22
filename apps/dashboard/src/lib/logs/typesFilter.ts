/**
 * Filtrage des types de journaux : recherche (mots indépendants, sans accents
 * ni casse) puis filtre Tous / Activés / Désactivés / Salon dédié. Pur : la
 * page fournit le texte cherchable de chaque type et la lecture de sa config.
 */
import { foldText } from './channelGroups';

export type TypeFilter = 'all' | 'on' | 'off' | 'dedicated';

export interface TypeConfigLike {
  enabled: boolean;
  channelId: string | null;
}

export interface TypeRow {
  type: string;
  category: string;
  /** Libellé, description et famille concaténés : ce que la recherche parcourt. */
  text: string;
}

export function matchesFilter(config: TypeConfigLike, filter: TypeFilter): boolean {
  if (filter === 'on') return config.enabled;
  if (filter === 'off') return !config.enabled;
  if (filter === 'dedicated') return config.enabled && !!config.channelId;
  return true;
}

export function matchesQuery(text: string, query: string): boolean {
  const words = foldText(query.trim()).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = foldText(text);
  return words.every((word) => haystack.includes(word));
}

export function filterTypes<T extends TypeRow>(
  rows: readonly T[],
  configOf: (type: string) => TypeConfigLike,
  query: string,
  filter: TypeFilter,
): T[] {
  return rows.filter((row) => matchesQuery(row.text, query) && matchesFilter(configOf(row.type), filter));
}

/** Regroupe par famille en gardant l'ordre des familles ; une famille sans ligne disparaît. */
export function groupByCategory<T extends TypeRow>(rows: readonly T[], order: readonly string[]): Array<{ category: string; rows: T[] }> {
  return order
    .map((category) => ({ category, rows: rows.filter((row) => row.category === category) }))
    .filter((group) => group.rows.length > 0);
}
