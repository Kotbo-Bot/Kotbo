/**
 * Passage de chaque minute sur les tournois : dépouille les votes échus, puis ouvre les
 * suivants. Il rattrape aussi un envoi raté ou un redémarrage du bot, y compris au milieu
 * d'un tirage au sort en direct.
 */
import { randomInt } from 'node:crypto';
import type { Client } from 'discord.js';
import type { TournamentVote } from '@prisma/client';
import { findTournamentMatch, tallyTournamentVotes, tournamentVoteResult } from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { servedGuildIds } from '../../../utils/servedGuilds.js';
import { isModuleEnabled } from '../../core/moduleGate.js';
import { loadTournament } from './tournamentLoad.js';
import { finishVote, syncTournamentVotes } from './tournamentVotes.js';
import { TOURNAMENTS_MODULE, resumeTournamentDraw, setTournamentResult } from './tournamentsService.js';

/** Enregistre le choix des membres. Un match déjà joué ou changé est laissé à `syncTournamentVotes`. */
async function closeVote(client: Client, vote: TournamentVote): Promise<void> {
  const loaded = await loadTournament(vote.tournamentId);
  const match = loaded && findTournamentMatch(loaded.board, vote.phase, vote.stage, vote.round, vote.position);
  if (!loaded || match?.status !== 'ready') return;
  const ballots = await prisma.tournamentVoteBallot.findMany({ where: { voteId: vote.id }, select: { choice: true } });
  const counts = tallyTournamentVotes(vote.entrantIds.length, ballots.map((ballot) => ballot.choice));
  const { input, drawn } = tournamentVoteResult(match, counts, (max) => randomInt(0, max));
  const { phase, stage, round, position } = vote;
  const saved = await setTournamentResult(client, vote.tournamentId, vote.guildId, { phase, stage, round, position }, input, null, vote.entrantIds);
  if (!saved.ok) return;
  const winner = 'places' in input ? input.places.indexOf(1) : input.scores[0] > input.scores[1] ? 0 : 1;
  await finishVote(client, vote, loaded, match, winner, counts, drawn);
}

export async function runTournamentVotesCycle(client: Client): Promise<void> {
  const guildId = { in: servedGuildIds(client) };
  const drawing = await prisma.tournament.findMany({ where: { guildId, status: 'RUNNING', drawStartsAt: { not: null } }, select: { id: true } });
  for (const { id } of drawing) resumeTournamentDraw(client, id);

  const due = await prisma.tournamentVote.findMany({ where: { guildId, endsAt: { lte: new Date() }, messageId: { not: null } }, orderBy: { endsAt: 'asc' } });
  for (const vote of due) {
    // Module éteint : les votes attendent son retour, comme le reste du tournoi.
    if (!(await isModuleEnabled(vote.guildId, TOURNAMENTS_MODULE))) continue;
    await closeVote(client, vote).catch((error: unknown) => {
      logger.error('Tournament', `Dépouillement du vote ${vote.id} impossible:`, error);
    });
  }

  // Un tournoi fini ou annulé garde des votes ouverts si le bot s'est arrêté à ce moment-là.
  const active = await prisma.tournament.findMany({
    where: { guildId, OR: [{ status: 'RUNNING', voteMinutes: { gt: 0 } }, { votes: { some: {} } }] },
    select: { id: true, guildId: true },
  });
  for (const tournament of active) {
    if (!(await isModuleEnabled(tournament.guildId, TOURNAMENTS_MODULE))) continue;
    await syncTournamentVotes(client, tournament.id).catch((error: unknown) => {
      logger.error('Tournament', `Votes du tournoi ${tournament.id} non mis à jour:`, error);
    });
  }
}
