/**
 * Résultats d'une saison de clans : la clôture, son annulation et l'historique appliquent les mêmes.
 */
import { CLAN_WIDE_USER_ID } from './clanPointsFeedPolicy.js';

/** Meilleurs contributeurs d'un clan sur la saison : plusieurs en cas d'ex æquo. */
export interface ClanLeaders {
  userIds: string[];
  xp: number;
}

export interface SeasonContribution {
  clanId: string;
  userId: string;
  xp: number;
}

/** Points de la saison une fois les mises des paris ouverts rendues, comme la clôture le fait. */
export function withRefunds(contributions: SeasonContribution[], refunds: SeasonContribution[]): SeasonContribution[] {
  const merged = new Map<string, SeasonContribution>();
  for (const { clanId, userId, xp } of [...contributions, ...refunds]) {
    const key = `${clanId}:${userId}`;
    merged.set(key, { clanId, userId, xp: (merged.get(key)?.xp ?? 0) + xp });
  }
  return [...merged.values()];
}

export interface ClanSeasonResults<T> {
  /** Clans au meilleur total : plusieurs en cas d'égalité, aucun si personne n'a marqué. */
  winners: T[];
  bestTotal: number;
  /** Clans du premier au dernier, avec leur total : points donnés au clan entier compris. */
  ranking: Array<{ clan: T; total: number }>;
  leaders: Map<string, ClanLeaders>;
}

export function clanSeasonResults<T extends { id: string }>(
  clans: T[],
  contributions: SeasonContribution[],
  /** Qui peut être chef : les points des autres restent au clan, la place passe au suivant. */
  mayLead: (clanId: string, userId: string) => boolean = () => true,
): ClanSeasonResults<T> {
  const leaders = new Map<string, ClanLeaders>();

  const ranking = clans.map((clan) => {
    const rows = contributions.filter((row) => row.clanId === clan.id);
    const total = rows.reduce((sum, row) => sum + row.xp, 0);
    // Un clan dont le score a été ramené à zéro - retrait manuel décidé par un
    // administrateur - ne sacre personne : les lignes de ses membres sont intactes.
    const members = total > 0 ? rows.filter((row) => row.userId !== CLAN_WIDE_USER_ID && row.xp > 0 && mayLead(clan.id, row.userId)) : [];
    if (members.length > 0) {
      const xp = members.reduce((best, row) => Math.max(best, row.xp), 0);
      leaders.set(clan.id, { userIds: members.filter((row) => row.xp === xp).map((row) => row.userId), xp });
    }
    return { clan, total };
  }).sort((a, b) => b.total - a.total);

  const bestTotal = Math.max(0, ranking[0]?.total ?? 0);
  const winners = bestTotal > 0 ? ranking.filter(({ total }) => total === bestTotal).map(({ clan }) => clan) : [];
  return { winners, bestTotal, ranking, leaders };
}
