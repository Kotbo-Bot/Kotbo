import type { Prisma } from '@prisma/client';
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { getBotRoleAccess } from '../../../utils/botRoleAccess.js';
import { upsertRetryingRace } from '../../../utils/upsertRetry.js';
import { logger } from '../../../utils/logger.js';
import { getGuildName, pushAudit, broadcastDashboardStateChange } from '../../shared.js';
import { busyTaskError, clanTasks, runDistribution, runClear, runClanArtifactCleanup, handleEndSeason, settleRaidBeforeSeasonEnd } from '../../../services/community/clanService.js';
import { contributorName, presentSeasonResults, readSeasonContributions, replaceLeaderRoles } from '../../../services/community/clanSeasonLeaders.js';
import { clanSeasonResults, withRefunds } from '../../../services/community/clanSeasonPolicy.js';
import type { BetSettlement, FullBet } from '../../../services/community/clanBetService.js';
import { previewRebalance, runRebalance, RebalanceInputError } from '../../../services/community/clanRebalanceService.js';
import { REBALANCE_MODES } from '../../../services/community/clanRebalancePolicy.js';
import { memberProfileIdentity } from '../../../services/moderation/memberIdentityService.js';
import { setDashboardModuleStatus } from '../../../services/core/moduleActivationService.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
import { BET_ACCEPT_WINDOW_HOURS_MAX, BET_ACCEPT_WINDOW_HOURS_MIN, BET_DEBT_CEILING, BET_OPEN_PER_MEMBER_CEILING, BET_PARTICIPANTS_CEILING, BET_PARTICIPANTS_MIN, BET_SEASON_REWARD_CEILING, BET_SIDES_CEILING, BET_SIDES_MIN, BET_STAKE_MODES, CLAN_BET_SETTINGS_SELECT, MAX_CLAN_POINTS_PER_LEVEL_UP, MIN_CLAN_REFERENCE_LEVEL, errorMessage, firmDebtOf, normalizeClanBetSettings, type BetStakeMode } from '@kotbo/shared';
import { publicErrorMessage } from '../../../utils/publicError.js';
import { getCachedFeatureAccess } from './featureGate.js';

/** Garde-fou sur les ajustements manuels : au-delà, c'est une faute de frappe. */
const MAX_MANUAL_POINTS = 1_000_000;

/** Pseudo-membre portant les points attribués au clan entier. */
const CLAN_WIDE_USER_ID = 'system_manual_points';

/**
 * Segments d'URL qui désignent une action et non l'identifiant d'un clan : sans
 * cette liste, un PUT sur /clans/reset-all irait chercher un clan « reset-all ».
 */
const RESERVED_SUBACTIONS = new Set([
  'distribute',
  'clear',
  'rebalance',
  'points',
  'reset-season',
  'reset-all',
  'rollback-season',
  'bets',
]);

const LEVELING_CLAN_FIELDS = new Set(['clanRewardXpBoost', 'clanRewardXpBoostRate']);

export function createClansRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId';
  const gate = guildRoute(client);

  async function answerBetDecision(
    c: Context,
    settled: BetSettlement,
    action: string,
    describe: (bet: FullBet) => string,
  ): Promise<Response> {
    if (!settled.ok) {
      // Le message du bot cite le statut brut de la base : il n'aide pas à l'écran.
      if (settled.reason === 'busy' || settled.reason === 'not-active') return send(c, { error: 'Ce pari vient d\'être traité.' }, 409);
      return send(c, { error: settled.message }, settled.reason === 'not-found' ? 404 : 400);
    }
    const guildId = c.req.param('guildId') as string;
    const user = c.var.dashboardUser;
    await pushAudit(guildId, {
      user: `${user.username} (${user.userId})`,
      action,
      context: getGuildName(client, guildId),
      module: 'Clans',
      eventType: 'Manuel',
      details: describe(settled.bet),
      channelId: null,
    });
    broadcastDashboardStateChange(guildId, 'clans_updated');
    return send(c, { success: true });
  }

  router.get(`${base}/clans`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const guildData = await prisma.guild.findUnique({
        where: { id: guildId },
        select: {
          clansEnabled: true,
          clanAutoAssignOnJoin: true,
          clanWeeklyDigest: true,
          currentClanSeason: true,
          clanXpFromLevelUp: true,
          clanXpPerLevelUp: true,
          clanXpLevelUpProportional: true,
          clanXpReferenceLevel: true,
          clanXpFromBoost: true,
          clanXpPerBoost: true,
          clanAnnouncementChannelId: true,
          clanPointsFeedChannelId: true,
          clanRewardGiveaway: true,
          clanRewardXpBoost: true,
          clanRewardXpBoostRate: true,
          clanRewardLeaderRole: true,
          lastWinningClanId: true,
          clanSeasonStartsAt: true,
          clanSeasonEndsAt: true,
          ...CLAN_BET_SETTINGS_SELECT,
        },
      });

      if (!guildData) {
        return send(c, { error: 'Serveur non trouvé en base de données.' }, 404);
      }

      const clans = await prisma.clan.findMany({
        where: { guildId },
        orderBy: { name: 'asc' },
      });

      // Calculer dynamiquement le nombre de membres et l'XP de la saison en cours pour chaque clan
      const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
      
      const clansWithStats = await Promise.all(
        clans.map(async (clan) => {
          // Nombre de membres réels ayant le rôle actuellement
          const memberCount = discordGuild?.roles.cache.get(clan.roleId)?.members.size ?? 0;

          // Somme des contributions d'XP pour la saison active
          const aggregate = await prisma.clanMemberContribution.aggregate({
            where: {
              guildId,
              clanId: clan.id,
              season: guildData.currentClanSeason,
            },
            _sum: { xp: true },
          });

          return {
            ...clan,
            memberCount,
            totalXp: aggregate._sum.xp ?? 0,
          };
        })
      );

      const taskInProgress = clanTasks.get(guildId) || null;

      return send(c, {
        clansEnabled: guildData.clansEnabled,
        clanAutoAssignOnJoin: guildData.clanAutoAssignOnJoin,
        clanWeeklyDigest: guildData.clanWeeklyDigest,
        currentClanSeason: guildData.currentClanSeason,
        clanXpFromLevelUp: guildData.clanXpFromLevelUp,
        clanXpPerLevelUp: guildData.clanXpPerLevelUp,
        clanXpLevelUpProportional: guildData.clanXpLevelUpProportional,
        clanXpReferenceLevel: guildData.clanXpReferenceLevel,
        clanXpFromBoost: guildData.clanXpFromBoost,
        clanXpPerBoost: guildData.clanXpPerBoost,
        clanAnnouncementChannelId: guildData.clanAnnouncementChannelId,
        clanPointsFeedChannelId: guildData.clanPointsFeedChannelId,
        clanRewardGiveaway: guildData.clanRewardGiveaway,
        clanRewardXpBoost: guildData.clanRewardXpBoost,
        clanRewardXpBoostRate: guildData.clanRewardXpBoostRate,
        clanRewardLeaderRole: guildData.clanRewardLeaderRole,
        lastWinningClanId: guildData.lastWinningClanId,
        clanSeasonStartsAt: guildData.clanSeasonStartsAt,
        clanSeasonEndsAt: guildData.clanSeasonEndsAt,
        ...normalizeClanBetSettings(guildData),
        clans: clansWithStats,
        // La page signale un rôle de clan ou de chef que le bot ne pourra pas donner.
        botRoleAccess: discordGuild ? await getBotRoleAccess(discordGuild) : null,
        taskInProgress,
      });
    } catch (err) {
      logger.error('ClansAPI', 'Error fetching clans data:', err);
      return fail(c, err, 'Erreur lors de la récupération des clans.', 'ClansAPI');
    }
  });

  router.patch(`${base}/clans`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    try {
      const body = await readBody<{
        clansEnabled?: boolean;
        clanAutoAssignOnJoin?: boolean;
        clanWeeklyDigest?: boolean;
        clanXpFromLevelUp?: boolean;
        clanXpPerLevelUp?: number;
        clanXpLevelUpProportional?: boolean;
        clanXpReferenceLevel?: number;
        clanXpFromBoost?: boolean;
        clanXpPerBoost?: number;
        clanAnnouncementChannelId?: string | null;
        clanPointsFeedChannelId?: string | null;
        clanRewardGiveaway?: boolean;
        clanRewardXpBoost?: boolean;
        clanRewardXpBoostRate?: number;
        clanRewardLeaderRole?: boolean;
        clanSeasonStartsAt?: string | null;
        clanSeasonEndsAt?: string | null;
        betsEnabled?: boolean;
        betChannelId?: string | null;
        betAnnouncementChannelId?: string | null;
        betMinStake?: number;
        betMaxStake?: number;
        betMaxOpenPerMember?: number;
        betAcceptWindowHours?: number;
        betAllowDebt?: boolean;
        betMaxDebt?: number;
        betDebtResetOnSeason?: boolean;
        betResolverRoleIds?: string[];
        betAllowPool?: boolean;
        betAllowTeams?: boolean;
        betAllowOpen?: boolean;
        betStakeMode?: BetStakeMode;
        betMaxParticipants?: number;
        betMaxSides?: number;
        betSeasonRewardEnabled?: boolean;
        betSeasonRewardRoleId?: string | null;
        betRewardTop1?: number;
        betRewardTop2?: number;
        betRewardTop3?: number;
      }>(c);
      // Sans droit Clans, la page Niveaux ne règle que le bonus d'XP du clan vainqueur.
      const access = c.var.access;
      if (!access.canManageSettings && Object.keys(body ?? {}).some((key) => !LEVELING_CLAN_FIELDS.has(key))) {
        const rights = await getCachedFeatureAccess(client, guildId, access, user.userId);
        if (rights.clans?.canConfigure !== true) return send(c, { error: 'Accès refusé', code: 'feature_denied', featureKey: 'clans' }, 403);
      }

      const updateData: Prisma.GuildUncheckedUpdateInput & { clanSeasonStartsAt?: Date | null; clanSeasonEndsAt?: Date | null } = {};
      if (body?.clanAutoAssignOnJoin !== undefined) updateData.clanAutoAssignOnJoin = body.clanAutoAssignOnJoin;
      if (body?.clanWeeklyDigest !== undefined) updateData.clanWeeklyDigest = body.clanWeeklyDigest;
      if (body?.clanXpFromLevelUp !== undefined) updateData.clanXpFromLevelUp = body.clanXpFromLevelUp;
      if (body?.clanXpPerLevelUp !== undefined) {
        if (typeof body.clanXpPerLevelUp !== 'number' || body.clanXpPerLevelUp < 0) {
          return send(c, { error: 'Le nombre de points par passage de niveau doit être un entier positif.' }, 400);
        }
        updateData.clanXpPerLevelUp = Math.min(MAX_CLAN_POINTS_PER_LEVEL_UP, Math.floor(body.clanXpPerLevelUp));
      }
      if (body?.clanXpLevelUpProportional !== undefined) updateData.clanXpLevelUpProportional = body.clanXpLevelUpProportional;
      if (body?.clanXpReferenceLevel !== undefined) {
        if (typeof body.clanXpReferenceLevel !== 'number' || body.clanXpReferenceLevel < MIN_CLAN_REFERENCE_LEVEL) {
          return send(c, { error: `Le niveau de référence doit être un entier supérieur ou égal à ${MIN_CLAN_REFERENCE_LEVEL}.` }, 400);
        }
        updateData.clanXpReferenceLevel = Math.min(1_000, Math.floor(body.clanXpReferenceLevel));
      }
      if (body?.clanXpFromBoost !== undefined) updateData.clanXpFromBoost = body.clanXpFromBoost;
      if (body?.clanXpPerBoost !== undefined) {
        if (typeof body.clanXpPerBoost !== 'number' || body.clanXpPerBoost < 0) {
          return send(c, { error: 'Le nombre de points par boost doit être un entier positif.' }, 400);
        }
        updateData.clanXpPerBoost = Math.min(MAX_CLAN_POINTS_PER_LEVEL_UP, Math.floor(body.clanXpPerBoost));
      }
      if (body?.clanAnnouncementChannelId !== undefined) updateData.clanAnnouncementChannelId = body.clanAnnouncementChannelId || null;
      if (body?.clanPointsFeedChannelId !== undefined) updateData.clanPointsFeedChannelId = body.clanPointsFeedChannelId || null;
      if (body?.clanRewardGiveaway !== undefined) updateData.clanRewardGiveaway = body.clanRewardGiveaway;
      if (body?.clanRewardXpBoost !== undefined) updateData.clanRewardXpBoost = body.clanRewardXpBoost;
      if (body?.clanRewardXpBoostRate !== undefined) {
        if (typeof body.clanRewardXpBoostRate !== 'number' || body.clanRewardXpBoostRate < 1.0) {
          return send(c, { error: "Le taux de boost d'XP doit être supérieur ou égal à 1.0." }, 400);
        }
        updateData.clanRewardXpBoostRate = body.clanRewardXpBoostRate;
      }
      if (body?.clanRewardLeaderRole !== undefined) updateData.clanRewardLeaderRole = body.clanRewardLeaderRole;
      if (body?.clanSeasonStartsAt !== undefined) {
        const startsAt = body.clanSeasonStartsAt ? new Date(body.clanSeasonStartsAt) : null;
        if (startsAt && Number.isNaN(startsAt.getTime())) {
          return send(c, { error: 'La date de début de saison est invalide.' }, 400);
        }
        updateData.clanSeasonStartsAt = startsAt;
      }
      if (body?.clanSeasonEndsAt !== undefined) {
        const endsAt = body.clanSeasonEndsAt ? new Date(body.clanSeasonEndsAt) : null;
        if (endsAt && Number.isNaN(endsAt.getTime())) {
          return send(c, { error: 'La date de fin de saison est invalide.' }, 400);
        }
        updateData.clanSeasonEndsAt = endsAt;
      }
      // La durée de la saison sert de gabarit pour toutes les suivantes : une fin
      // antérieure au début enchaînerait des saisons déjà expirées.
      if (updateData.clanSeasonStartsAt !== undefined || updateData.clanSeasonEndsAt !== undefined) {
        // Une seule des deux dates envoyée : l'autre reste celle en base.
        const stored = updateData.clanSeasonStartsAt !== undefined && updateData.clanSeasonEndsAt !== undefined
          ? null
          : await prisma.guild.findUnique({ where: { id: guildId }, select: { clanSeasonStartsAt: true, clanSeasonEndsAt: true } });
        const startsAt = updateData.clanSeasonStartsAt !== undefined ? updateData.clanSeasonStartsAt : stored?.clanSeasonStartsAt;
        const endsAt = updateData.clanSeasonEndsAt !== undefined ? updateData.clanSeasonEndsAt : stored?.clanSeasonEndsAt;
        if (startsAt && endsAt && new Date(endsAt as Date).getTime() <= new Date(startsAt as Date).getTime()) {
          return send(c, { error: 'La date de fin de saison doit être postérieure à la date de début.' }, 400);
        }
      }

      // Réglages de l'onglet Paris. Les bornes viennent de `@kotbo/shared` pour
      // que le formulaire et l'API refusent exactement les mêmes valeurs.
      if (body?.betsEnabled !== undefined) updateData.betsEnabled = body.betsEnabled;
      if (body?.betAllowDebt !== undefined) updateData.betAllowDebt = body.betAllowDebt;
      if (body?.betDebtResetOnSeason !== undefined) updateData.betDebtResetOnSeason = body.betDebtResetOnSeason;
      if (body?.betChannelId !== undefined) updateData.betChannelId = body.betChannelId || null;
      if (body?.betAnnouncementChannelId !== undefined) updateData.betAnnouncementChannelId = body.betAnnouncementChannelId || null;
      if (body?.betResolverRoleIds !== undefined) {
        if (!Array.isArray(body.betResolverRoleIds)) {
          return send(c, { error: 'La liste des rôles arbitres est invalide.' }, 400);
        }
        updateData.betResolverRoleIds = [...new Set(
          body.betResolverRoleIds.filter((id): id is string => typeof id === 'string' && /^\d{17,20}$/.test(id)),
        )];
      }

      // Les mises sont normalisées ensemble : une mise minimale au-dessus de la
      // maximale rendrait tout pari impossible sans que rien ne le signale.
      if (body?.betMinStake !== undefined || body?.betMaxStake !== undefined) {
        const current = await prisma.guild.findUnique({
          where: { id: guildId },
          select: { betMinStake: true, betMaxStake: true },
        });
        const normalized = normalizeClanBetSettings({
          betMinStake: body?.betMinStake ?? current?.betMinStake,
          betMaxStake: body?.betMaxStake ?? current?.betMaxStake,
        });
        updateData.betMinStake = normalized.betMinStake;
        updateData.betMaxStake = normalized.betMaxStake;
      }

      if (body?.betMaxOpenPerMember !== undefined) {
        if (typeof body.betMaxOpenPerMember !== 'number' || body.betMaxOpenPerMember < 1) {
          return send(c, { error: 'Le nombre de paris simultanés doit être un entier supérieur ou égal à 1.' }, 400);
        }
        updateData.betMaxOpenPerMember = Math.min(BET_OPEN_PER_MEMBER_CEILING, Math.floor(body.betMaxOpenPerMember));
      }
      if (body?.betAcceptWindowHours !== undefined) {
        if (typeof body.betAcceptWindowHours !== 'number' || body.betAcceptWindowHours < BET_ACCEPT_WINDOW_HOURS_MIN) {
          return send(c, { error: `Le délai d'acceptation doit être d'au moins ${BET_ACCEPT_WINDOW_HOURS_MIN} heure.` }, 400);
        }
        updateData.betAcceptWindowHours = Math.min(BET_ACCEPT_WINDOW_HOURS_MAX, Math.floor(body.betAcceptWindowHours));
      }
      if (body?.betMaxDebt !== undefined) {
        if (typeof body.betMaxDebt !== 'number' || body.betMaxDebt < 0) {
          return send(c, { error: 'Le plafond de dette doit être un entier positif.' }, 400);
        }
        updateData.betMaxDebt = Math.min(BET_DEBT_CEILING, Math.floor(body.betMaxDebt));
      }

      for (const flag of ['betAllowPool', 'betAllowTeams', 'betAllowOpen'] as const) {
        if (body?.[flag] !== undefined) {
          if (typeof body[flag] !== 'boolean') {
            return send(c, { error: `Le réglage ${flag} doit être un booléen.` }, 400);
          }
          updateData[flag] = body[flag];
        }
      }

      // Le mode par camp divise la mise entre les places d'un camp, ce qui exige
      // des camps à effectif fixe : la contrainte est appliquée à la création du
      // pari, où le nombre de places est connu.
      if (body?.betStakeMode !== undefined) {
        if (!BET_STAKE_MODES.includes(body.betStakeMode)) {
          return send(c, { error: 'Le mode de mise doit valoir PER_MEMBER ou PER_SIDE.' }, 400);
        }
        updateData.betStakeMode = body.betStakeMode;
      }

      if (body?.betMaxParticipants !== undefined) {
        if (typeof body.betMaxParticipants !== 'number' || body.betMaxParticipants < BET_PARTICIPANTS_MIN) {
          return send(c, { error: `Un pari doit accepter au moins ${BET_PARTICIPANTS_MIN} participants.` }, 400);
        }
        updateData.betMaxParticipants = Math.min(BET_PARTICIPANTS_CEILING, Math.floor(body.betMaxParticipants));
      }

      if (body?.betMaxSides !== undefined) {
        if (typeof body.betMaxSides !== 'number' || body.betMaxSides < BET_SIDES_MIN) {
          return send(c, { error: `Un pari doit compter au moins ${BET_SIDES_MIN} camps.` }, 400);
        }
        updateData.betMaxSides = Math.min(BET_SIDES_CEILING, Math.floor(body.betMaxSides));
      }

      if (body?.betSeasonRewardEnabled !== undefined) {
        if (typeof body.betSeasonRewardEnabled !== 'boolean') {
          return send(c, { error: 'Le réglage betSeasonRewardEnabled doit être un booléen.' }, 400);
        }
        updateData.betSeasonRewardEnabled = body.betSeasonRewardEnabled;
      }
      if (body?.betSeasonRewardRoleId !== undefined) {
        updateData.betSeasonRewardRoleId = body.betSeasonRewardRoleId || null;
      }

      // Les trois primes partagent la même borne : une prime sans plafond
      // verserait au podium plus de points que la saison n'en a distribués.
      for (const key of ['betRewardTop1', 'betRewardTop2', 'betRewardTop3'] as const) {
        if (body?.[key] === undefined) continue;
        if (typeof body[key] !== 'number' || body[key] < 0) {
          return send(c, { error: 'Une prime de fin de saison doit être un entier positif ou nul.' }, 400);
        }
        updateData[key] = Math.min(BET_SEASON_REWARD_CEILING, Math.floor(body[key]));
      }

      if (Object.keys(updateData).length === 0 && body?.clansEnabled === undefined) {
        return send(c, { error: 'Aucune donnée valide à mettre à jour.' }, 400);
      }

      // L'interrupteur de la page passe par la bascule de module plutôt que par
      // la colonne : elle seule tient la ligne du registre et la colonne au même
      // état, et invalide la garde d'exécution. Uniquement sur un vrai
      // changement : la page renvoie l'interrupteur à chaque enregistrement, et
      // la bascule republie les commandes du serveur au passage.
      if (body?.clansEnabled !== undefined) {
        const current = await prisma.guild.findUnique({
          where: { id: guildId },
          select: { clansEnabled: true },
        });
        if (current && current.clansEnabled !== body.clansEnabled) {
          await setDashboardModuleStatus(guildId, 'clans', body.clansEnabled);
        }
      }

      const updatedGuild = Object.keys(updateData).length > 0
        ? await prisma.guild.update({ where: { id: guildId }, data: updateData })
        : await prisma.guild.findUniqueOrThrow({ where: { id: guildId } });

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Mise à jour configuration Clans',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: `Paramètres clans mis à jour. Activé: ${updatedGuild.clansEnabled}, Auto-assignation à la jointure: ${updatedGuild.clanAutoAssignOnJoin}, XP Level Up: ${updatedGuild.clanXpFromLevelUp} (${updatedGuild.clanXpPerLevelUp} pts)`,
        channelId: null,
      });

      broadcastDashboardStateChange(guildId, 'clans_updated');

      return send(c, {
        clansEnabled: updatedGuild.clansEnabled,
        clanAutoAssignOnJoin: updatedGuild.clanAutoAssignOnJoin,
        clanWeeklyDigest: updatedGuild.clanWeeklyDigest,
        clanXpFromLevelUp: updatedGuild.clanXpFromLevelUp,
        clanXpPerLevelUp: updatedGuild.clanXpPerLevelUp,
        clanXpLevelUpProportional: updatedGuild.clanXpLevelUpProportional,
        clanXpReferenceLevel: updatedGuild.clanXpReferenceLevel,
        clanXpFromBoost: updatedGuild.clanXpFromBoost,
        clanXpPerBoost: updatedGuild.clanXpPerBoost,
        clanAnnouncementChannelId: updatedGuild.clanAnnouncementChannelId,
        clanPointsFeedChannelId: updatedGuild.clanPointsFeedChannelId,
        clanRewardGiveaway: updatedGuild.clanRewardGiveaway,
        clanRewardXpBoost: updatedGuild.clanRewardXpBoost,
        clanRewardXpBoostRate: updatedGuild.clanRewardXpBoostRate,
        clanRewardLeaderRole: updatedGuild.clanRewardLeaderRole,
        clanSeasonStartsAt: updatedGuild.clanSeasonStartsAt,
        clanSeasonEndsAt: updatedGuild.clanSeasonEndsAt,
        ...normalizeClanBetSettings(updatedGuild),
      });
    } catch (err) {
      logger.error('ClansAPI', 'Error updating clan settings:', err);
      return fail(c, err, 'Erreur lors de la mise à jour de la configuration des clans.', 'ClansAPI');
    }
  });

  router.post(`${base}/clans`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    try {
      const body = await readBody<{
        name: string;
        description?: string;
        roleId: string;
        generalChannelId?: string | null;
        leaderRoleId?: string | null;
      }>(c);

      if (!body?.name || !body?.roleId) {
        return send(c, { error: 'Le nom et le rôle du clan sont requis.' }, 400);
      }

      // Vérifier si le rôle existe sur Discord
      const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
      if (!discordGuild) {
        return send(c, { error: 'Serveur introuvable sur Discord.' }, 400);
      }

      const roleExists = discordGuild.roles.cache.has(body.roleId);
      if (!roleExists) {
        return send(c, { error: "Le rôle sélectionné n'existe pas sur ce serveur Discord." }, 400);
      }

      // Vérifier l'unicité du rôle
      const existingRoleClan = await prisma.clan.findUnique({
        where: { roleId: body.roleId },
      });
      if (existingRoleClan) {
        return send(c, { error: 'Ce rôle est déjà assigné à un autre clan.' }, 400);
      }

      // Créer le clan
      const clan = await prisma.clan.create({
        data: {
          guildId,
          name: body.name,
          description: body.description ?? null,
          roleId: body.roleId,
          generalChannelId: body.generalChannelId ?? null,
          leaderRoleId: body.leaderRoleId ?? null,
        },
      });

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Création de clan',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: `Clan "${clan.name}" créé avec le rôle ${clan.roleId}.`,
        channelId: null,
      });

      broadcastDashboardStateChange(guildId, 'clans_updated');

      return send(c, { clan }, 201);
    } catch (err) {
      logger.error('ClansAPI', 'Error creating clan:', err);
      return fail(c, err, 'Erreur lors de la création du clan.', 'ClansAPI');
    }
  });

  router.put(`${base}/clans/:subAction`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    const subAction = c.req.param('subAction');
    if (RESERVED_SUBACTIONS.has(subAction)) return send(c, { error: 'Route introuvable' }, 404);
    try {
      const clanId = subAction;
      const body = await readBody<{
        name: string;
        description?: string;
        roleId: string;
        generalChannelId?: string | null;
        leaderRoleId?: string | null;
      }>(c);

      if (!body?.name || !body?.roleId) {
        return send(c, { error: 'Le nom et le rôle du clan sont requis.' }, 400);
      }

      // Vérifier l'existence du rôle sur Discord
      const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
      if (!discordGuild) {
        return send(c, { error: 'Serveur introuvable sur Discord.' }, 400);
      }
      if (!discordGuild.roles.cache.has(body.roleId)) {
        return send(c, { error: "Le rôle sélectionné n'existe pas sur Discord." }, 400);
      }

      // Vérifier l'unicité du rôle
      const existingRoleClan = await prisma.clan.findFirst({
        where: { roleId: body.roleId, id: { not: clanId } },
      });
      if (existingRoleClan) {
        return send(c, { error: 'Ce rôle est déjà attribué à un autre clan.' }, 400);
      }

      const updatedClan = await prisma.clan.update({
        where: { id: clanId, guildId },
        data: {
          name: body.name,
          description: body.description ?? null,
          roleId: body.roleId,
          generalChannelId: body.generalChannelId ?? null,
          leaderRoleId: body.leaderRoleId ?? null,
        },
      });

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Modification de clan',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: `Clan "${updatedClan.name}" mis à jour. Rôle : ${updatedClan.roleId}.`,
        channelId: null,
      });

      broadcastDashboardStateChange(guildId, 'clans_updated');

      return send(c, { clan: updatedClan });
    } catch (err) {
      logger.error('ClansAPI', 'Error updating clan:', err);
      return fail(c, err, 'Erreur lors de la modification du clan.', 'ClansAPI');
    }
  });

  router.delete(`${base}/clans/:subAction`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    const subAction = c.req.param('subAction');
    if (RESERVED_SUBACTIONS.has(subAction)) return send(c, { error: 'Route introuvable' }, 404);
    try {
      const clanId = subAction;
      if (clanTasks.has(guildId)) return send(c, { error: busyTaskError(guildId).message }, 409);

      // Une mise garde le clan du parieur : sans lui, gain et remboursement se perdent.
      const openBet = await prisma.clanBetParticipant.findFirst({
        where: { clanId, status: { not: 'DECLINED' }, bet: { guildId, status: { in: ['PENDING', 'LOCKED', 'ACTIVE'] } } },
        select: { id: true },
      });
      if (openBet) {
        return send(c, { error: 'Ce clan a des paris ouverts : tranchez-les ou annulez-les avant de le supprimer.' }, 409);
      }

      const deletedClan = await prisma.clan.delete({
        where: { id: clanId, guildId },
      });

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Suppression de clan',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: `Clan "${deletedClan.name}" supprimé.`,
        channelId: null,
      });

      broadcastDashboardStateChange(guildId, 'clans_updated');

      return send(c, { success: true });
    } catch (err) {
      logger.error('ClansAPI', 'Error deleting clan:', err);
      return fail(c, err, 'Erreur lors de la suppression du clan.', 'ClansAPI');
    }
  });

  router.post(`${base}/clans/distribute`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    try {
      const message = await runDistribution(guildId, client, auditUser);
      return send(c, { message });
    } catch (err) {
      logger.error('ClansAPI', 'Error launching distribution:', err);
      return send(c, { error: publicErrorMessage(err) }, errorMessage(err).includes('en cours') || errorMessage(err).includes('configurer') ? 400 : 500);
    }
  });

  router.post(`${base}/clans/clear`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    try {
      const message = await runClear(guildId, client, auditUser);
      return send(c, { message });
    } catch (err) {
      logger.error('ClansAPI', 'Error launching clear:', err);
      return send(c, { error: publicErrorMessage(err) }, errorMessage(err).includes('en cours') || errorMessage(err).includes('Aucun clan') ? 400 : 500);
    }
  });

  // POST /api/dashboard/guilds/:guildId/clans/rebalance
  //
  // L'aperçu ne touche à rien ; l'application reçoit la liste relue dans l'aperçu et
  // revérifie chaque transfert avant de le faire.
  router.on('POST', [`${base}/clans/rebalance`, `${base}/clans/rebalance/preview`], ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    const isPreview = c.req.path.endsWith('/preview');
    try {
      const body = await readBody<{
        targetClanIds?: unknown;
        targetSize?: unknown;
        protectAbove?: unknown;
        excludedKeys?: unknown;
        mode?: unknown;
        seed?: unknown;
        moves?: unknown;
      }>(c);

      const stringList = (value: unknown) => Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : [];
      const optionalInt = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0
        ? value
        : null;

      const request = {
        targetClanIds: stringList(body?.targetClanIds),
        targetSize: optionalInt(body?.targetSize),
        protectAbove: optionalInt(body?.protectAbove),
        excludedKeys: stringList(body?.excludedKeys),
        mode: REBALANCE_MODES.find((mode) => mode === body?.mode) ?? 'least_active',
        seed: optionalInt(body?.seed) ?? 0,
      };

      if (isPreview) {
        return send(c, await previewRebalance(guildId, client, request));
      }

      const rawMoves: unknown = body?.moves;
      const moves = Array.isArray(rawMoves)
        ? rawMoves.filter((move): move is { key: string; fromClanId: string; toClanId: string } =>
          !!move && typeof move === 'object'
          && typeof move.key === 'string'
          && typeof move.fromClanId === 'string'
          && typeof move.toClanId === 'string')
        : [];

      const message = await runRebalance(guildId, client, auditUser, { ...request, moves });
      return send(c, { message });
    } catch (err) {
      logger.error('ClansAPI', `Error during rebalance${isPreview ? ' preview' : ''}:`, err);
      const isInputError = err instanceof RebalanceInputError || errorMessage(err).includes('en cours');
      return send(c, { error: publicErrorMessage(err, 'Erreur lors du rééquilibrage.') }, isInputError ? 400 : 500);
    }
  });

  router.post(`${base}/clans/reset-season`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    try {
      const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { currentClanSeason: true, clanSeasonStartsAt: true, clanSeasonEndsAt: true },
      });

      if (!guild) {
        return send(c, { error: 'Serveur introuvable.' }, 404);
      }

      const nextSeason = guild.currentClanSeason + 1;

      let nextStartsAt: Date | null = null;
      let nextEndsAt: Date | null = null;

      // Cf. checkAndProgressClanSeasons : une durée nulle ou négative produirait
      // une saison immédiatement expirée, reclôturée par le cron toutes les 15 min.
      if (guild.clanSeasonStartsAt && guild.clanSeasonEndsAt) {
        const durationMs = guild.clanSeasonEndsAt.getTime() - guild.clanSeasonStartsAt.getTime();
        if (durationMs > 0) {
          nextStartsAt = new Date();
          nextEndsAt = new Date(nextStartsAt.getTime() + durationMs);
        }
      }

      // Le raid en cours est soldé avant que le compteur ne change : ses points sont
      // crédités dans la saison lue en base au moment du versement, et la fin de saison
      // part en arrière-plan juste après. Solder plus tard créditerait la saison suivante.
      await settleRaidBeforeSeasonEnd(guildId, client, guild.currentClanSeason);

      // 1. Mettre à jour la saison en base de données immédiatement
      await prisma.guild.update({
        where: { id: guildId },
        data: { 
          currentClanSeason: nextSeason,
          clanSeasonStartsAt: nextStartsAt,
          clanSeasonEndsAt: nextEndsAt,
        },
      });

      // 2. Décerner les bonus, renommer les QG et publier les annonces de fin de saison en arrière-plan
      void handleEndSeason(guildId, client, auditUser, guild.currentClanSeason, nextSeason).catch((err) => {
        logger.error('ClansAPI', 'Error handling end season in background:', err);
      });

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Reset Saison de Clans',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: `Saison de clan réinitialisée. Nouvelle saison active: ${nextSeason}`,
        channelId: null,
      });

      broadcastDashboardStateChange(guildId, 'clans_updated');

      return send(c, { currentClanSeason: nextSeason });
    } catch (err) {
      logger.error('ClansAPI', 'Error resetting clan season:', err);
      return fail(c, err, 'Erreur lors de la réinitialisation de la saison.', 'ClansAPI');
    }
  });

  router.post(`${base}/clans/reset-all`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    try {
      // Une distribution ou un rééquilibrage continuerait à donner les rôles de clans
      // que cette route vient de supprimer.
      if (clanTasks.has(guildId)) return send(c, { error: busyTaskError(guildId).message }, 409);

      // 0. Le nettoyage des QG a besoin des clans avant que la base ne soit
      // vidée. Les rôles des membres ne sont pas touchés : un reset des données
      // ne défait pas l'appartenance des gens à leur clan.
      const clansToClean = await prisma.clan.findMany({
        where: { guildId },
        select: { generalChannelId: true },
      });
      void runClanArtifactCleanup(guildId, client, clansToClean, auditUser).catch((err) => {
        logger.error('ClansAPI', 'Error cleaning up clan artifacts:', err);
      });

      // 1. Supprimer toutes les contributions
      await prisma.clanMemberContribution.deleteMany({
        where: { guildId }
      });

      // 2. Supprimer tous les clans du serveur
      await prisma.clan.deleteMany({
        where: { guildId }
      });

      // 2 bis. Paris et dettes suivent les contributions : sans ce nettoyage, un
      // pari en cours désignerait des clans supprimés, et une dette resterait à
      // rembourser sur des points qui n'existent plus.
      await prisma.clanBet.deleteMany({ where: { guildId } });
      await prisma.clanPointDebt.deleteMany({ where: { guildId } });
      // Les instantanés partent aussi : conservés, ils rétabliraient au premier
      // retour arrière des dettes rattachées à des clans qui n'existent plus.
      await prisma.clanDebtSnapshot.deleteMany({ where: { guildId } });
      // La saison repart à 1 : garder les marques de primes versées priverait
      // les prochaines saisons de leur podium.
      await prisma.clanBetSeasonAward.deleteMany({ where: { guildId } });

      // 3. Réinitialiser la guilde
      await prisma.guild.update({
        where: { id: guildId },
        data: {
          currentClanSeason: 1,
          lastWinningClanId: null,
          clanSeasonStartsAt: null,
          clanSeasonEndsAt: null,
          clansEnabled: false,
        }
      });

      // 4. Audit
      await pushAudit(guildId, {
        user: auditUser,
        action: 'Réinitialisation Totale des Clans',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: 'Réinitialisation totale des clans, contributions et retour à la saison 1. Balises de champion retirées des QG.',
        channelId: null,
      });

      broadcastDashboardStateChange(guildId, 'clans_updated');

      return send(c, { success: true });
    } catch (err) {
      logger.error('ClansAPI', 'Error resetting all clan data:', err);
      return send(c, { error: 'Erreur lors de la réinitialisation des données de clans.' }, 500);
    }
  });

  router.post(`${base}/clans/rollback-season`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    try {
      const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { currentClanSeason: true, clanRewardLeaderRole: true }
      });

      if (!guild) {
        return send(c, { error: 'Serveur introuvable.' }, 404);
      }

      const currentSeason = guild.currentClanSeason;
      if (currentSeason <= 1) {
        return send(c, { error: 'Impossible de retourner en arrière de la saison 1.' }, 400);
      }

      const targetSeason = currentSeason - 1;
      const restoredSeason = targetSeason - 1; // La saison qui a déterminé le vainqueur de targetSeason

      // Un retour arrière rétablit l'état de fin de la saison visée, pas seulement
      // le numéro de saison : les paris joués depuis n'ont plus eu lieu, et les
      // dettes reviennent à ce qu'elles valaient à cette clôture.
      try {
        const { settleOpenBetsForSeason } = await import('../../../services/community/clanBetService.js');
        const { restoreClanDebts, dropClanDebtSnapshotsAfter } = await import('../../../services/community/clanDebtService.js');

        // Les paris encore ouverts sont soldés d'abord, pendant que les lignes de
        // contribution qui portent leurs mises existent encore : sans ça, un pari
        // survivrait à la saison et verserait plus tard un pot que plus personne
        // n'a payé.
        await settleOpenBetsForSeason(client, guildId, currentSeason);

        // Puis les paris de la saison abandonnée disparaissent avec elle, comme
        // ses contributions et ses événements. Les garder les rattacherait à une
        // saison qui n'existe plus, et la prochaine à porter ce numéro les
        // compterait dans son palmarès.
        const droppedBets = await prisma.clanBet.deleteMany({ where: { guildId, season: currentSeason } });

        // Les dettes reviennent ensuite à leur montant de fin de saison visée.
        // Après la suppression des paris : leur remboursement a pu en effacer une
        // partie, et l'instantané fait foi.
        const restored = await restoreClanDebts(guildId, targetSeason);
        await dropClanDebtSnapshotsAfter(guildId, targetSeason);

        // La clôture de la saison visée n'a plus eu lieu : sa marque de primes
        // versées s'en va avec elle, sinon la reclore laisserait son podium
        // sans récompense.
        await prisma.clanBetSeasonAward.deleteMany({ where: { guildId, season: { gte: targetSeason } } });

        logger.info(
          'ClansAPI',
          `Retour arrière ${currentSeason} vers ${targetSeason} sur ${guildId} : ${droppedBets.count} pari(s) supprimé(s), `
          + (restored === null ? 'dettes conservées faute d\'instantané.' : `${restored} dette(s) rétablie(s).`),
        );
      } catch (betErr) {
        logger.error('ClansAPI', `Retour arrière des paris et dettes de ${guildId} impossible :`, betErr);
      }

      // 1. Rétablir les résultats de la saison précédente, selon la règle de la clôture.
      // Avant la saison 1, il n'y a ni ligne à lire ni vainqueur.
      const clans = await prisma.clan.findMany({ where: { guildId } });
      const contributions = await readSeasonContributions(guildId, restoredSeason);
      const restored = clanSeasonResults(clans, contributions);

      // 2. Mettre à jour la guilde et supprimer les contributions de la saison annulée en BDD
      await prisma.guild.update({
        where: { id: guildId },
        data: {
          currentClanSeason: targetSeason,
          lastWinningClanId: restored.winners.map((clan) => clan.id).join(',') || null,
          clanSeasonStartsAt: null,
          clanSeasonEndsAt: null,
        }
      });

      await prisma.clanMemberContribution.deleteMany({
        where: { guildId, season: currentSeason }
      });
      await prisma.clanContributionEvent.deleteMany({
        where: { guildId, season: currentSeason }
      });

      // 3. Rétablir les rôles de chefs en arrière-plan. Récompense éteinte, la clôture n'y a
      // pas touché : son annulation n'a rien à défaire.
      if (guild.clanRewardLeaderRole) {
        void (async () => {
          const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
          if (!discordGuild) return;
          await replaceLeaderRoles({
            guild: discordGuild,
            clans,
            leaders: (await presentSeasonResults({ guild: discordGuild, clans, contributions })).leaders,
            removeReason: 'Annulation clôture saison',
            addReason: () => `Rétablissement chef saison ${restoredSeason}`,
          });
        })().catch((err) => {
          logger.error('ClansAPI', 'Error updating Discord elements during rollback:', err);
        });
      }

      // 4. Audit
      await pushAudit(guildId, {
        user: auditUser,
        action: 'Annulation Clôture de Saison',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: `Retour à la saison ${targetSeason} depuis la saison ${currentSeason}. Données de la saison ${currentSeason} supprimées.`,
        channelId: null,
      });

      broadcastDashboardStateChange(guildId, 'clans_updated');

      return send(c, { currentClanSeason: targetSeason });
    } catch (err) {
      logger.error('ClansAPI', 'Error rolling back clan season:', err);
      return send(c, { error: 'Erreur lors de l\'annulation de la saison.' }, 500);
    }
  });

  //
  // Ce que donnerait la clôture à cet instant, montré avant de la confirmer.
  router.get(`${base}/clans/season-preview`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const settings = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { currentClanSeason: true, clanRewardGiveaway: true, clanRewardXpBoost: true, clanRewardXpBoostRate: true, clanRewardLeaderRole: true },
      });
      const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
      if (!settings || !discordGuild) return send(c, { error: 'Serveur introuvable.' }, 404);

      const season = settings.currentClanSeason;
      const [{ previewSeasonRefunds }, { hasOpenClanRaid }] = await Promise.all([
        import('../../../services/community/clanBetService.js'),
        import('../../../services/features/rpg/rpgRaidService.js'),
      ]);
      const [clans, contributions, { openBets, refunds }, raidOpen] = await Promise.all([
        prisma.clan.findMany({ where: { guildId } }),
        readSeasonContributions(guildId, season),
        previewSeasonRefunds(guildId, season),
        hasOpenClanRaid(guildId),
      ]);
      const { ranking, winners, bestTotal, leaders } = await presentSeasonResults({
        guild: discordGuild, clans, contributions: withRefunds(contributions, refunds),
      });

      return send(c, {
        season,
        winners: winners.map((clan) => clan.name),
        bestTotal,
        leaders: await Promise.all(ranking.flatMap(({ clan }) => {
          const best = leaders.get(clan.id);
          return best ? [Promise.all(best.userIds.map((id) => contributorName(discordGuild, id)))
            .then((names) => ({ clan: clan.name, members: names.map((name, i) => name ?? best.userIds[i]) }))] : [];
        })),
        openBets,
        raidOpen,
        rewards: {
          giveaway: settings.clanRewardGiveaway,
          xpBoostPercent: settings.clanRewardXpBoost ? Math.round((settings.clanRewardXpBoostRate - 1) * 100) : null,
          leaderRole: settings.clanRewardLeaderRole,
        },
      });
    } catch (err) {
      logger.error('ClansAPI', 'Error previewing clan season end:', err);
      return fail(c, err, 'Erreur lors de l\'aperçu de la clôture.', 'ClansAPI');
    }
  });

  // Une saison terminée, avec les résultats que donne aussi `/clan historique` : le meilleur
  // contributeur y reste nommé même parti, pour que le passé ne change pas.
  router.get(`${base}/clans/seasons/:season`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const season = Number(c.req.param('season'));
    try {
      const settings = await prisma.guild.findUnique({ where: { id: guildId }, select: { currentClanSeason: true } });
      if (!Number.isInteger(season) || season < 1 || season >= (settings?.currentClanSeason ?? 1)) {
        return send(c, { error: 'Cette saison n\'est pas terminée ou n\'existe pas.' }, 404);
      }
      const clans = await prisma.clan.findMany({ where: { guildId }, select: { id: true, name: true } });
      const { ranking, winners, leaders } = clanSeasonResults(clans, await readSeasonContributions(guildId, season));

      const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
      const nameOf = async (userId: string) => ({ userId, displayName: discordGuild ? await contributorName(discordGuild, userId) : null });
      return send(c, {
        season,
        ranking: await Promise.all(ranking.map(async ({ clan, total }) => {
          const best = leaders.get(clan.id);
          return {
            id: clan.id,
            name: clan.name,
            total,
            won: winners.includes(clan),
            best: best ? { xp: best.xp, members: await Promise.all(best.userIds.map(nameOf)) } : null,
          };
        })),
      });
    } catch (err) {
      logger.error('ClansAPI', 'Error fetching clan season:', err);
      return fail(c, err, 'Erreur lors de la lecture de la saison.', 'ClansAPI');
    }
  });

  // Alimente l'onglet Paris : les paris ouverts, les derniers paris terminés et les dettes. Les
  // dettes vivent hors saison, elles sont donc listées telles quelles et pas
  // filtrées sur la saison en cours.
  router.get(`${base}/clans/bets`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const { getEngagedBetCredit, OPEN_STATUSES } = await import('../../../services/community/clanBetService.js');
      const include = { sides: { orderBy: { position: 'asc' }, include: { participants: { orderBy: { joinedAt: 'asc' } } } } } as const;

      // Les totaux sont comptés par la base, pas déduits des lignes lues : celles-ci
      // s'arrêtent à 50, et l'onglet afficherait un historique tronqué sans que rien
      // ne le signale.
      const [openBets, pastBets, debts, betCount, debtCount] = await Promise.all([
        // Sans limite : un pari ouvert hors de la liste ne pourrait plus être tranché ici.
        prisma.clanBet.findMany({
          where: { guildId, status: { in: OPEN_STATUSES } },
          orderBy: { createdAt: 'desc' },
          include,
        }),
        prisma.clanBet.findMany({
          where: { guildId, status: { notIn: OPEN_STATUSES } },
          orderBy: { createdAt: 'desc' },
          take: 50,
          include,
        }),
        // Plus large que les 50 lignes affichées : le classement se fait sur la
        // dette ferme, qui ne suit pas l'ordre des montants bruts.
        prisma.clanPointDebt.findMany({
          where: { guildId, amount: { gt: 0 } },
          orderBy: { amount: 'desc' },
          take: 200,
        }),
        prisma.clanBet.count({ where: { guildId } }),
        prisma.clanPointDebt.count({ where: { guildId, amount: { gt: 0 } } }),
      ]);

      const bets = [...openBets, ...pastBets];

      const joinedOf = (bet: (typeof bets)[number]) =>
        bet.sides.flatMap((side) => side.participants.filter((entry) => entry.status === 'JOINED'));

      const clanIds = [...new Set(
        bets.flatMap((bet) => joinedOf(bet).map((entry) => entry.clanId))
          .filter((id): id is string => Boolean(id)),
      )];
      const clans = clanIds.length > 0
        ? await prisma.clan.findMany({ where: { id: { in: clanIds } }, select: { id: true, name: true } })
        : [];
      const clanNames = new Map(clans.map((clan) => [clan.id, clan.name]));

      const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
      const nameFor = (userId: string) =>
        discordGuild?.members.cache.get(userId)?.displayName ?? null;

      // Une dette se lit en deux morceaux : ce qui est ferme, et ce qui n'est
      // encore qu'engagé dans des paris non tranchés. Le tri porte sur le
      // ferme, seul montant qui ne peut plus disparaître tout seul.
      const engagedByUser = await getEngagedBetCredit(guildId, debts.map((debt) => debt.userId));
      const debtRows = debts
        .map((debt) => {
          const engaged = Math.min(debt.amount, engagedByUser.get(debt.userId) ?? 0);
          return {
            userId: debt.userId,
            displayName: nameFor(debt.userId),
            amount: debt.amount,
            engaged,
            firm: firmDebtOf(debt.amount, engaged),
            source: debt.source,
            createdAt: debt.createdAt,
          };
        })
        .sort((a, b) => b.firm - a.firm || b.amount - a.amount)
        .slice(0, 50);

      return send(c, {
        betCount,
        debtCount,
        bets: bets.map((bet) => {
          const joined = joinedOf(bet);
          return {
            id: bet.id,
            subject: bet.subject,
            stake: bet.stake,
            stakeMode: bet.stakeMode,
            shape: bet.shape,
            access: bet.access,
            season: bet.season,
            status: bet.status,
            sides: bet.sides.map((side) => ({
              id: side.id,
              position: side.position,
              label: side.label,
              capacity: side.capacity,
              won: side.id === bet.winningSideId,
              members: side.participants
                .filter((entry) => entry.status !== 'DECLINED')
                .map((entry) => ({
                  userId: entry.userId,
                  displayName: nameFor(entry.userId),
                  clanName: entry.clanId ? clanNames.get(entry.clanId) ?? null : null,
                  status: entry.status,
                  engaged: entry.escrow + entry.debt,
                  debt: entry.debt,
                  payout: entry.payout,
                })),
            })),
            pot: joined.reduce((sum, entry) => sum + entry.escrow + entry.debt, 0),
            creditUsed: joined.reduce((sum, entry) => sum + entry.debt, 0),
            winningSideId: bet.winningSideId,
            resolvedById: bet.resolvedById,
            resolvedAt: bet.resolvedAt,
            createdAt: bet.createdAt,
          };
        }),
        debts: debtRows,
      });
    } catch (err) {
      logger.error('ClansAPI', 'Error fetching bets:', err);
      return fail(c, err, 'Erreur lors de la récupération des paris.', 'ClansAPI');
    }
  });

  //
  // Efface une dette à la main. Utile après un incident : sans ce geste, un
  // membre endetté par erreur voit tous ses gains partir en remboursement.
  //
  // Seule la part ferme part par défaut : le crédit encore engagé dans des
  // paris non tranchés a été misé en connaissance de cause, et l'effacer
  // rendrait gratuits des paris toujours en jeu. `engaged=1` l'emporte quand
  // même, pour les incidents où le pari lui-même est en cause.
  router.delete(`${base}/clans/bets/debts/:userId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    const userId = c.req.param('userId');
    const includeEngaged = c.req.query('engaged') === '1';
    try {
      const existing = await prisma.clanPointDebt.findUnique({
        where: { guildId_userId: { guildId, userId } },
        select: { amount: true },
      });
      if (!existing) {
        return send(c, { success: true, remaining: 0, cleared: 0 });
      }

      let engaged = 0;
      if (!includeEngaged) {
        const { getEngagedBetCredit } = await import('../../../services/community/clanBetService.js');
        engaged = Math.min(existing.amount, (await getEngagedBetCredit(guildId, [userId])).get(userId) ?? 0);
      }

      // Tout est engagé et la case n'a pas été cochée : il n'y a rien à effacer,
      // et une ligne d'audit annonçant zéro point ferait croire à un geste.
      const cleared = existing.amount - engaged;
      if (cleared <= 0) {
        return send(c, { success: true, remaining: engaged, cleared: 0 });
      }

      // Écriture conditionnée au montant lu : un pari qui bouge la dette entre-temps n'est pas écrasé.
      const unchanged = { guildId, userId, amount: existing.amount };
      const { count } = engaged > 0
        ? await prisma.clanPointDebt.updateMany({ where: unchanged, data: { amount: engaged } })
        : await prisma.clanPointDebt.deleteMany({ where: unchanged });
      if (count === 0) {
        return send(c, { error: 'La dette vient de changer, réessayez.' }, 409);
      }

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Effacement d\'une dette de points de clan',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: engaged > 0
          ? `${cleared} point(s) de dette effacé(s) pour ${userId} ; ${engaged} laissé(s) en jeu sur des paris en cours.`
          : `Dette de ${cleared} point(s) effacée pour ${userId}${includeEngaged ? ', crédit des paris en cours compris' : ''}.`,
        channelId: null,
      });
      broadcastDashboardStateChange(guildId, 'clans_updated');
      return send(c, { success: true, remaining: engaged, cleared });
    } catch (err) {
      logger.error('ClansAPI', 'Error clearing clan point debt:', err);
      return fail(c, err, 'Erreur lors de l\'effacement de la dette.', 'ClansAPI');
    }
  });

  // Trancher et annuler empruntent le chemin du bot : verrou, versement, annonce et fil compris.
  router.post(`${base}/clans/bets/:betId/resolve`, ...gate, async (c) => {
    try {
      const side = (await readBody<{ side?: unknown }>(c))?.side;
      if (typeof side !== 'number' || !Number.isInteger(side) || side < 0) {
        return send(c, { error: 'Choisissez le camp gagnant.' }, 400);
      }
      const { settleBetBySide } = await import('../../../services/community/clanBetService.js');
      const settled = await settleBetBySide({ client, guildId: c.req.param('guildId'), betId: c.req.param('betId'), side, resolvedById: c.var.dashboardUser.userId });
      return await answerBetDecision(c, settled, 'Verdict de pari', (bet) =>
        `Pari « ${bet.subject} » tranché en faveur de « ${bet.sides.find((entry) => entry.id === bet.winningSideId)?.label ?? '?'} ».`);
    } catch (err) {
      logger.error('ClansAPI', 'Error resolving clan bet:', err);
      return fail(c, err, 'Erreur lors du verdict du pari.', 'ClansAPI');
    }
  });

  router.post(`${base}/clans/bets/:betId/void`, ...gate, async (c) => {
    try {
      const { voidBetById } = await import('../../../services/community/clanBetService.js');
      const settled = await voidBetById({ client, guildId: c.req.param('guildId'), betId: c.req.param('betId'), resolvedById: c.var.dashboardUser.userId });
      return await answerBetDecision(c, settled, 'Annulation de pari', (bet) => `Pari « ${bet.subject} » annulé, mises rendues.`);
    } catch (err) {
      logger.error('ClansAPI', 'Error voiding clan bet:', err);
      return fail(c, err, 'Erreur lors de l\'annulation du pari.', 'ClansAPI');
    }
  });

  router.post(`${base}/clans/points`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username} (${user.userId})`;
    try {
      const body = await readBody<{
        clanId?: string | null;
        userId?: string | null;
        amount: number;
      }>(c);

      if (typeof body?.amount !== 'number') {
        return send(c, { error: 'Le paramètre amount (nombre) est requis.' }, 400);
      }

      // La base ne stocke pas de décimale, et un montant nul n'ajuste rien.
      // Le signe porte le sens : positif pour un ajout, négatif pour un retrait.
      if (!Number.isInteger(body.amount) || body.amount === 0) {
        return send(c, { error: 'Le montant doit être un nombre entier non nul (pas de décimale).' }, 400);
      }
      if (Math.abs(body.amount) > MAX_MANUAL_POINTS) {
        return send(c, { error: `Le montant ne peut pas dépasser ${MAX_MANUAL_POINTS.toLocaleString('fr-FR')} points.` }, 400);
      }

      // 1. Récupérer la saison en cours
      const guild = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { currentClanSeason: true }
      });
      if (!guild) {
        return send(c, { error: 'Serveur introuvable.' }, 404);
      }
      const season = guild.currentClanSeason;

      let resolvedClanId: string;
      let resolvedClanName: string;
      let targetUserId: string;

      if (body.userId?.trim()) {
        const userId = body.userId.trim();

        // Récupérer le membre Discord et ses rôles
        const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
        if (!discordGuild) {
          return send(c, { error: "Impossible d'accéder au serveur Discord." }, 500);
        }

        const member = discordGuild.members.cache.get(userId) || await discordGuild.members.fetch(userId).catch(() => null);
        if (!member) {
          return send(c, { error: "L'utilisateur est introuvable sur le serveur Discord." }, 404);
        }

        // S'assurer que le profil membre existe en base de données. Le membre
        // Discord est résolu avant, pour ne jamais créer de profil anonyme.
        await upsertRetryingRace(() => prisma.memberProfile.upsert({
          where: { guildId_userId: { guildId, userId } },
          update: {},
          create: { guildId, userId, ...memberProfileIdentity(member) },
        })).catch(() => null);

        const clans = await prisma.clan.findMany({ where: { guildId } });
        const memberClan = clans.find(c => member.roles.cache.has(c.roleId));
        if (!memberClan) {
          return send(c, { error: "Ce membre n'appartient à aucun clan configuré sur Discord." }, 400);
        }

        resolvedClanId = memberClan.id;
        resolvedClanName = memberClan.name;

        // Résoudre l'identifiant Double Compte (DC) canonique
        const { getAllLinkedUserIds } = await import('../../../services/moderation/altAccountService.js');
        const linkedIds = await getAllLinkedUserIds(guildId, userId).catch(() => [userId]);
        targetUserId = linkedIds.sort()[0];
      } else {
        if (!body.clanId) {
          return send(c, { error: 'Le paramètre clanId est requis si aucun utilisateur n\'est spécifié.' }, 400);
        }

        // Vérifier si le clan existe
        const clan = await prisma.clan.findUnique({
          where: { id: body.clanId }
        });
        if (!clan || clan.guildId !== guildId) {
          return send(c, { error: 'Clan introuvable pour ce serveur.' }, 404);
        }

        resolvedClanId = clan.id;
        resolvedClanName = clan.name;
        targetUserId = CLAN_WIDE_USER_ID;
      }

      // 2. Un retrait ne peut pas dépasser ce qui existe. Le solde est lu avant
      // d'écrire : sans ça, un retrait sur un compteur vide renverrait un succès
      // sans rien avoir retiré.
      //
      // Les points donnés au clan entier vivent sur un pseudo-membre, mais le
      // total affiché est la somme de toutes les lignes de la saison : un retrait
      // « global » se mesure donc sur ce total, pas sur la seule cagnotte
      // manuelle, sinon il ne mordrait presque jamais.
      const isClanWide = targetUserId === CLAN_WIDE_USER_ID;
      let effectiveAmount = body.amount;

      if (body.amount < 0) {
        const available = isClanWide
          ? (await prisma.clanMemberContribution.aggregate({
              where: { guildId, clanId: resolvedClanId, season },
              _sum: { xp: true },
            }))._sum.xp ?? 0
          : (await prisma.clanMemberContribution.findUnique({
              where: { guildId_clanId_userId_season: { guildId, clanId: resolvedClanId, userId: targetUserId, season } },
              select: { xp: true },
            }))?.xp ?? 0;

        if (available <= 0) {
          return send(c, {
            error: isClanWide
              ? "Ce clan n'a aucun point à retirer sur la saison en cours."
              : "Ce membre n'a aucun point à retirer sur la saison en cours.",
          }, 400);
        }

        effectiveAmount = Math.max(body.amount, -available);
      }

      // 3. Créditer la contribution, plafond de saison compris
      const { creditClanContribution, logClanContribution } = await import('../../../services/community/clanService.js');
      const { granted, contribution, debtRepaid } = await creditClanContribution({
        guildId,
        clanId: resolvedClanId,
        userId: targetUserId,
        season,
        amount: effectiveAmount,
        allowNegativeBalance: isClanWide,
      });

      let appliedAmount = granted;
      let appliedContribution = contribution;

      // 4. Le disponible a été lu avant l'écriture : deux retraits partis en
      // même temps le lisent tous les deux et se cumulent, ce qui ferait passer
      // le total du clan sous zéro. On relit donc après coup et on rend
      // l'excédent.
      //
      // Chacun ne rend que ce qu'il a lui-même retiré : rendre tout l'excédent
      // ferait rapporter un gain à qui venait de retirer, et l'audit mentirait.
      // Le reste est réparé par les retraits concurrents, qui passent tous ici.
      //
      // Un retrait sur un membre n'a pas besoin de cette correction : son
      // plancher est celui de sa propre ligne, que `creditClanContribution`
      // applique après l'incrément, donc à l'abri de la concurrence.
      if (isClanWide && granted < 0) {
        const total = (await prisma.clanMemberContribution.aggregate({
          where: { guildId, clanId: resolvedClanId, season },
          _sum: { xp: true },
        }))._sum.xp ?? 0;

        const refund = Math.min(-total, -granted);
        if (refund > 0) {
          const corrected = await prisma.clanMemberContribution.update({
            where: { guildId_clanId_userId_season: { guildId, clanId: resolvedClanId, userId: targetUserId, season } },
            data: { xp: { increment: refund } },
          }).catch(() => null);

          if (corrected) {
            appliedAmount = granted + refund;
            appliedContribution = corrected;
            logger.warn(
              'ClansAPI',
              `Retrait concurrent sur le clan ${resolvedClanId} : ${refund} XP rendus pour ne pas passer sous zéro.`,
            );
          }
        }
      }

      // Journaliser le mouvement pour le flux public « derniers scores », après
      // la correction. Le montant est brut : la part éventuellement partie en
      // remboursement d'une dette y est déjà journalisée à part, en négatif, et
      // loguer le net ferait deux lignes qui ne s'additionnent pas au geste de
      // l'administrateur.
      const loggedAmount = appliedAmount + debtRepaid;
      if (loggedAmount !== 0) {
        await logClanContribution(guildId, resolvedClanId, targetUserId, loggedAmount, 'ADMIN', season);
      }

      const isRemoval = body.amount < 0;
      await pushAudit(guildId, {
        user: auditUser,
        action: isRemoval ? 'Retrait de points de clan' : 'Ajout de points de clan',
        context: getGuildName(client, guildId),
        module: 'Clans',
        eventType: 'Manuel',
        details: `${isRemoval ? 'Retrait' : 'Ajout'} manuel de ${Math.abs(loggedAmount)} XP ${isRemoval ? 'sur le' : 'au'} clan "${resolvedClanName}"`
          + (body.userId ? ` pour l'utilisateur ${body.userId}` : ' (global)')
          + (loggedAmount !== body.amount ? ` (${Math.abs(body.amount)} demandés, borné par le total de la saison)` : '')
          + (debtRepaid > 0 ? ` - dont ${debtRepaid} partis en remboursement de dette` : ''),
        channelId: null,
      });

      broadcastDashboardStateChange(guildId, 'clans_updated');

      // `granted` reste le net inscrit au classement ; `debtRepaid` explique
      // l'écart avec le montant demandé, sans quoi la page annoncerait « 30
      // points ajoutés » à qui en a saisi 100.
      return send(c, { success: true, granted: appliedAmount, debtRepaid, contribution: appliedContribution });
    } catch (err) {
      logger.error('ClansAPI', 'Error adjusting manual points:', err);
      return fail(c, err, 'Erreur lors de l\'ajustement manuel de points.', 'ClansAPI');
    }
  });

  return router;
}

