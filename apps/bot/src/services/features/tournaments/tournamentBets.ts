/**
 * Pronostics d'un match de tournoi, posés sur le module Paris : un pari libre par match,
 * un camp par joueur, tranché tout seul au premier résultat saisi. Le tournoi annulé,
 * rouvert ou supprimé rend les mises des pronostics pas encore tranchés.
 *
 * Ce fichier ne charge pas le tableau : on le lui passe, il ne garde que le lien.
 */
import type { Client } from 'discord.js';
import { findTournamentMatch, type TournamentBoard, type TournamentMatch, type TournamentMatchRef } from '@kotbo/shared';
import type { TournamentBet } from '@prisma/client';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { openOutcomeBet, settleOutcomeBet, voidBetById, type OutcomeBetRefusal } from '../../community/clanBetService.js';

export type TournamentBetRefusal = OutcomeBetRefusal | 'already';

const refOf = (match: TournamentMatch): TournamentMatchRef => ({ phase: match.phase, stage: match.stage, round: match.round, position: match.position });

/** Matchs qui ont déjà leurs pronostics, en `phase.stage.round.position`. */
export async function tournamentBetRefs(tournamentId: string): Promise<Set<string>> {
  const rows = await prisma.tournamentBet.findMany({ where: { tournamentId }, select: { phase: true, stage: true, round: true, position: true } });
  return new Set(rows.map((row) => `${row.phase}.${row.stage}.${row.round}.${row.position}`));
}

export async function openTournamentBet(params: {
  client: Client;
  tournament: { id: string; guildId: string; title: string; channelId: string | null };
  match: TournamentMatch;
  /** Sujet du pari, déjà traduit. */
  subject: string;
  openedBy: string;
}): Promise<{ ok: true; channelId: string } | { ok: false; reason: TournamentBetRefusal }> {
  const { client, tournament, match } = params;
  const ref = refOf(match);
  if (await prisma.tournamentBet.findFirst({ where: { tournamentId: tournament.id, ...ref }, select: { id: true } })) return { ok: false, reason: 'already' };

  const opened = await openOutcomeBet({
    client,
    guildId: tournament.guildId,
    channelId: tournament.channelId,
    openedBy: params.openedBy,
    subject: params.subject,
    sides: match.slots.map((slot) => slot?.name ?? '?'),
  });
  if (!opened.ok) return opened;

  const linked = await prisma.tournamentBet
    .create({ data: { tournamentId: tournament.id, guildId: tournament.guildId, ...ref, entrantIds: match.slots.map((slot) => slot!.id), betId: opened.betId } })
    .catch(() => null);
  if (!linked) {
    // Un autre staff a ouvert ceux de ce match au même moment : le second pari, encore vide, est annulé.
    await voidBetById({ client, guildId: tournament.guildId, betId: opened.betId, resolvedById: null });
    return { ok: false, reason: 'already' };
  }
  return { ok: true, channelId: opened.channelId };
}

/** Tranche les pronostics du match pour la place gagnante, s'il en a. */
export async function settleTournamentBet(client: Client, tournamentId: string, guildId: string, ref: TournamentMatchRef, winnerEntrantId: string): Promise<void> {
  const link = await prisma.tournamentBet.findFirst({ where: { tournamentId, ...ref, closedAt: null } });
  if (!link) return;
  const side = link.entrantIds.indexOf(winnerEntrantId);
  // Le match a changé de joueurs depuis l'ouverture (correction en amont) : l'issue ne
  // correspond à aucun camp, les mises sont rendues.
  if (side < 0) await voidBetById({ client, guildId, betId: link.betId, resolvedById: null });
  else await settleOutcomeBet({ client, guildId, betId: link.betId, side });
  await prisma.tournamentBet.update({ where: { id: link.id }, data: { closedAt: new Date() } });
}

/** Rend les mises de ces pronostics et ferme leurs liens. */
async function voidBets(client: Client, guildId: string, links: TournamentBet[]): Promise<void> {
  for (const link of links) {
    const voided = await voidBetById({ client, guildId, betId: link.betId, resolvedById: null });
    if (!voided.ok && voided.reason === 'busy') {
      logger.warn('Tournament', `Pronostics ${link.betId} occupés, remboursement laissé au balayage des paris.`);
      continue;
    }
    await prisma.tournamentBet.update({ where: { id: link.id }, data: { closedAt: new Date() } });
  }
}

const openBets = (tournamentId: string) => prisma.tournamentBet.findMany({ where: { tournamentId, closedAt: null } });

/** Rend les mises de tous les pronostics encore ouverts du tournoi. */
export async function voidTournamentBets(client: Client, tournamentId: string, guildId: string): Promise<void> {
  await voidBets(client, guildId, await openBets(tournamentId));
}

/** Rend les mises des matchs réglés par forfait : personne ne les a joués. */
export async function voidForfeitedBets(client: Client, tournamentId: string, guildId: string, board: TournamentBoard): Promise<void> {
  const open = await openBets(tournamentId);
  await voidBets(client, guildId, open.filter((bet) => findTournamentMatch(board, bet.phase, bet.stage, bet.round, bet.position)?.forfeit));
}
