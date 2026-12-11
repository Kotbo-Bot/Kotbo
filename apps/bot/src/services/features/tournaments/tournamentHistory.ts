/** Historique des résultats d'un tournoi, pour le staff : qui a saisi ou corrigé quoi, et ce qui s'annule. */
import type { Client } from 'discord.js';
import { tournamentStageMatchKind, type TournamentMatch } from '@kotbo/shared';
import prisma from '../../../utils/db.js';

const LISTED_CHANGES = 100;

export interface TournamentHistoryRow {
  id: string;
  matchNumber: number;
  kind: TournamentMatch['kind'];
  entrantIds: string[];
  /** Résultat enregistré ; vide pour un effacement. */
  scores: number[];
  /** Résultat remplacé ; vide s'il n'y en avait pas. */
  previousScores: number[];
  /** Pseudo du staff ; null pour un vote des membres, vide pour quelqu'un qui n'est plus là. */
  changedBy: string | null;
  createdAt: string;
  undone: boolean;
}

/** Les dernières saisies, de la plus récente à la plus ancienne. */
export async function tournamentHistory(client: Client, tournamentId: string, guildId: string): Promise<TournamentHistoryRow[]> {
  const rows = await prisma.tournamentResultChange.findMany({
    where: { tournamentId, guildId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: LISTED_CHANGES,
  });
  const staffIds = [...new Set(rows.flatMap((row) => row.changedBy ?? []))];
  const staff = staffIds.length ? await client.guilds.cache.get(guildId)?.members.fetch({ user: staffIds }).catch(() => null) : null;
  return rows.map((row) => ({
    id: row.id,
    matchNumber: row.matchNumber,
    kind: tournamentStageMatchKind(row.stage),
    entrantIds: row.entrantIds,
    scores: row.scores,
    previousScores: row.previousScores,
    changedBy: row.changedBy === null ? null : staff?.get(row.changedBy)?.displayName ?? '',
    createdAt: row.createdAt.toISOString(),
    undone: row.undoneAt !== null,
  }));
}
