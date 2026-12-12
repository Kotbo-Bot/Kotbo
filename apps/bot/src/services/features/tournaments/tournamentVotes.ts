/**
 * Votes des matchs d'un tournoi de votes : un message à boutons par match, dans le salon
 * du tournoi, jusqu'à l'heure dite. `syncTournamentVotes` accorde les votes ouverts au
 * tableau ; on peut l'appeler autant qu'on veut, il ne rouvre jamais deux fois un match.
 *
 * Une ligne existe tant que le vote est ouvert. Celui qui la supprime est celui qui met le
 * message à jour : deux passages simultanés ne se marchent pas dessus. La clôture à
 * l'heure dite, qui enregistre un résultat, est dans `tournamentVotesCycle.ts`.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, type Client } from 'discord.js';
import { Prisma, type TournamentVote } from '@prisma/client';
import { planTournamentVotes, type TournamentMatch } from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { COLORS } from '../../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import { fetchGuildChannel } from '../../../utils/panelMessage.js';
import * as m from '../../../lib/paraglide/messages.js';
import { TOURNEY_PREFIX, VOTE_ACTION, boardLabeler, matchPlayers } from './tournamentMessage.js';
import { loadTournament, type LoadedTournament } from './tournamentLoad.js';

const BUTTONS_PER_ROW = 5;
const BUTTON_LABEL_MAX = 80;
/** Sans message au bout de ce délai, l'envoi a été coupé : la ligne est abandonnée. */
const SENDING_MS = 2 * 60_000;

const chunk = <T>(items: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

function voteEmbed(loaded: LoadedTournament, match: TournamentMatch, description: string, locale: BotLocale): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle(m.tourney_vote_title({ title: loaded.tournament.title, number: match.number }, { locale }))
    .setDescription(description);
}

function openVotePayload(loaded: LoadedTournament, match: TournamentMatch, voteId: string, endsAt: Date, locale: BotLocale) {
  const players = matchPlayers(match, boardLabeler(loaded.entrants), locale);
  const until = `<t:${Math.floor(endsAt.getTime() / 1000)}:R>`;
  const buttons = match.slots.map((slot, i) =>
    new ButtonBuilder().setCustomId(`${TOURNEY_PREFIX}${VOTE_ACTION}:${voteId}:${i}`).setLabel((slot?.name ?? '?').slice(0, BUTTON_LABEL_MAX)).setStyle(ButtonStyle.Primary),
  );
  return {
    embeds: [voteEmbed(loaded, match, `${players}\n\n${m.tourney_vote_until({ time: until }, { locale })}`, locale).setColor(COLORS.primary)],
    components: chunk(buttons, BUTTONS_PER_ROW).map((row) => new ActionRowBuilder<ButtonBuilder>().addComponents(row)),
  };
}

async function editVoteMessage(client: Client, vote: TournamentVote, embed: EmbedBuilder): Promise<void> {
  if (!vote.messageId) return;
  const channel = await fetchGuildChannel(client, vote.guildId, vote.channelId);
  if (!channel?.isTextBased()) return;
  await channel.messages.edit(vote.messageId, { embeds: [embed], components: [], allowedMentions: { parse: [] } }).catch(() => null);
}

/** Vrai pour le seul appel qui retire le vote : c'est lui qui écrit la fin du message. */
const claimVote = async (voteId: string) => (await prisma.tournamentVote.deleteMany({ where: { id: voteId } })).count > 0;

const winnerLine = (loaded: LoadedTournament, match: TournamentMatch, winner: number, locale: BotLocale) => {
  const slot = match.slots[winner]!;
  return m.tourney_vote_winner({ name: boardLabeler(loaded.entrants)(slot.id, slot.name) }, { locale });
};

/** Termine un vote dépouillé : le message montre le gagnant et les voix de chacun. */
export async function finishVote(client: Client, vote: TournamentVote, loaded: LoadedTournament, match: TournamentMatch, winner: number, counts: number[], drawn: boolean): Promise<void> {
  if (!(await claimVote(vote.id))) return;
  const locale = await resolveGuildLocale(vote.guildId);
  const labelOf = boardLabeler(loaded.entrants);
  const tally = match.slots
    .map((slot, i) => ({ text: m.tourney_vote_count({ name: labelOf(slot!.id, slot!.name), count: counts[i] }, { locale }), count: counts[i] }))
    .sort((a, b) => b.count - a.count)
    .map((row) => row.text);
  const lines = [winnerLine(loaded, match, winner, locale), '', ...tally, ...(drawn ? ['', m.tourney_vote_drawn({}, { locale })] : [])];
  await editVoteMessage(client, vote, voteEmbed(loaded, match, lines.join('\n'), locale).setColor(COLORS.success));
}

/** Retire un vote que le staff a devancé (match joué) ou qui n'a plus lieu d'être. */
async function withdrawVote(client: Client, vote: TournamentVote, loaded: LoadedTournament, match: TournamentMatch | null): Promise<void> {
  if (!(await claimVote(vote.id))) return;
  const locale = await resolveGuildLocale(vote.guildId);
  const embed = match && match.winner !== null
    ? voteEmbed(loaded, match, winnerLine(loaded, match, match.winner, locale), locale).setColor(COLORS.success)
    : new EmbedBuilder().setTitle(loaded.tournament.title).setDescription(m.tourney_vote_withdrawn({}, { locale })).setColor(COLORS.dark);
  await editVoteMessage(client, vote, embed);
}

/** Pose le vote d'un match. Faux si le salon ne répond pas : inutile d'essayer les suivants. */
async function openVote(client: Client, loaded: LoadedTournament, match: TournamentMatch): Promise<boolean> {
  const { tournament } = loaded;
  const channel = await fetchGuildChannel(client, tournament.guildId, tournament.channelId);
  if (!channel?.isTextBased() || !channel.isSendable()) return false;
  const endsAt = new Date(Date.now() + tournament.voteMinutes * 60_000);
  const vote = await prisma.tournamentVote
    .create({
      data: {
        tournamentId: tournament.id,
        guildId: tournament.guildId,
        phase: match.phase,
        stage: match.stage,
        round: match.round,
        position: match.position,
        entrantIds: match.slots.map((slot) => slot!.id),
        channelId: channel.id,
        endsAt,
      },
    })
    .catch((error: unknown) => {
      // Un autre passage vient d'ouvrir ce vote.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    });
  if (!vote) return true;

  const locale = await resolveGuildLocale(tournament.guildId);
  const message = await channel.send({ ...openVotePayload(loaded, match, vote.id, endsAt, locale), allowedMentions: { parse: [] } }).catch((error: unknown) => {
    logger.warn('Tournament', `Vote du match ${match.number} du tournoi ${tournament.id} non posté:`, error);
    return null;
  });
  if (!message) {
    await claimVote(vote.id);
    return false;
  }
  const saved = await prisma.tournamentVote.updateMany({ where: { id: vote.id }, data: { messageId: message.id } });
  // Le tournoi a été supprimé ou annulé pendant l'envoi.
  if (!saved.count) await message.delete().catch(() => null);
  return true;
}

/** Accorde les votes ouverts au tableau : retire les périmés, ouvre les suivants. */
export async function syncTournamentVotes(client: Client, tournamentId: string): Promise<void> {
  await prisma.tournamentVote.deleteMany({ where: { tournamentId, messageId: null, createdAt: { lt: new Date(Date.now() - SENDING_MS) } } });
  // Les votes avant le tableau : un vote clos entre les deux a déjà son résultat dans le tableau.
  const open = await prisma.tournamentVote.findMany({ where: { tournamentId } });
  const loaded = await loadTournament(tournamentId);
  if (!loaded) return;
  const { status, voteMinutes, votesAtOnce } = loaded.tournament;
  // Terminé compte aussi : la finale saisie par le staff doit donner son gagnant au vote resté ouvert.
  const plan = voteMinutes > 0 && (status === 'RUNNING' || status === 'FINISHED')
    ? planTournamentVotes(loaded.board, open, status === 'RUNNING' && !loaded.draw ? votesAtOnce : 0)
    : { stale: open.map((vote) => ({ vote, match: null })), toOpen: [] };
  for (const { vote, match } of plan.stale) await withdrawVote(client, vote, loaded, match);
  for (const match of plan.toOpen) if (!(await openVote(client, loaded, match))) break;
}

/** Efface les messages de vote d'un tournoi qu'on supprime ; les lignes partent avec lui. */
export async function deleteVoteMessages(client: Client, tournamentId: string): Promise<void> {
  const votes = await prisma.tournamentVote.findMany({ where: { tournamentId, messageId: { not: null } } });
  for (const vote of votes) {
    const channel = await fetchGuildChannel(client, vote.guildId, vote.channelId);
    if (channel?.isTextBased()) await channel.messages.delete(vote.messageId!).catch(() => null);
  }
}

/** Enregistre ou remplace la voix d'un membre, et rend le texte de sa confirmation. */
export async function castTournamentVote(guildId: string, voteId: string, choice: number, userId: string, locale: BotLocale): Promise<string> {
  const closed = m.tourney_vote_closed({}, { locale });
  const vote = await prisma.tournamentVote.findFirst({ where: { id: voteId, guildId, endsAt: { gt: new Date() } } });
  const entrantId = vote?.entrantIds[choice];
  if (!vote || !entrantId) return closed;
  try {
    await prisma.tournamentVoteBallot.upsert({ where: { voteId_userId: { voteId, userId } }, create: { voteId, userId, choice }, update: { choice } });
  } catch (error) {
    // Le vote s'est terminé entre la lecture et l'écriture.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') return closed;
    throw error;
  }
  const [entrant, total] = await Promise.all([
    prisma.tournamentEntrant.findUnique({ where: { id: entrantId }, select: { name: true } }),
    prisma.tournamentVoteBallot.count({ where: { voteId } }),
  ]);
  return m.tourney_vote_done({ name: entrant?.name ?? '?', count: total }, { locale });
}
