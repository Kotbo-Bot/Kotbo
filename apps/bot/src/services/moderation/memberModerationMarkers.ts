/**
 * Repères de modération montrés sur les cartes de la liste des membres :
 * sanctions en cours, avertissements récents, note du staff. Mêmes règles que
 * les signaux de la fiche membre, pour que la carte et la fiche disent la même
 * chose.
 */

/** Sanctions qui comptent comme « en cours » tant qu'elles sont actives et non archivées. */
export const ACTIVE_SANCTION_TYPES = ['TIMEOUT', 'TEMP_BAN', 'BAN'] as const;

/** Fenêtre des avertissements récents, en jours. */
export const RECENT_WARN_DAYS = 30;

export interface ModerationMarkers {
  activeSanctions: number;
  recentWarns: number;
  hasNote: boolean;
}

type UserCount = { userId: string; count: number };

export function hasModeratorNote(note: string | null | undefined): boolean {
  return Boolean(note?.trim());
}

/** Seuls les membres qui ont au moins un repère figurent dans le résultat. */
export function buildModerationMarkers(input: {
  active: UserCount[];
  recentWarns: UserCount[];
  notedUserIds: string[];
}): Map<string, ModerationMarkers> {
  const markers = new Map<string, ModerationMarkers>();
  const entry = (userId: string) => {
    let marker = markers.get(userId);
    if (!marker) {
      marker = { activeSanctions: 0, recentWarns: 0, hasNote: false };
      markers.set(userId, marker);
    }
    return marker;
  };
  for (const { userId, count } of input.active) if (count > 0) entry(userId).activeSanctions = count;
  for (const { userId, count } of input.recentWarns) if (count > 0) entry(userId).recentWarns = count;
  for (const userId of input.notedUserIds) entry(userId).hasNote = true;
  return markers;
}
