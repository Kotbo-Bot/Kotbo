/**
 * Parcours du membre connecté dans les tournois, serveur par serveur (espace `/me`) :
 * ses derniers tournois avec sa place et son bilan, et le total de ceux qui ont commencé.
 * Les joueurs d'une équipe y ont son parcours. Les noms libres n'y figurent pas : rien ne
 * les rattache à un compte.
 */
import type { Client } from 'discord.js';
import { bracketPublicPath, memberTournamentLine, memberTournamentTotals, type MemberTournamentLine, type MemberTournamentTotals } from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { resolveMemberSpaceGuild, type MemberSpaceGuild } from '../../core/memberSpaceGuild.js';
import { TOURNAMENTS_MODULE, loadTournament } from './tournamentsService.js';

/** Tournois relus par serveur : chacun recalcule son tableau. */
const PER_GUILD = 20;
/** Lignes lues au plus, tous serveurs confondus. */
const MAX_ROWS = 200;
/** Le brouillon n'est pas public ; l'annulé n'a rien à montrer. */
const SHOWN_STATUSES = ['REGISTRATION', 'RUNNING', 'FINISHED'];

export interface MemberTournamentEntry extends MemberTournamentLine {
  tournamentId: string;
  title: string;
  status: string;
  /** Fin, sinon début, sinon début prévu. */
  date: string | null;
  /** Page publique du tableau. */
  path: string;
}

export interface MemberTournamentGuild extends MemberSpaceGuild {
  /** Sur les tournois listés qui ont commencé. */
  totals: MemberTournamentTotals;
  tournaments: MemberTournamentEntry[];
}

export async function listMemberTournaments(client: Client, userId: string): Promise<MemberTournamentGuild[]> {
  const rows = await prisma.tournamentEntrant.findMany({
    where: { OR: [{ userId }, { team: { members: { some: { userId } } } }], tournament: { status: { in: SHOWN_STATUSES } } },
    select: { id: true, guildId: true, tournamentId: true },
    orderBy: { tournament: { createdAt: 'desc' } },
    take: MAX_ROWS,
  });
  const byGuild = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byGuild.get(row.guildId) ?? [];
    if (list.length < PER_GUILD) byGuild.set(row.guildId, [...list, row]);
  }

  const guilds = await Promise.all([...byGuild].map(async ([guildId, entrants]) => {
    const guild = await resolveMemberSpaceGuild(client, userId, guildId, TOURNAMENTS_MODULE);
    if (!guild) return null;
    const tournaments = (await Promise.all(entrants.map(async (entrant) => {
      const loaded = await loadTournament(entrant.tournamentId, guildId);
      const line = loaded ? memberTournamentLine(loaded.board, entrant.id) : null;
      if (!loaded || !line) return null;
      const { tournament } = loaded;
      const date = tournament.finishedAt ?? tournament.startedAt ?? tournament.scheduledAt;
      return {
        ...line,
        tournamentId: tournament.id,
        title: tournament.title,
        status: tournament.status,
        date: date?.toISOString() ?? null,
        path: bracketPublicPath(guildId, tournament.id),
      };
    }))).filter((entry): entry is MemberTournamentEntry => entry !== null);
    if (!tournaments.length) return null;
    const totals = memberTournamentTotals(tournaments.filter((entry) => entry.status !== 'REGISTRATION'));
    return { ...guild, totals, tournaments };
  }));
  return guilds
    .filter((guild): guild is MemberTournamentGuild => guild !== null)
    .sort((a, b) => a.guildName.localeCompare(b.guildName, 'fr'));
}
