/** Le journal de bord : ce que les autres marins ont fait depuis le dernier passage. Aucun accès base. */

import * as m from '../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../utils/i18n.js';

/** Un auteur par fait : qui a trouvé trois îles y figure trois fois. */
export type Journal = {
  /** Étape atteinte par la ville entre-temps, `null` si elle n'a pas grandi. */
  townStage: number | null;
  krakenHits: readonly string[];
  raiders: readonly string[];
  islands: readonly string[];
};

/** Du plus rare au plus courant : au-delà, l'écran perdrait la mer de vue. */
const LINES_MAX = 3;
const NAMES_MAX = 3;

/** Les plus actifs d'abord, puis le nombre des autres. */
function namesText(authors: readonly string[], nameOf: (userId: string) => string): string {
  const counts = new Map<string, number>();
  for (const author of authors) counts.set(author, (counts.get(author) ?? 0) + 1);
  const ranked = [...counts].sort(([, a], [, b]) => b - a).map(([userId]) => userId);
  const more = ranked.length - NAMES_MAX;
  return `${ranked.slice(0, NAMES_MAX).map(nameOf).join(', ')}${more > 0 ? ` +${more}` : ''}`;
}

/** Vide quand rien ne s'est passé. `stageOf` nomme une étape de la ville. */
export function journalLines(
  { townStage, krakenHits, raiders, islands }: Journal,
  nameOf: (userId: string) => string,
  stageOf: (stage: number) => string,
  locale: BotLocale,
): string[] {
  const deeds = [[krakenHits, m.arc_journal_kraken], [raiders, m.arc_journal_raiders], [islands, m.arc_journal_islands]] as const;
  const lines = [
    ...(townStage === null ? [] : [m.arc_journal_town({ stage: stageOf(townStage) }, { locale })]),
    ...deeds.flatMap(([authors, text]) => (authors.length > 0 ? [text({ count: authors.length, names: namesText(authors, nameOf) }, { locale })] : [])),
  ].slice(0, LINES_MAX);
  return lines.length > 0 ? [m.arc_journal_title({}, { locale }), ...lines.map((line) => `- ${line}`)] : [];
}
