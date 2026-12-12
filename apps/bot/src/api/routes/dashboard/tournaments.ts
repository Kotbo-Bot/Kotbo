/**
 * Tournois du dashboard (module Tournois) : brouillon, publication du message
 * d'inscription, participants, lancement, saisie des résultats.
 *
 * Lecture ouverte à qui voit la page ; chaque écriture demande `canManageSettings`.
 * Le tableau est recalculé par `@kotbo/shared` à chaque lecture, rien n'en est stocké.
 */
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { Client } from 'discord.js';
import type { Prisma } from '@prisma/client';
import {
  readTournamentPhases,
  sameTournamentRules,
  tournamentProgress,
  tournamentSeeds,
  tournamentVoteLobbyTooBig,
  validateTournamentDetails,
  TOURNAMENT_VOTE_CHOICES_MAX,
  type TournamentDetailsError,
  type TournamentPhase,
  type TournamentStartBlocker,
} from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { getGuildName, pushAudit, broadcastDashboardStateChange } from '../../shared.js';
import { isGuildChannel } from '../../../utils/panelMessage.js';
import {
  TOURNAMENT_UPDATED,
  addTeamPlayer,
  addTournamentEntrant,
  addTournamentEntrants,
  cancelTournament,
  deleteTournament,
  fillFromWaitlist,
  loadTournament,
  publishTournament,
  queueTournamentEventSync,
  refreshTournamentMessage,
  removeTeamPlayer,
  removeTournamentEntrant,
  reopenTournament,
  reorderTournamentEntrants,
  setEntrantWithdrawn,
  setMatchSchedule,
  setTournamentResult,
  startTournament,
  undoTournamentResult,
  updateTournamentEntrant,
  withEntrantAvatars,
  type EntrantRefusal,
  type EntrantResult,
  type ResultRefusal,
  type TournamentSeeding,
} from '../../../services/features/tournaments/tournamentsService.js';
import { teamSizeLocked } from '../../../services/features/tournaments/tournamentRegistration.js';
import { tournamentHistory } from '../../../services/features/tournaments/tournamentHistory.js';
import { interestedCounts } from '../../../services/features/discordEvents.js';
import { canCreateEvents } from '../../../services/features/mirrorEvent.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

const DISCORD_ID = /^\d{17,20}$/;
const LIST_LIMIT = 50;

const DETAILS_REFUSALS: Record<TournamentDetailsError, string> = {
  TITLE_REQUIRED: 'Donne un titre au tournoi.',
  TITLE_TOO_LONG: 'Le titre est trop long.',
  DESCRIPTION_TOO_LONG: 'La description est trop longue.',
};

const ENTRANT_REFUSALS: Record<EntrantRefusal, [number, string]> = {
  not_found: [404, 'Participant introuvable.'],
  locked: [409, 'Les participants ne se retirent plus une fois le tournoi lancé : remplace-les.'],
  bad_name: [400, 'Donne un nom au participant.'],
  already: [409, 'Ce membre a déjà une place dans le tournoi.'],
  not_member: [400, 'Ce membre n\'est pas sur le serveur.'],
  team_only: [400, 'Ce tournoi se joue par équipes : ajoute le membre dans une équipe.'],
  team_full: [409, 'Cette équipe est complète.'],
  not_started: [409, 'Un forfait se déclare une fois le tournoi lancé.'],
};

const RESULT_REFUSALS: Record<ResultRefusal, [number, string]> = {
  tournament_not_running: [409, 'Le tournoi n\'est pas en cours.'],
  tournament_match_not_found: [404, 'Match introuvable.'],
  tournament_match_not_playable: [409, 'Ce match ne peut pas encore être joué.'],
  tournament_drawing: [409, 'Le tirage au sort est en cours : les matchs commencent ensuite.'],
  tournament_invalid_score: [400, 'Score invalide : le vainqueur doit atteindre le nombre de manches du BO.'],
  tournament_invalid_places: [400, 'Donne une place différente à chaque participant.'],
};

const START_REFUSALS: Record<TournamentStartBlocker, [number, string, string]> = {
  ALREADY_STARTED: [409, 'tournament_already_started', 'Ce tournoi est déjà lancé.'],
  NOT_ENOUGH_ENTRANTS: [400, 'tournament_not_enough_entrants', 'Il faut au moins 2 participants.'],
  NO_VOTE_CHANNEL: [400, 'tournament_no_vote_channel', 'Choisis un salon : c\'est là que le bot poste les votes.'],
  DRAW_WITH_LAYOUT: [400, 'tournament_draw_with_layout', 'Les affiches sont déjà choisies à la main : retire-les pour faire un tirage au sort en direct.'],
};

const SEEDING_AUDIT: Record<TournamentSeeding, string> = { order: '', random: ', têtes de série tirées au sort', live: ', tirage au sort en direct' };

const isSeeding = (value: unknown): value is TournamentSeeding => typeof value === 'string' && Object.hasOwn(SEEDING_AUDIT, value);

interface TournamentBody {
  title?: unknown;
  description?: unknown;
  channelId?: unknown;
  phases?: unknown;
  maxEntrants?: unknown;
  requiredRoleIds?: unknown;
  resultRoleIds?: unknown;
  /** Début prévu (ISO) ; null l'efface. */
  scheduledAt?: unknown;
  /** Durée du vote de chaque match ; 0 = saisie par le staff. */
  voteMinutes?: unknown;
  votesAtOnce?: unknown;
  /** Joueurs par équipe ; 1 = tournoi individuel. */
  teamSize?: unknown;
}

function refuse(c: Context, status: number, code: string, message: string): Response {
  return send(c, { error: message, code }, status);
}

/** Un vote a un bouton par participant : un salon trop grand ne tient pas dans un message. */
const refuseVoteLobby = (c: Context, voteMinutes: number, phases: TournamentPhase[]): Response | null =>
  voteMinutes > 0 && tournamentVoteLobbyTooBig(phases)
    ? refuse(c, 400, 'tournament_vote_lobby_too_big', `Avec des votes, un salon compte ${TOURNAMENT_VOTE_CHOICES_MAX} participants au plus.`)
    : null;

/** Membre visé : un id Discord, null pour le retirer, undefined pour ne rien changer. */
function readUserId(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  return typeof value === 'string' && DISCORD_ID.test(value) ? value : undefined;
}

/** Salon reçu du formulaire : absent = inchangé, vide = aucun. */
function readChannel(value: unknown, current: string | null): string | null {
  if (value === undefined) return current;
  return typeof value === 'string' && value ? value : null;
}

export function createTournamentsRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/tournaments';
  const one = `${base}/:tournamentId`;

  const gate = [
    ...guildRoute(client),
    createMiddleware(async (c, next) => {
      if (c.req.method !== 'GET' && !c.var.effectiveAccess.canManageSettings) {
        return refuse(c, 403, 'tournament_forbidden', 'Permissions insuffisantes');
      }
      await next();
    }),
  ] as const;

  const audit = (c: Context, guildId: string, action: string, details: string) => {
    const user = c.var.dashboardUser;
    return pushAudit(guildId, {
      user: `${user.username} (${user.userId})`,
      action,
      context: getGuildName(client, guildId),
      module: 'Tournois',
      eventType: 'Manuel',
      details,
      channelId: null,
    });
  };

  const findTournament = (guildId: string, tournamentId: string) =>
    prisma.tournament.findFirst({ where: { id: tournamentId, guildId } });

  /** Exécute une écriture et renvoie la réponse, avec le journal d'erreur commun. */
  const write = (label: string, handler: (c: Context, guildId: string) => Promise<Response>) => async (c: Context) => {
    const guildId = c.req.param('guildId')!;
    try {
      return await handler(c, guildId);
    } catch (err) {
      logger.error('TournamentAPI', `${label}:`, err);
      return fail(c, err, 'Erreur lors de la mise à jour du tournoi.', 'TournamentAPI');
    }
  };

  router.get(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const tournaments = await prisma.tournament.findMany({
        where: { guildId },
        orderBy: { createdAt: 'desc' },
        take: LIST_LIMIT,
        include: { _count: { select: { entrants: true } } },
      });
      // Un tournoi fini sans champion annoncé (égalité, tournoi ancien) se relit aussi.
      const boards = new Map(await Promise.all(tournaments
        .filter(({ status, announcedChampionId }) => status === 'RUNNING' || (status === 'FINISHED' && !announcedChampionId))
        .map(async ({ id }) => [id, (await loadTournament(id, guildId))?.board] as const)));
      const champions = await prisma.tournamentEntrant.findMany({
        where: { id: { in: tournaments.flatMap(({ status, announcedChampionId }) => (status === 'FINISHED' && announcedChampionId ? [announcedChampionId] : [])) } },
        select: { tournamentId: true, name: true },
      });
      const championNames = new Map(champions.map(({ tournamentId, name }) => [tournamentId, name]));
      const interested = await interestedCounts(guildId, tournaments.map((tournament) => tournament.discordEventId));
      return send(c, {
        canCreateEvents: await canCreateEvents(client.guilds.cache.get(guildId)),
        tournaments: tournaments.map(({ _count, phases, ...tournament }) => {
          const board = boards.get(tournament.id);
          return {
            ...tournament,
            phases: readTournamentPhases(phases),
            entrantCount: _count.entrants,
            progress: tournament.status === 'RUNNING' && board ? tournamentProgress(board) : null,
            champion: tournament.status === 'FINISHED' ? championNames.get(tournament.id) ?? board?.champion?.name ?? null : null,
            interested: interested.get(tournament.discordEventId ?? '') ?? null,
          };
        }),
      });
    } catch (err) {
      logger.error('TournamentAPI', 'Error listing tournaments:', err);
      return fail(c, err, 'Erreur lors de la récupération des tournois.', 'TournamentAPI');
    }
  });

  router.get(one, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      const loaded = await loadTournament(c.req.param('tournamentId')!, guildId);
      if (!loaded) return refuse(c, 404, 'tournament_not_found', 'Tournoi introuvable.');
      const entrants = await withEntrantAvatars(client, guildId, loaded.entrants);
      const seeds = tournamentSeeds(loaded.board);
      return send(c, {
        tournament: { ...loaded.tournament, phases: readTournamentPhases(loaded.tournament.phases) },
        entrants: entrants.map((entrant) => ({
          id: entrant.id,
          userId: entrant.userId,
          name: entrant.name,
          // 0 pour un nom pas encore tiré au sort.
          seed: seeds.get(entrant.id) ?? 0,
          avatarUrl: entrant.avatarUrl,
          withdrawn: entrant.withdrawnAt !== null,
          members: entrant.members,
          // Qui a le code entre dans l'équipe : seul le staff qui gère le voit.
          teamCode: c.var.effectiveAccess.canManageSettings ? entrant.teamCode : null,
        })),
        // Le rang suffit : l'ordre de la liste est celui des places à venir.
        waiters: loaded.waiters.map(({ userId, name }) => ({ userId, name })),
        board: loaded.board,
        draw: loaded.draw,
      });
    } catch (err) {
      logger.error('TournamentAPI', 'Error fetching tournament:', err);
      return fail(c, err, 'Erreur lors de la récupération du tournoi.', 'TournamentAPI');
    }
  });

  router.post(base, ...gate, write('Error creating tournament', async (c, guildId) => {
    const body = (await readBody<TournamentBody>(c)) ?? {};
    const details = validateTournamentDetails(body);
    if ('error' in details) return refuse(c, 400, 'tournament_bad_details', DETAILS_REFUSALS[details.error]);
    const channelId = readChannel(body.channelId, null);
    if (channelId && !(await isGuildChannel(guildId, channelId))) return refuse(c, 400, 'tournament_bad_channel', 'Salon invalide.');
    const phases = readTournamentPhases(body.phases);
    const tooBig = refuseVoteLobby(c, details.details.voteMinutes, phases);
    if (tooBig) return tooBig;
    const tournament = await prisma.tournament.create({
      data: {
        guildId,
        ...details.details,
        channelId,
        phases: phases as unknown as Prisma.InputJsonValue,
        createdBy: c.var.dashboardUser.userId,
      },
    });
    await audit(c, guildId, 'Création d\'un tournoi', `« ${tournament.title} » (brouillon)`);
    broadcastDashboardStateChange(guildId, TOURNAMENT_UPDATED);
    return send(c, { id: tournament.id }, 201);
  }));

  // Avant le lancement, tout bouge. Ensuite, les phases ne changent que de nom et
  // d'affiches : un autre format effacerait le sens des résultats déjà saisis.
  router.patch(one, ...gate, write('Error updating tournament', async (c, guildId) => {
    const current = await findTournament(guildId, c.req.param('tournamentId')!);
    if (!current) return refuse(c, 404, 'tournament_not_found', 'Tournoi introuvable.');
    if (current.status === 'CANCELLED') return refuse(c, 409, 'tournament_not_editable', 'Ce tournoi est annulé.');
    const body = (await readBody<TournamentBody>(c)) ?? {};

    const started = current.status === 'RUNNING' || current.status === 'FINISHED';
    const details = validateTournamentDetails({
      title: body.title ?? current.title,
      description: body.description ?? current.description,
      maxEntrants: body.maxEntrants ?? current.maxEntrants,
      requiredRoleIds: body.requiredRoleIds ?? current.requiredRoleIds,
      resultRoleIds: body.resultRoleIds ?? current.resultRoleIds,
      scheduledAt: body.scheduledAt !== undefined ? body.scheduledAt : current.scheduledAt,
      // Figés au lancement : des votes sont ouverts avec ces réglages.
      voteMinutes: started ? current.voteMinutes : body.voteMinutes ?? current.voteMinutes,
      votesAtOnce: started ? current.votesAtOnce : body.votesAtOnce ?? current.votesAtOnce,
      teamSize: started ? current.teamSize : body.teamSize ?? current.teamSize,
    });
    if ('error' in details) return refuse(c, 400, 'tournament_bad_details', DETAILS_REFUSALS[details.error]);

    if (await teamSizeLocked(current.id, current.teamSize, details.details.teamSize)) {
      return refuse(c, 409, 'tournament_team_size_locked', 'La taille des équipes ne peut pas changer ainsi avec les inscrits actuels.');
    }

    let phases: Prisma.InputJsonValue | undefined;
    if (body.phases !== undefined) {
      const next = readTournamentPhases(body.phases);
      if (started && !sameTournamentRules(readTournamentPhases(current.phases), next)) {
        return refuse(c, 409, 'tournament_rules_locked', 'Le format ne change plus une fois le tournoi lancé : seuls les noms et les affiches bougent.');
      }
      phases = next as unknown as Prisma.InputJsonValue;
    }

    const tooBig = refuseVoteLobby(c, details.details.voteMinutes, readTournamentPhases(phases ?? current.phases));
    if (tooBig && !started) return tooBig;

    // Le salon ne bouge plus une fois le message posé.
    const channelId = current.messageId ? current.channelId : readChannel(body.channelId, current.channelId);
    if (channelId && channelId !== current.channelId && !(await isGuildChannel(guildId, channelId))) {
      return refuse(c, 400, 'tournament_bad_channel', 'Salon invalide.');
    }

    const updated = await prisma.tournament.updateMany({
      where: { id: current.id, status: current.status },
      data: { ...details.details, channelId, ...(phases !== undefined ? { phases } : {}) },
    });
    if (updated.count === 0) return refuse(c, 409, 'tournament_changed', 'Le tournoi vient de changer d\'état : recharge la page.');
    queueTournamentEventSync(client, current.id);
    if (current.status === 'REGISTRATION') await fillFromWaitlist(client, current.id);
    await refreshTournamentMessage(client, current.id);
    await audit(c, guildId, 'Modification d\'un tournoi', `« ${details.details.title} » (${current.status})`);
    broadcastDashboardStateChange(guildId, TOURNAMENT_UPDATED);
    return send(c, { ok: true });
  }));

  router.delete(one, ...gate, write('Error deleting tournament', async (c, guildId) => {
    const current = await findTournament(guildId, c.req.param('tournamentId')!);
    if (!current || !(await deleteTournament(client, current.id, guildId))) return refuse(c, 404, 'tournament_not_found', 'Tournoi introuvable.');
    await audit(c, guildId, 'Suppression d\'un tournoi', `« ${current.title} »`);
    return send(c, { ok: true });
  }));

  router.post(`${one}/publish`, ...gate, write('Error publishing tournament', async (c, guildId) => {
    const current = await findTournament(guildId, c.req.param('tournamentId')!);
    if (!current) return refuse(c, 404, 'tournament_not_found', 'Tournoi introuvable.');
    const result = await publishTournament(client, current.id);
    if (!result.ok) {
      const refusals = {
        NOT_DRAFT: [409, 'Ce tournoi a déjà été publié.'],
        NO_CHANNEL: [400, 'Choisis un salon avant de publier.'],
        CHANNEL_UNAVAILABLE: [400, 'Le bot ne peut pas écrire dans ce salon.'],
      } as const;
      const [status, message] = refusals[result.reason];
      return refuse(c, status, `tournament_${result.reason.toLowerCase()}`, message);
    }
    await audit(c, guildId, 'Publication d\'un tournoi', `« ${current.title} »`);
    broadcastDashboardStateChange(guildId, TOURNAMENT_UPDATED);
    return send(c, { ok: true });
  }));

  router.post(`${one}/start`, ...gate, write('Error starting tournament', async (c, guildId) => {
    const current = await findTournament(guildId, c.req.param('tournamentId')!);
    if (!current) return refuse(c, 404, 'tournament_not_found', 'Tournoi introuvable.');
    const body = (await readBody<{ seeding?: unknown }>(c)) ?? {};
    const seeding = isSeeding(body.seeding) ? body.seeding : 'order';
    const result = await startTournament(client, current.id, guildId, seeding);
    if (!result.ok) {
      const [status, code, message] = START_REFUSALS[result.reason];
      return refuse(c, status, code, message);
    }
    await audit(c, guildId, 'Lancement d\'un tournoi', `« ${current.title} »${SEEDING_AUDIT[seeding]}`);
    return send(c, { ok: true });
  }));

  router.post(`${one}/reopen`, ...gate, write('Error reopening tournament', async (c, guildId) => {
    const current = await findTournament(guildId, c.req.param('tournamentId')!);
    if (!current) return refuse(c, 404, 'tournament_not_found', 'Tournoi introuvable.');
    if (!(await reopenTournament(client, current.id, guildId))) return refuse(c, 409, 'tournament_not_running', 'Le tournoi n\'est pas en cours.');
    await audit(c, guildId, 'Réouverture d\'un tournoi', `« ${current.title} », résultats effacés`);
    return send(c, { ok: true });
  }));

  router.post(`${one}/cancel`, ...gate, write('Error cancelling tournament', async (c, guildId) => {
    const current = await findTournament(guildId, c.req.param('tournamentId')!);
    if (!current) return refuse(c, 404, 'tournament_not_found', 'Tournoi introuvable.');
    if (!(await cancelTournament(client, current.id, guildId))) return refuse(c, 409, 'tournament_not_cancellable', 'Ce tournoi est déjà terminé ou annulé.');
    await audit(c, guildId, 'Annulation d\'un tournoi', `« ${current.title} »`);
    return send(c, { ok: true });
  }));

  // ── Participants ───────────────────────────────────────────────────────

  const entrantResponse = (c: Context, result: EntrantResult) => {
    if (result.ok) return send(c, { ok: true });
    const [status, message] = ENTRANT_REFUSALS[result.reason];
    return refuse(c, status, `tournament_entrant_${result.reason}`, message);
  };

  router.post(`${one}/entrants`, ...gate, write('Error adding entrant', async (c, guildId) => {
    const body = (await readBody<{ userId?: unknown; name?: unknown }>(c)) ?? {};
    const userId = readUserId(body.userId);
    const result = await addTournamentEntrant(client, c.req.param('tournamentId')!, guildId, { userId: userId ?? null, name: body.name });
    if (result.ok) await audit(c, guildId, 'Ajout d\'un participant', userId ?? String(body.name ?? ''));
    return entrantResponse(c, result);
  }));

  router.post(`${one}/entrants/bulk`, ...gate, write('Error adding entrants', async (c, guildId) => {
    const body = (await readBody<{ names?: unknown }>(c)) ?? {};
    const names = Array.isArray(body.names) ? body.names.filter((name): name is string => typeof name === 'string') : [];
    const result = await addTournamentEntrants(client, c.req.param('tournamentId')!, guildId, names);
    if (!result.ok) return entrantResponse(c, result);
    await audit(c, guildId, 'Ajout de participants', `${result.added} noms`);
    return send(c, { added: result.added });
  }));

  router.put(`${one}/entrants/:entrantId/withdrawn`, ...gate, write('Error withdrawing entrant', async (c, guildId) => {
    const withdrawn = (await readBody<{ withdrawn?: unknown }>(c))?.withdrawn === true;
    const result = await setEntrantWithdrawn(client, c.req.param('tournamentId')!, guildId, c.req.param('entrantId')!, withdrawn);
    if (result.ok) await audit(c, guildId, withdrawn ? 'Forfait d\'un participant' : 'Forfait annulé', c.req.param('entrantId')!);
    return entrantResponse(c, result);
  }));

  router.post(`${one}/entrants/:entrantId/members`, ...gate, write('Error adding team player', async (c, guildId) => {
    const userId = readUserId((await readBody<{ userId?: unknown }>(c))?.userId);
    if (!userId) return entrantResponse(c, { ok: false, reason: 'not_member' });
    const result = await addTeamPlayer(client, c.req.param('tournamentId')!, guildId, c.req.param('entrantId')!, userId);
    if (result.ok) await audit(c, guildId, 'Ajout d\'un joueur dans une équipe', userId);
    return entrantResponse(c, result);
  }));

  router.delete(`${one}/entrants/:entrantId/members/:userId`, ...gate, write('Error removing team player', async (c, guildId) => {
    const userId = c.req.param('userId')!;
    const result = await removeTeamPlayer(client, c.req.param('tournamentId')!, guildId, c.req.param('entrantId')!, userId);
    if (result.ok) await audit(c, guildId, 'Retrait d\'un joueur d\'une équipe', userId);
    return entrantResponse(c, result);
  }));

  router.put(`${one}/entrants/order`, ...gate, write('Error reordering entrants', async (c, guildId) => {
    const body = (await readBody<{ entrantIds?: unknown }>(c)) ?? {};
    const ids = Array.isArray(body.entrantIds) ? body.entrantIds.filter((id): id is string => typeof id === 'string') : [];
    if (!(await reorderTournamentEntrants(client, c.req.param('tournamentId')!, guildId, ids))) {
      return refuse(c, 409, 'tournament_entrant_locked', 'Les têtes de série sont figées une fois le tournoi lancé.');
    }
    return send(c, { ok: true });
  }));

  router.patch(`${one}/entrants/:entrantId`, ...gate, write('Error updating entrant', async (c, guildId) => {
    const body = (await readBody<{ userId?: unknown; name?: unknown }>(c)) ?? {};
    const result = await updateTournamentEntrant(client, c.req.param('tournamentId')!, guildId, c.req.param('entrantId')!, {
      userId: readUserId(body.userId),
      name: body.name,
    });
    if (result.ok) await audit(c, guildId, 'Modification d\'un participant', c.req.param('entrantId')!);
    return entrantResponse(c, result);
  }));

  router.delete(`${one}/entrants/:entrantId`, ...gate, write('Error removing entrant', async (c, guildId) => {
    const result = await removeTournamentEntrant(client, c.req.param('tournamentId')!, guildId, c.req.param('entrantId')!);
    if (result.ok) await audit(c, guildId, 'Retrait d\'un participant', c.req.param('entrantId')!);
    return entrantResponse(c, result);
  }));

  // ── Résultats ──────────────────────────────────────────────────────────

  const matchPath = `${one}/results/:phase/:stage/:round/:position`;
  const readRef = (c: Context) => ({
    phase: Number(c.req.param('phase')!),
    stage: c.req.param('stage')!,
    round: Number(c.req.param('round')!),
    position: Number(c.req.param('position')!),
  });
  const validRef = (ref: ReturnType<typeof readRef>) =>
    [ref.phase, ref.round, ref.position].every((n) => Number.isInteger(n) && n >= 0) && /^[A-Z0-9]{1,4}$/.test(ref.stage);

  const resultResponse = async (c: Context, guildId: string, input: { scores?: unknown; places?: unknown } | null) => {
    const ref = readRef(c);
    if (!validRef(ref)) return refuse(c, 404, 'tournament_match_not_found', 'Match introuvable.');
    const result = await setTournamentResult(client, c.req.param('tournamentId')!, guildId, ref, input, c.var.dashboardUser.userId);
    if (!result.ok) {
      const [status, message] = RESULT_REFUSALS[result.reason];
      return refuse(c, status, result.reason, message);
    }
    return send(c, { board: result.board });
  };

  router.put(matchPath, ...gate, write('Error saving result', async (c, guildId) => {
    const body = (await readBody<{ scores?: unknown; places?: unknown }>(c)) ?? {};
    return resultResponse(c, guildId, body);
  }));

  router.delete(matchPath, ...gate, write('Error clearing result', async (c, guildId) => resultResponse(c, guildId, null)));

  router.put(`${one}/schedule/:phase/:stage/:round/:position`, ...gate, write('Error scheduling match', async (c, guildId) => {
    const ref = readRef(c);
    const body = (await readBody<{ startsAt?: unknown; place?: unknown }>(c)) ?? {};
    const outcome = validRef(ref) ? await setMatchSchedule(client, c.req.param('tournamentId')!, guildId, ref, body) : 'not_found';
    if (outcome === 'done') return send(c, { ok: true });
    const reason = outcome === 'not_running' ? 'tournament_not_running' : 'tournament_match_not_found';
    return refuse(c, RESULT_REFUSALS[reason][0], reason, RESULT_REFUSALS[reason][1]);
  }));

  router.get(`${one}/history`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    try {
      return send(c, { changes: await tournamentHistory(client, c.req.param('tournamentId')!, guildId) });
    } catch (err) {
      logger.error('TournamentAPI', 'Error fetching history:', err);
      return fail(c, err, 'Erreur lors de la récupération de l\'historique.', 'TournamentAPI');
    }
  });

  router.post(`${one}/history/:changeId/undo`, ...gate, write('Error undoing result', async (c, guildId) => {
    const outcome = await undoTournamentResult(client, c.req.param('tournamentId')!, guildId, c.req.param('changeId')!, c.var.dashboardUser.userId);
    if (outcome === 'not_running') return refuse(c, 409, 'tournament_not_running', 'Le tournoi n\'est pas en cours.');
    if (outcome === 'stale') return refuse(c, 409, 'tournament_undo_stale', 'Un autre résultat a été saisi entre-temps : recharge la page.');
    await audit(c, guildId, 'Annulation d\'une saisie', c.req.param('changeId')!);
    return send(c, { ok: true });
  }));

  return router;
}
