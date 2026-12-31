/**
 * Résultats d'une saison de clans : la clôture, son annulation et l'historique appliquent les mêmes.
 */
import { CLAN_WIDE_USER_ID } from './clanPointsFeedPolicy.js';

/** Meilleurs contributeurs d'un clan sur la saison : plusieurs en cas d'ex æquo. */
export interface ClanLeaders {
  userIds: string[];
  xp: number;
}

export interface ClanSeasonResults<T> {
  /** Clans au meilleur total : plusieurs en cas d'égalité, aucun si personne n'a marqué. */
  winners: T[];
  bestTotal: number;
  /** Total de chaque clan, points donnés au clan entier compris. */
  totals: Map<string, number>;
  leaders: Map<string, ClanLeaders>;
}

export function clanSeasonResults<T extends { id: string }>(
  clans: T[],
  contributions: Array<{ clanId: string; userId: string; xp: number }>,
): ClanSeasonResults<T> {
  const totals = new Map<string, number>();
  const leaders = new Map<string, ClanLeaders>();

  for (const clan of clans) {
    const rows = contributions.filter((row) => row.clanId === clan.id);
    const total = rows.reduce((sum, row) => sum + row.xp, 0);
    totals.set(clan.id, total);
    // Un clan dont le score a été ramené à zéro - retrait manuel décidé par un
    // administrateur - ne sacre personne : les lignes de ses membres sont intactes.
    if (total <= 0) continue;

    const members = rows.filter((row) => row.userId !== CLAN_WIDE_USER_ID && row.xp > 0);
    if (members.length === 0) continue;
    const xp = members.reduce((best, row) => Math.max(best, row.xp), 0);
    leaders.set(clan.id, { userIds: members.filter((row) => row.xp === xp).map((row) => row.userId), xp });
  }

  const bestTotal = Math.max(0, ...totals.values());
  const winners = bestTotal > 0 ? clans.filter((clan) => totals.get(clan.id) === bestTotal) : [];
  return { winners, bestTotal, totals, leaders };
}
