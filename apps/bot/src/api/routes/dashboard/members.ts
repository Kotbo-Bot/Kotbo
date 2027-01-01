import { Hono } from 'hono';
import pLimit from 'p-limit';
import { createMiddleware } from 'hono/factory';
import { DiscordAPIError, PermissionFlagsBits, RESTJSONErrorCodes, type Guild, type GuildMember, Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { notifyMany } from '../../../services/notifications/notifyService.js';
import { logger } from '../../../utils/logger.js';
import { resolveViewTimezone } from '../../../utils/timezone.js';
import * as altAccountService from '../../../services/moderation/altAccountService.js';
import { invalidateLinkedCaches, onAccountsLinked, setPrimaryAccount } from '../../../services/moderation/linkedSanctionService.js';
import { pickPrimary } from '../../../services/moderation/linkedSanctionSettings.js';
import { scanGuildMembersForYoungAccounts, getDetectionEvidence, loadRecentUsernames, type DetectionEvidence } from '../../../services/moderation/dcDetectionService.js';
import { recordDecision, undoFalsePositive } from '../../../services/moderation/dc/learning.js';
import { getMemberIdentities, memberProfileIdentity, resolveMemberAvatarUrl, resolveMissingMemberIdentities } from '../../../services/moderation/memberIdentityService.js';

/** Assez pour une page de liste ; au-delà le dashboard découpe ses demandes. */
const MAX_IDENTITY_LOOKUP = 100;
const DETECTION_EVIDENCE_CONCURRENCY = 8;
const DETECTION_PAGE_SIZE = 50;
import { findPresenceOptOuts } from '../../../services/core/presencePrivacyService.js';
import { LinkedAccountType, LinkedAccountStatus } from '@prisma/client';
import { withInviterAvatars } from '../../../services/analytics/inviterAvatars.js';
import { getGuildName, buildMemberCaseData, pushAudit, safePushAudit, broadcastDashboardStateChange, formatDurationFr, getDashboardUrl, type MemberCaseQuickAction, type FeatureAccessMap } from '../../shared.js';
import {
  recordAppliedSanction,
  registerBanSanction,
  registerKickSanction,
  registerTimeoutSanction,
  registerWarnSanction,
  runGuildBan,
} from '../../../services/moderation/sanctionService.js';
import { sendBanAppealNotificationDM } from '../../../services/moderation/banAppealService.js';

import { auditUserOf, fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';
import { getCachedFeatureAccess } from './featureGate.js';
import { hasMemberSearchFilters, parseMemberSearchFilters } from '../../../services/core/memberSearchFilters.js';
import { BULK_ROLE_ERRORS, bulkRoleRefusal, parseBulkRoleRequest, runBulkRole } from '../../../services/core/bulkMemberRoles.js';
import { roleGrantsAdministrator } from '../../../services/moderation/adminLockService.js';
import { cellRoleIds } from '../../../services/staff/wellbeingRoles.js';
import { loadModerationMarkers } from '../../../services/moderation/memberSummaryService.js';
import type { ModerationMarkers } from '../../../services/moderation/memberModerationMarkers.js';
declare module 'hono' {
  interface ContextVariableMap {
    memberFeatureAccess: FeatureAccessMap;
  }
}

export function createMembersRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId';
  /**
   * Carte des droits par section. Calculée sur l'accès réel et non élevé :
   * elle est mise en cache pour toutes les fonctionnalités (voir guildGate).
   */
  const loadFeatureAccess = createMiddleware(async (c, next) => {
    c.set('memberFeatureAccess', await getCachedFeatureAccess(client, c.req.param('guildId')!, c.var.access, c.var.dashboardUser.userId));
    await next();
  });
  const gate = [...guildRoute(client), loadFeatureAccess] as const;

  // 1. Comptes liés : réservé au staff.
  const staffOnly = createMiddleware(async (c, next) => {
    const level = c.var.effectiveAccess.level;
    if (level !== 'admin' && level !== 'moderator') return send(c, { error: 'Accès refusé' }, 403);
    await next();
  });
  const staffGate = [...gate, staffOnly] as const;

  // 4. Invitations : lecture avec la section Membres, écriture avec la modération.
  const invitationsAccess = createMiddleware(async (c, next) => {
    const access = c.var.effectiveAccess;
    const featureAccess = c.var.memberFeatureAccess;
    if (c.req.method === 'GET') {
      if (!access.canManageSettings && !featureAccess?.members?.canView) return send(c, { error: 'Accès refusé' }, 403);
    } else {
      const canModerate = access.canModerateContent || access.canManageSettings || featureAccess?.members?.canModerate;
      if (!canModerate) return send(c, { error: 'Action non autorisée. Modération requise.' }, 403);
    }
    await next();
  });
  const invitationsGate = [...gate, invitationsAccess] as const;



  router.get(`${base}/linked-accounts`, ...staffGate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const page = Number(c.req.query('page') ?? '1') || 1;
      const limit = Math.min(Number(c.req.query('limit') ?? '50') || 50, 200);
      const skip = (page - 1) * limit;

      const [linkedAccounts, total] = await Promise.all([
        prisma.linkedAccount.findMany({
          where: { guildId },
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.linkedAccount.count({ where: { guildId } }),
      ]);

      // Batch-fetch all member profiles in 1 query instead of 2*N
      const userIds = [...new Set(linkedAccounts.flatMap(a => [a.user1Id, a.user2Id]))];
      const profiles = userIds.length > 0
        ? await prisma.memberProfile.findMany({
            where: { guildId, userId: { in: userIds } },
            select: { userId: true, username: true, avatarUrl: true },
          })
        : [];
      const profileMap = new Map(profiles.map(p => [p.userId, p]));

      const enriched = linkedAccounts.map((acc) => {
        const p1 = profileMap.get(acc.user1Id);
        const p2 = profileMap.get(acc.user2Id);
        return {
          ...acc,
          user1: p1 ? { tag: p1.username, avatar: p1.avatarUrl } : { tag: acc.user1Id, avatar: null },
          user2: p2 ? { tag: p2.username, avatar: p2.avatarUrl } : { tag: acc.user2Id, avatar: null },
        };
      });

      return send(c, { data: enriched, total, page, limit });
    } catch (err) {
      logger.error('LinkedAccountsAPI', 'Error fetching linked accounts:', err);
      return fail(c, err, 'Erreur lors de la récupération des comptes liés', 'LinkedAccountsAPI');
    }
  });

  router.patch(`${base}/linked-accounts/:id`, ...staffGate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = auditUserOf(c);
    try {
      const id = c.req.param('id');
      const body = await readBody<{ status: 'VALIDATED' | 'REJECTED' }>(c);
      
      if (!body?.status) {
        return send(c, { error: 'Statut requis' }, 400);
      }
      if (body.status !== 'VALIDATED' && body.status !== 'REJECTED') {
        return send(c, { error: 'Statut invalide' }, 400);
      }

      // Filtré par serveur : le lien d'un autre serveur se validait ou se supprimait sinon.
      const link = await prisma.linkedAccount.findFirst({
        where: { id, guildId }
      });

      if (!link) {
        return send(c, { error: 'Lien introuvable' }, 404);
      }

      const updatedLink = await prisma.linkedAccount.update({
        where: { id },
        data: { status: body.status }
      });
      // Liaison validée : sanctions en cours et réglage « un seul compte » s'appliquent au groupe.
      if (body.status === 'VALIDATED') await onAccountsLinked(client, guildId, [link.user1Id, link.user2Id]).catch(() => null);
      else await invalidateLinkedCaches(guildId);

      await pushAudit(guildId, {
        channelId: null,
        user: auditUser,
        action: body.status === 'VALIDATED' ? 'Validation Compte Lié' : 'Rejet Compte Lié',
        context: `Comptes: ${link.user1Id} et ${link.user2Id}`,
        module: 'Membres',
        eventType: 'Settings',
        details: `Statut: ${body.status} | Compte 1: ${link.user1Id} | Compte 2: ${link.user2Id}`,
      });

      if (body.status === 'VALIDATED') {
        const discordGuild = client.guilds.cache.get(guildId);
        await notifyMany([link.user1Id, link.user2Id], {
          guildId,
          kind: 'security.alt_linked',
          title: 'Comptes liés officiellement',
          message: `Vos comptes **<@${link.user1Id}>** et **<@${link.user2Id}>** ont été reliés sur **${discordGuild?.name || 'le serveur'}**.`,
          severity: 'SUCCESS',
          actorId: user.userId,
        });
      }

      return send(c, updatedLink);
    } catch (err) {
      logger.error('LinkedAccountsAPI', 'Error updating linked account:', err);
      return fail(c, err, 'Erreur lors de la mise à jour du compte lié', 'LinkedAccountsAPI');
    }
  });

  router.delete(`${base}/linked-accounts/:id`, ...staffGate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = auditUserOf(c);
    try {
      const id = c.req.param('id');
      // Filtré par serveur : le lien d'un autre serveur se validait ou se supprimait sinon.
      const link = await prisma.linkedAccount.findFirst({
        where: { id, guildId }
      });

      if (!link) {
        return send(c, { error: 'Lien introuvable' }, 404);
      }

      await prisma.linkedAccount.delete({
        where: { id }
      });
      await invalidateLinkedCaches(guildId);

      await pushAudit(guildId, {
        channelId: null,
        user: auditUser,
        action: 'Suppression Compte Lié',
        context: `Comptes: ${link.user1Id} et ${link.user2Id}`,
        module: 'Membres',
        eventType: 'Settings',
        details: `Compte 1: ${link.user1Id} | Compte 2: ${link.user2Id}`,
      });

      const discordGuild = client.guilds.cache.get(guildId);
      await notifyMany([link.user1Id, link.user2Id], {
        guildId,
        kind: 'security.alt_unlinked',
        title: 'Comptes déliés',
        message: `Vos comptes **<@${link.user1Id}>** et **<@${link.user2Id}>** ont été séparés sur **${discordGuild?.name || 'le serveur'}**.`,
        severity: 'WARNING',
        actorId: user.userId,
      });

      return send(c, { success: true });
    } catch (err) {
      logger.error('LinkedAccountsAPI', 'Error deleting linked account:', err);
      return fail(c, err, 'Erreur lors de la suppression du compte lié', 'LinkedAccountsAPI');
    }
  });

  // Groupes de comptes liés (liaisons validées) et choix du compte principal.
  router.get(`${base}/linked-groups`, ...staffGate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const links = await prisma.linkedAccount.findMany({
        where: { guildId, status: 'VALIDATED' },
        select: { user1Id: true, user2Id: true },
        take: 5000,
      });
      const parent = new Map<string, string>();
      const find = (x: string): string => {
        let root = parent.get(x) ?? x;
        while ((parent.get(root) ?? root) !== root) root = parent.get(root)!;
        parent.set(x, root);
        return root;
      };
      for (const l of links) parent.set(find(l.user1Id), find(l.user2Id));
      const members = new Map<string, string[]>();
      for (const id of new Set(links.flatMap((l) => [l.user1Id, l.user2Id]))) {
        const root = find(id);
        members.set(root, [...(members.get(root) ?? []), id]);
      }
      const allIds = [...members.values()].flat();
      const [chosen, profiles] = await Promise.all([
        prisma.linkedAccountPrimary.findMany({ where: { guildId, userId: { in: allIds } }, select: { userId: true } }),
        prisma.memberProfile.findMany({ where: { guildId, userId: { in: allIds } }, select: { userId: true, username: true, avatarUrl: true } }),
      ]);
      const profileMap = new Map(profiles.map((p) => [p.userId, p]));
      const chosenIds = chosen.map((p) => p.userId);
      const groups = [...members.values()].map((ids) => {
        const primaryId = pickPrimary(ids, chosenIds);
        return {
          primaryId,
          accounts: ids.map((id) => ({ userId: id, username: profileMap.get(id)?.username ?? null, avatarUrl: profileMap.get(id)?.avatarUrl ?? null })),
        };
      });
      return send(c, { groups });
    } catch (err) {
      logger.error('LinkedAccountsAPI', 'Error fetching linked groups:', err);
      return fail(c, err, 'Erreur lors de la récupération des groupes de comptes liés', 'LinkedAccountsAPI');
    }
  });

  router.put(`${base}/linked-groups/primary`, ...staffGate, async (c) => {
    const guildId = c.req.param('guildId');
    const auditUser = auditUserOf(c);
    try {
      const body = await readBody<{ userId?: string }>(c);
      const userId = typeof body?.userId === 'string' && /^\d{15,25}$/.test(body.userId) ? body.userId : null;
      if (!userId) return send(c, { error: 'Compte requis' }, 400);
      const done = await setPrimaryAccount(guildId, userId, c.var.dashboardUser.userId);
      if (!done) return send(c, { error: 'Ce compte n\'a aucun compte lié.' }, 404);
      await onAccountsLinked(client, guildId, [userId]);
      await pushAudit(guildId, {
        channelId: null,
        user: auditUser,
        action: 'Compte principal',
        context: `Compte: ${userId}`,
        module: 'Membres',
        eventType: 'Settings',
        details: `Compte principal du groupe : ${userId}`,
      });
      return send(c, { ok: true });
    } catch (err) {
      logger.error('LinkedAccountsAPI', 'Error setting primary account:', err);
      return fail(c, err, 'Erreur lors du choix du compte principal', 'LinkedAccountsAPI');
    }
  });

  router.get(`${base}/detections`, ...gate, async (c) => {
    const featureAccess = c.var.memberFeatureAccess;
    const guildId = c.req.param('guildId');
    const access = c.var.effectiveAccess;
    try {
      if (!access.canManageSettings && !featureAccess.double_accounts?.canView) {
        return send(c, { error: "Accès refusé. Le module Détections n'est pas accessible." }, 403);
      }

      const suspiciousMembersRaw = await prisma.memberProfile.findMany({
        where: { guildId, isSuspectedDC: true },
        orderBy: [{ lastSeenAt: 'desc' }, { guildJoinedAt: 'desc' }],
        take: 200,
        select: {
          userId: true, username: true, displayName: true, userTag: true,
          avatarUrl: true, isBot: true, accountCreatedAt: true, guildJoinedAt: true,
          guildLeftAt: true, lastSeenAt: true, messageCount: true, isSuspectedDC: true,
        },
      });

      // Garde-fou : évite les userId en double (ex. lignes member_profiles dupliquées en base)
      // qui feraient planter le keyed #each côté dashboard (each_key_duplicate).
      const seenUserIds = new Set<string>();
      const allSuspects = suspiciousMembersRaw.filter((member) => {
        if (seenUserIds.has(member.userId)) return false;
        seenUserIds.add(member.userId);
        return true;
      });

      // La page s'affiche par lots : le premier appel rend les premiers suspects et la
      // liste des suivants, redemandés par `?ids=`. Par identifiant et non par décalage,
      // pour qu'un suspect écarté entre deux lots n'en fasse pas sauter un autre.
      const ids = c.req.query('ids');
      const wanted = ids ? new Set(ids.split(',')) : null;
      const suspiciousMembers = wanted
        ? allSuspects.filter((member) => wanted.has(member.userId))
        : allSuspects.slice(0, DETECTION_PAGE_SIZE);
      const pendingIds = wanted ? [] : allSuspects.slice(DETECTION_PAGE_SIZE).map((member) => member.userId);

      // Seuls les suspects sont demandés à Discord : charger tout le serveur prenait
      // des dizaines de secondes sur les gros serveurs.
      const discordGuild = client.guilds.cache.get(guildId);
      const discordMembers = new Map<string, GuildMember>();
      if (discordGuild) {
        for (const { userId } of suspiciousMembers) {
          const member = discordGuild.members.cache.get(userId);
          if (member) discordMembers.set(userId, member);
        }
        const missing = suspiciousMembers.map((member) => member.userId).filter((id) => !discordMembers.has(id));
        if (missing.length > 0) {
          const found = await discordGuild.members.fetch({ user: missing, time: 5_000 }).catch(() => null);
          for (const member of found?.values() ?? []) discordMembers.set(member.id, member);
        }
      }

      // Confidentialité : un membre ayant coupé le suivi de sa présence
      // n'expose pas son statut en ligne, même dans une vue de modération.
      const presenceOptOuts = await findPresenceOptOuts(guildId, suspiciousMembers.map((member) => member.userId));

      // Les alts étaient résolus un par un, au fil de l'itération : jusqu'à
      // cinq `findUnique` séquentiels par membre suspect, soit plusieurs
      // centaines d'allers-retours pour une seule ouverture de la page. On
      // collecte donc d'abord toutes les preuves, puis on charge les profils
      // cités en une seule requête.
      //
      // Preuves légères seulement : l'analyse profonde de chaque suspect faisait
      // dépasser le délai du dashboard, qui affichait alors une liste vide.
      // Elle se lit suspect par suspect, sur GET /detections/:userId.
      const limit = pLimit(DETECTION_EVIDENCE_CONCURRENCY);
      const recentUsernames = loadRecentUsernames(guildId);
      recentUsernames.catch(() => null); // l'échec est rattrapé par suspect, ci-dessous
      const evidences = await Promise.all(
        suspiciousMembers.map((member) => limit(() => getDetectionEvidence(guildId, member.userId, { deep: false, recentUsernames }).catch(() => null))),
      );

      const altIds = new Set<string>();
      for (const evidence of evidences) {
        for (const altId of evidence?.suspectedAlts?.slice(0, 5) ?? []) altIds.add(altId);
      }

      for (const altId of altIds) {
        const member = discordGuild?.members.cache.get(altId);
        if (member) discordMembers.set(altId, member);
      }

      const altProfiles = altIds.size > 0
        ? await prisma.memberProfile.findMany({
            where: { guildId, userId: { in: [...altIds] } },
            select: { userId: true, username: true, avatarUrl: true },
          }).catch(() => [])
        : [];
      const altProfileByUserId = new Map(altProfiles.map((profile) => [profile.userId, profile]));

      const detections = suspiciousMembers.map((member, index) => {
        const discordMember = discordMembers.get(member.userId) ?? null;
        const accountCreatedAt = member.accountCreatedAt?.toISOString() ?? null;
        const guildJoinedAt = discordMember?.joinedAt?.toISOString() ?? member.guildJoinedAt?.toISOString() ?? null;
        const createdTs = member.accountCreatedAt?.getTime() ?? null;
        const joinedTs = discordMember?.joinedTimestamp ?? member.guildJoinedAt?.getTime() ?? null;
        const accountAgeMs = createdTs !== null && joinedTs !== null ? Math.max(0, joinedTs - createdTs) : null;

        const evidence = evidences[index];

        return {
          id: member.userId,
          username: member.username ?? null,
          displayName: member.displayName ?? member.userTag ?? member.username ?? null,
          avatarUrl: resolveMemberAvatarUrl(discordMember, 256) ?? member.avatarUrl ?? null,
          isBot: member.isBot,
          accountCreatedAt, guildJoinedAt,
          guildLeftAt: member.guildLeftAt?.toISOString() ?? null,
          lastSeenAt: member.lastSeenAt?.toISOString() ?? null,
          messageCount: member.messageCount ?? 0,
          isOnServer: !!discordMember,
          presenceStatus: discordMember
            ? (presenceOptOuts.has(member.userId) ? null : discordMember.presence?.status ?? null)
            : 'left',
          accountAgeMs,
          accountAgeLabel: accountAgeMs !== null ? formatDurationFr(accountAgeMs) : 'Inconnue',
          ...detectionEvidencePayload(evidence, altProfileByUserId, discordMembers),
        };
      });

      return send(c, { total: allSuspects.length, detections, pendingIds });
    } catch (err) {
      logger.error('MembersAPI', 'Error fetching suspected detections:', err);
      return fail(c, err, 'Erreur lors du chargement des détections', 'MembersAPI');
    }
  });

  router.get(`${base}/detections/:userId`, ...gate, async (c) => {
    const featureAccess = c.var.memberFeatureAccess;
    const guildId = c.req.param('guildId');
    const access = c.var.effectiveAccess;
    const userId = c.req.param('userId');
    try {
      if (!access.canManageSettings && !featureAccess.double_accounts?.canView) {
        return send(c, { error: "Accès refusé. Le module Détections n'est pas accessible." }, 403);
      }

      const evidence = await getDetectionEvidence(guildId, userId);
      if (!evidence) return send(c, { error: 'Aucune détection pour ce membre.' }, 404);

      const altIds = evidence.suspectedAlts.slice(0, 5);
      const altProfiles = altIds.length > 0
        ? await prisma.memberProfile.findMany({
            where: { guildId, userId: { in: altIds } },
            select: { userId: true, username: true, avatarUrl: true },
          }).catch(() => [])
        : [];
      const discordGuild = client.guilds.cache.get(guildId);
      const discordMembers = new Map<string, GuildMember>();
      for (const altId of altIds) {
        const member = discordGuild?.members.cache.get(altId);
        if (member) discordMembers.set(altId, member);
      }

      return send(c, detectionEvidencePayload(
        evidence,
        new Map(altProfiles.map((profile) => [profile.userId, profile])),
        discordMembers,
      ));
    } catch (err) {
      logger.error('MembersAPI', 'Error fetching detection evidence:', err);
      return fail(c, err, "Erreur lors de l'analyse du membre", 'MembersAPI');
    }
  });

  router.post(`${base}/detections/:userId/link`, ...gate, async (c) => {
    const featureAccess = c.var.memberFeatureAccess;
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const access = c.var.effectiveAccess;
    const userId = c.req.param('userId');
    try {
      if (!access.canManageSettings && !featureAccess.double_accounts?.canModerate) {
        return send(c, { error: 'Accès refusé.' }, 403);
      }
      const targetUserId = userId;
      const body = await readBody<{ altUserId: string; reason?: string }>(c);
      if (!body?.altUserId) {
        return send(c, { error: 'altUserId requis.' }, 400);
      }
      await altAccountService.linkAccounts({
        guildId, user1Id: targetUserId, user2Id: body.altUserId,
        type: LinkedAccountType.AUTOMATIC, status: LinkedAccountStatus.VALIDATED,
        reason: body.reason || 'Lié depuis le dashboard (détection).',
        linkedByUserId: user.userId,
      });
      await prisma.memberProfile.updateMany({
        where: { guildId, userId: { in: [targetUserId, body.altUserId] } },
        data: { isSuspectedDC: false },
      }).catch(() => null);
      return send(c, { success: true });
    } catch (err) {
      logger.error('MembersAPI', 'Error linking from detection:', err);
      return fail(c, err, 'Erreur lors de la liaison.', 'MembersAPI');
    }
  });

  router.post(`${base}/detections/:userId/dismiss`, ...gate, async (c) => {
    const featureAccess = c.var.memberFeatureAccess;
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const access = c.var.effectiveAccess;
    const userId = c.req.param('userId');
    try {
      if (!access.canManageSettings && !featureAccess.double_accounts?.canModerate) {
        return send(c, { error: 'Accès refusé.' }, 403);
      }
      const targetUserId = userId;
      await prisma.memberProfile.updateMany({
        where: { guildId, userId: targetUserId },
        data: { isSuspectedDC: false },
      });
      await altAccountService.rejectPendingLinks(guildId, targetUserId);
      // Même apprentissage que le bouton « Faux positif » de l'alerte Discord.
      void recordDecision(guildId, [targetUserId], 'FALSE_POSITIVE', user.userId);
      return send(c, { success: true });
    } catch (err) {
      logger.error('MembersAPI', 'Error dismissing detection:', err);
      return fail(c, err, 'Erreur.', 'MembersAPI');
    }
  });

  router.post(`${base}/detections/:userId/restore`, ...gate, async (c) => {
    const featureAccess = c.var.memberFeatureAccess;
    const guildId = c.req.param('guildId');
    const access = c.var.effectiveAccess;
    const userId = c.req.param('userId');
    try {
      if (!access.canManageSettings && !featureAccess.double_accounts?.canModerate) {
        return send(c, { error: 'Accès refusé.' }, 403);
      }
      const targetUserId = userId;
      await prisma.memberProfile.updateMany({
        where: { guildId, userId: targetUserId },
        data: { isSuspectedDC: true },
      });
      void undoFalsePositive(guildId, targetUserId);
      return send(c, { success: true });
    } catch (err) {
      logger.error('MembersAPI', 'Error restoring detection:', err);
      return fail(c, err, 'Erreur.', 'MembersAPI');
    }
  });

  router.post(`${base}/detections/scan`, ...gate, async (c) => {
    const featureAccess = c.var.memberFeatureAccess;
    const guildId = c.req.param('guildId');
    const access = c.var.effectiveAccess;
    try {
      if (!access.canManageSettings && !featureAccess.double_accounts?.canModerate) {
        return send(c, { error: "Accès refusé. Vous n'avez pas les permissions nécessaires pour lancer un scan." }, 403);
      }

      const discordGuild = client.guilds.cache.get(guildId);
      if (!discordGuild) {
        return send(c, { error: 'Serveur Discord introuvable ou inaccessible par le bot' }, 404);
      }

      let thresholdMs: number | undefined = undefined;
      const body = await readBody<{ thresholdDays?: number }>(c).catch(() => null);
      if (body && body.thresholdDays !== undefined) {
        const days = Number(body.thresholdDays);
        if (Number.isNaN(days) || days < 1 || days > 30 || !Number.isInteger(days)) {
          return send(c, { error: 'Le seuil de jours doit être un entier compris entre 1 et 30.' }, 400);
        }
        thresholdMs = days * 24 * 60 * 60 * 1000;
      }

      const result = await scanGuildMembersForYoungAccounts(discordGuild, thresholdMs);

      return send(c, {
        success: true,
        scannedCount: result.scannedCount,
        flaggedCount: result.flaggedCount,
      });
    } catch (err) {
      logger.error('MembersAPI', 'Error scanning suspected detections:', err);
      return fail(c, err, 'Erreur lors du scan des détections', 'MembersAPI');
    }
  });

  // Identité affichable (pseudo, @, photo, tag de serveur) d'une liste de
  // membres, pour que chaque écran du dashboard rende un membre de la même
  // façon sans que chaque route ait à joindre ces champs. Ouverte à tout accès
  // au dashboard du serveur : ce sont les infos publiques que Discord montre
  // déjà à côté de chaque message.
  router.get(`${base}/members/identities`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const ids = [...new Set((c.req.query('ids') ?? '').split(','))]
      .filter((id) => /^\d{15,21}$/.test(id))
      .slice(0, MAX_IDENTITY_LOOKUP);
    try {
      const identities = await getMemberIdentities(client, guildId, ids);
      return send(c, { identities: Object.fromEntries(identities) });
    } catch (err) {
      return fail(c, err, 'Erreur lors de la lecture des membres', 'MembersAPI');
    }
  });

  router.get(`${base}/members/search`, ...gate, async (c) => {
    const canViewMembers = c.var.effectiveAccess.canManageSettings || c.var.memberFeatureAccess?.members?.canView !== false;
    const guildId = c.req.param('guildId');
    if (!canViewMembers) {
      return send(c, { error: 'Accès refusé. La section Membres ne vous est pas ouverte.', code: 'feature_denied', featureKey: 'members' }, 403);
    }
    try {
      const searchQuery = (c.req.query('q') ?? '').trim();
      // Bornés et repliés sur leur défaut : une valeur non numérique donnait NaN (erreur 500)
      // et une limite négative demandait à la base de lire à rebours.
      const limit = Math.min(Math.max(Math.trunc(Number(c.req.query('limit') ?? '24')) || 24, 1), 100);
      const page = Math.max(Math.trunc(Number(c.req.query('page') ?? '1')) || 1, 1);
      const sortBy = c.req.query('sortBy') ?? 'lastSeenAt';
      const sortOrder = c.req.query('sortOrder') ?? 'desc';
      const serverStatus = c.req.query('serverStatus') ?? 'on_server';
      const botFilter = c.req.query('botFilter') ?? 'human';
      const filters = parseMemberSearchFilters({
        role: c.req.query('role'),
        joinedWithinDays: c.req.query('joinedWithinDays'),
        inactiveDays: c.req.query('inactiveDays'),
      }, new Date());

      const validSortFields = ['lastSeenAt', 'messageCount', 'guildJoinedAt'] as const;
      const finalSortBy = (validSortFields as readonly string[]).includes(sortBy)
        ? (sortBy as typeof validSortFields[number])
        : 'lastSeenAt';

      const botFilterMap: Record<string, 'include' | 'exclude' | 'only'> = {
        human: 'exclude',
        bot: 'only',
        all: 'include',
      };
      const serverStatusMap: Record<string, 'on_server' | 'left' | undefined> = {
        on_server: 'on_server',
        left: 'left',
        all: undefined,
      };

      const { MemberRepository } = await import('@kotbo/database');
      const memberRepo = new MemberRepository(prisma);

      const result = await memberRepo.search({
        guildId,
        query: searchQuery || undefined,
        page,
        limit,
        sortBy: finalSortBy,
        sortOrder: sortOrder === 'asc' ? 'asc' : 'desc',
        serverStatus: serverStatusMap[serverStatus],
        botFilter: botFilterMap[botFilter] ?? 'exclude',
        ...filters,
      });

      // Compteurs globaux
      const discordGuild = client.guilds.cache.get(guildId);
      const [dbOnServerCount, leftCount, botCount] = await Promise.all([
        prisma.memberProfile.count({ where: { guildId, guildLeftAt: null } }),
        prisma.memberProfile.count({ where: { guildId, guildLeftAt: { not: null } } }),
        prisma.memberProfile.count({ where: { guildId, isBot: true } }),
      ]);
      const onServerCount = discordGuild?.memberCount ?? dbOnServerCount;

      // Type explicite : la liste peut ensuite etre remplacee par un repli
      // Discord, dont certains champs sont absents (dernier passage, messages).
      type MemberListEntry = {
        id: string;
        username: string;
        displayName: string;
        avatarUrl: string | null;
        isBot: boolean;
        lastSeenAt: string | null;
        messageCount: number;
        guildJoinedAt: string | null;
        guildLeftAt: string | null;
        isOnServer: boolean;
        presenceStatus?: string | null;
        /** Absent quand le membre n'a ni sanction en cours, ni avertissement récent, ni note. */
        moderation?: ModerationMarkers;
      };

      // Certaines lignes de profil sont créées sans identité (détection de
      // doubles comptes, note de modération, adhésion à un clan) : sans ce
      // rattrapage, elles s'affichent en « Utilisateur inconnu » alors que la
      // fiche membre, qui interroge Discord, montre le bon compte.
      const identities = await resolveMissingMemberIdentities(
        client,
        guildId,
        result.members.filter((m) => !m.username).map((m) => m.userId),
      ).catch((err) => {
        logger.warn('MembersAPI', 'Identités membres non complétées:', err);
        return new Map<string, { username: string; displayName: string; avatarUrl: string }>();
      });

      // Même statut que la fiche membre : null si le suivi est refusé ou inconnu.
      const presenceOptOuts = await findPresenceOptOuts(guildId, result.members.map((m) => m.userId));
      const livePresence = (userId: string) =>
        presenceOptOuts.has(userId) ? null : discordGuild?.members.cache.get(userId)?.presence?.status ?? null;

      let members: MemberListEntry[] = result.members.map((m) => {
        const identity = m.username ? undefined : identities.get(m.userId);
        return {
          presenceStatus: m.guildLeftAt ? 'left' : livePresence(m.userId),
          id: m.userId,
          username: m.username ?? identity?.username ?? 'Utilisateur inconnu',
          displayName: m.displayName ?? identity?.displayName ?? m.username ?? 'Utilisateur inconnu',
          avatarUrl: m.avatarUrl ?? identity?.avatarUrl ?? null,
          isBot: m.isBot,
          lastSeenAt: m.lastSeenAt?.toISOString() ?? null,
          messageCount: m.messageCount,
          guildJoinedAt: m.guildJoinedAt?.toISOString() ?? null,
          guildLeftAt: m.guildLeftAt?.toISOString() ?? null,
          isOnServer: !m.guildLeftAt,
        };
      });

      // Fallback Discord : si la recherche DB ne trouve rien, chercher sur Discord.
      // Pas avec un filtre de rôle, d'arrivée ou d'activité : Discord ne les
      // appliquerait pas et la liste montrerait des membres qui n'y répondent pas.
      if (members.length === 0 && searchQuery && discordGuild && serverStatus !== 'left' && !hasMemberSearchFilters(filters)) {
        const discordResults = await discordGuild.members.search({ query: searchQuery, limit }).catch(() => null);
        if (discordResults && discordResults.size > 0) {
          const fallbackOptOuts = await findPresenceOptOuts(guildId, [...discordResults.keys()]);
          members = discordResults.map((dm) => ({
            id: dm.id,
            username: dm.user.username,
            displayName: dm.displayName ?? dm.user.username,
            avatarUrl: resolveMemberAvatarUrl(dm, 128),
            isBot: dm.user.bot,
            lastSeenAt: null,
            messageCount: 0,
            guildJoinedAt: dm.joinedAt?.toISOString() ?? null,
            guildLeftAt: null,
            isOnServer: true,
            presenceStatus: fallbackOptOuts.has(dm.id) ? null : dm.presence?.status ?? null,
          }));
        }
      }

      // Même public que la fiche, qui montre déjà sanctions et note. Un échec
      // laisse la liste s'afficher sans repères.
      const markers = await loadModerationMarkers(guildId, members.map((m) => m.id)).catch((err) => {
        logger.warn('MembersAPI', 'Repères de modération indisponibles:', err);
        return new Map<string, ModerationMarkers>();
      });
      for (const member of members) {
        const marker = markers.get(member.id);
        if (marker) member.moderation = marker;
      }

      return send(c, {
        members,
        totalFound: members.length > result.totalFound ? members.length : result.totalFound,
        totalPages: result.totalPages,
        onServerCount,
        leftCount,
        botCount,
      });
    } catch (err) {
      logger.error('MembersAPI', 'Error searching members:', err);
      return fail(c, err, 'Erreur lors de la recherche de membres', 'MembersAPI');
    }
  });

  router.get(`${base}/members/:userId`, ...gate, async (c) => {
    const canViewMembers = c.var.effectiveAccess.canManageSettings || c.var.memberFeatureAccess?.members?.canView !== false;
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const userId = c.req.param('userId');
    if (!canViewMembers) {
      return send(c, { error: 'Accès refusé. La section Membres ne vous est pas ouverte.', code: 'feature_denied', featureKey: 'members' }, 403);
    }
    try {
      const memberCase = await buildMemberCaseData(client, guildId, userId, user, ['admin', 'moderator'].includes(c.var.effectiveAccess.level));
      if (!memberCase) {
        return send(c, { error: 'Membre introuvable ou identifiant invalide.' }, 404);
      }
      return send(c, memberCase);
    } catch (err) {
      logger.error('MembersAPI', `Error building member case for ${userId}:`, err);
      return fail(c, err, 'Erreur lors de la construction du dossier membre', 'MembersAPI');
    }
  });

  /** Ajout ou retrait d'un rôle aux membres cochés dans la liste. */
  router.post(`${base}/members/bulk-roles`, ...gate, async (c) => {
    const canModerateMembers = c.var.effectiveAccess.canManageSettings
      || (c.var.effectiveAccess.canModerateContent && c.var.memberFeatureAccess?.members?.canModerate !== false)
      || c.var.memberFeatureAccess?.members?.canModerate === true;
    if (!canModerateMembers) {
      return send(c, { error: 'Action de modération non autorisée.' }, 403);
    }
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const request = parseBulkRoleRequest(await readBody(c));
    if ('error' in request) {
      return send(c, { error: BULK_ROLE_ERRORS[request.error], code: request.error }, 400);
    }
    const discordGuild = client.guilds.cache.get(guildId);
    if (!discordGuild) {
      return send(c, { error: 'Serveur Discord introuvable.' }, 404);
    }
    const role = discordGuild.roles.cache.get(request.roleId);
    if (!role) {
      return send(c, { error: 'Rôle introuvable' }, 404);
    }

    try {
      const actorMember = await discordGuild.members.fetch(user.userId).catch(() => null);
      const refusal = bulkRoleRefusal(request.action, {
        id: role.id,
        isEveryone: role.id === guildId,
        managed: role.managed,
        grantsAdministrator: roleGrantsAdministrator(role.permissions.bitfield),
        position: role.position,
      }, {
        isOwner: discordGuild.ownerId === user.userId,
        canManageRoles: actorMember?.permissions.has(PermissionFlagsBits.ManageRoles) ?? false,
        highestPosition: actorMember?.roles.highest.position ?? -1,
        botHighestPosition: discordGuild.members.me?.roles.highest.position ?? -1,
        cellRoleIds: await cellRoleIds(guildId),
      });
      if (refusal) {
        return send(c, { error: BULK_ROLE_ERRORS[refusal], code: refusal }, 403);
      }

      const verb = request.action === 'add' ? 'Ajout' : 'Retrait';
      const reason = `${verb} groupé depuis le dashboard par ${user.username ?? user.userId}`;
      const result = await runBulkRole(request.action, request.userIds, {
        fetch: (id) => discordGuild.members.fetch(id).catch(() => null),
        hasRole: (member) => member.roles.cache.has(role.id),
        apply: async (member) => {
          if (request.action === 'add') await member.roles.add(role, reason);
          else await member.roles.remove(role, reason);
        },
      });

      await safePushAudit(guildId, {
        user: auditUserOf(c),
        action: `${verb} groupé d'un rôle`,
        context: getGuildName(client, guildId),
        module: 'Membres',
        eventType: 'Manuel',
        details: `Rôle ${role.name} (${role.id}) : ${result.done} modifié(s), ${result.skipped} inchangé(s), ${result.failed} en échec, sur ${request.userIds.length} membre(s) sélectionné(s).`,
        channelId: null,
      }, 'MembersAPI');

      return send(c, { ok: true, ...result });
    } catch (err) {
      logger.error('MembersAPI', 'Error applying bulk role change:', err);
      return fail(c, err, 'Erreur lors de la modification des rôles', 'MembersAPI');
    }
  });

  router.post(`${base}/members/:userId/link`, ...gate, async (c) => {
    const canModerateMembers = c.var.effectiveAccess.canManageSettings
      || (c.var.effectiveAccess.canModerateContent && c.var.memberFeatureAccess?.members?.canModerate !== false)
      || c.var.memberFeatureAccess?.members?.canModerate === true;
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const access = c.var.effectiveAccess;
    const userId = c.req.param('userId');
    try {
      const u1Id = userId.startsWith('!') ? userId.substring(1) : userId;
      const body = await readBody<{ targetAccountId?: string; reason?: string }>(c);
      const u2Id = body?.targetAccountId;
      const reason = body?.reason;

      if (!u2Id) {
        return send(c, { error: "L'ID du compte cible est requis." }, 400);
      }

      if (u1Id === u2Id) {
        return send(c, { error: 'Impossible de lier un compte à lui-même.' }, 400);
      }

      const isStaffDb = await prisma.staffMember.findUnique({ where: { guildId_userId: { guildId: guildId, userId: user.userId } } });
      const isAdmin = access.level === 'admin';
      const isStaff = isAdmin || !!isStaffDb || access.level === 'moderator';

      if (!isStaff || !canModerateMembers) {
        return send(c, { error: 'Accès refusé' }, 403);
      }

      if (!isAdmin && !reason) {
        return send(c, { error: 'En tant que membre du staff, tu dois obligatoirement fournir une raison pour lier ces comptes.' }, 400);
      }

      await altAccountService.linkAccounts({
        guildId,
        user1Id: u1Id,
        user2Id: u2Id,
        type: 'MANUAL',
        status: 'VALIDATED',
        reason: reason || 'Action Administrateur (Dashboard)',
        linkedByUserId: user.userId,
        metadata: { linkedBy: user.userId, source: 'dashboard', at: new Date().toISOString() }
      });

      // linkAccounts prévient déjà les deux comptes.
      return send(c, { success: true });
    } catch (err) {
      logger.error('MembersAPI', `Error linking accounts for ${userId}:`, err);
      return fail(c, err, 'Erreur lors de la liaison des comptes', 'MembersAPI');
    }
  });

  router.delete(`${base}/members/:userId/link/:targetId`, ...gate, async (c) => {
    const canModerateMembers = c.var.effectiveAccess.canManageSettings
      || (c.var.effectiveAccess.canModerateContent && c.var.memberFeatureAccess?.members?.canModerate !== false)
      || c.var.memberFeatureAccess?.members?.canModerate === true;
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const access = c.var.effectiveAccess;
    const userId = c.req.param('userId');
    const targetId = c.req.param('targetId');
    try {
      const u1Id = userId.startsWith('!') ? userId.substring(1) : userId;
      const u2Id = targetId;

      const isStaffDb = await prisma.staffMember.findUnique({ where: { guildId_userId: { guildId: guildId, userId: user.userId } } });
      const isAdmin = access.level === 'admin';
      const isStaff = isAdmin || !!isStaffDb || access.level === 'moderator';

      if (!isStaff || !canModerateMembers) {
        return send(c, { error: 'Accès refusé' }, 403);
      }

      // unlinkAccounts prévient déjà les deux comptes.
      await altAccountService.unlinkAccounts(guildId, u1Id, u2Id);

      return send(c, { success: true });
    } catch (err) {
      logger.error('MembersAPI', `Error unlinking accounts for ${userId}:`, err);
      return fail(c, err, 'Erreur lors de la suppression de la liaison', 'MembersAPI');
    }
  });

  router.post(`${base}/members/:userId/actions`, ...gate, async (c) => {
    const canModerateMembers = c.var.effectiveAccess.canManageSettings
      || (c.var.effectiveAccess.canModerateContent && c.var.memberFeatureAccess?.members?.canModerate !== false)
      || c.var.memberFeatureAccess?.members?.canModerate === true;
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = auditUserOf(c);
    if (!canModerateMembers) {
      return send(c, { error: 'Action de modération non autorisée.' }, 403);
    }

    const rawUserId = c.req.param('userId')!;
    const userId = rawUserId.startsWith('!') ? rawUserId.substring(1) : rawUserId;
    const body = await readBody<{
      type?: MemberCaseQuickAction;
      reason?: string;
      durationMs?: number | null;
    }>(c);

    const action = body?.type;
    const reason = body?.reason?.trim() || 'Action lancée depuis le profil membre.';
    const discordGuild = client.guilds.cache.get(guildId);
    if (!discordGuild) {
      return send(c, { error: 'Serveur Discord introuvable.' }, 404);
    }

    try {
      const targetUser = await client.users.fetch(userId).catch(() => null);
      const targetMember = await discordGuild.members.fetch(userId).catch(() => null);
      const moderator = { id: user.userId, tag: user.username ?? `Utilisateur ${user.userId}` };
      const target = {
        id: userId,
        tag: targetUser?.tag ?? targetMember?.user.tag ?? `Utilisateur ${userId}`,
      };

      if (!action || !['WARN', 'KICK', 'TIMEOUT', 'BAN', 'REQUEST_VERIFICATION'].includes(action)) {
        return send(c, { error: "Type d'action invalide." }, 400);
      }

      // Mêmes garde-fous que `/sanction` : ni soi-même, ni le bot, ni un membre placé au moins aussi
      // haut. Un membre du dashboard absent du serveur (admin global) n'a pas de rôle à comparer.
      if (userId === user.userId) {
        return send(c, { error: 'Tu ne peux pas te sanctionner toi-même.' }, 403);
      }
      if (userId === client.user?.id) {
        return send(c, { error: 'Tu ne peux pas sanctionner le bot.' }, 403);
      }
      if (targetMember && discordGuild.ownerId !== user.userId) {
        const actorMember = await discordGuild.members.fetch(user.userId).catch(() => null);
        if (
          userId === discordGuild.ownerId ||
          (actorMember && targetMember.roles.highest.position >= actorMember.roles.highest.position)
        ) {
          return send(c, { error: 'Tu ne peux pas sanctionner un membre placé au-dessus de toi ou au même rang.' }, 403);
        }
      }

      if (action === 'REQUEST_VERIFICATION') {
        if (!targetMember) {
          return send(c, { error: 'Le membre doit être présent sur le serveur.' }, 404);
        }
        if (!targetMember.moderatable) {
          return send(c, { error: 'Le bot ne peut pas appliquer de timeout à ce membre.' }, 400);
        }

        const {
          createVerificationSession,
          buildVerificationUrl,
          buildVerificationEmbed,
        } = await import('../../../services/moderation/securityVerificationService.js');

        const { isVerificationRequestSpam, checkVerificationEligibility, VERIFICATION_SPAM_MESSAGE } = await import('../../../services/moderation/verificationSpamGuard.js');
        if (await isVerificationRequestSpam(client, {
          guildId,
          guildName: discordGuild.name,
          moderatorId: moderator.id,
          moderatorTag: moderator.tag,
        })) {
          return send(c, { error: VERIFICATION_SPAM_MESSAGE }, 429);
        }

        // Anti-spam : chaque demande timeout le membre 28 jours et lui envoie un
        // MP. Une par semaine et par membre, 5 par heure sur tout le bot (issue #216).
        const eligibility = await checkVerificationEligibility(client, {
          guildId,
          guildName: discordGuild.name,
          userId,
          moderatorTag: moderator.tag,
        });
        if (!eligibility.allowed) {
          return send(c, {
            error: eligibility.message,
            verifications: {
              hasPending: eligibility.reason === 'PENDING',
              cooldownUntil: eligibility.cooldownUntil?.toISOString() ?? null,
            },
          }, eligibility.reason === 'PENDING' ? 409 : 429);
        }

        const token = await createVerificationSession(guildId, userId);


        // 28 days timeout to force verification
        const TIMEOUT_DURATION = 28 * 24 * 60 * 60 * 1000;
        await targetMember.timeout(TIMEOUT_DURATION, `Vérification de sécurité requise par ${moderator.tag}`).catch((err) => {
          logger.error('MembersAPI', `Failed to timeout ${userId}:`, err);
        });

        const verifyUrl = buildVerificationUrl(getDashboardUrl(), guildId, token);
        const guildConfig = await prisma.guild.findUnique({
          where: { id: guildId },
          select: {
            verificationEmbedTitle: true,
            verificationEmbedDesc: true,
            verificationEmbedColor: true,
          },
        });
        const embedTitle = guildConfig?.verificationEmbedTitle || "Vérification de sécurité";
        const embedDesc = guildConfig?.verificationEmbedDesc || "Vous devez vérifier votre identité pour regagner l'accès au serveur.";
        const embedColor = guildConfig?.verificationEmbedColor || "#5865F2";
        
        const { embed, row } = buildVerificationEmbed(
          discordGuild.name,
          embedTitle,
          embedDesc,
          embedColor,
          verifyUrl
        );

        let dmSent = false;
        try {
          await targetMember.send({ embeds: [embed], components: [row] });
          dmSent = true;
        } catch (err) {
          logger.warn('MembersAPI', `Failed to send DM to ${targetMember.user.tag}:`, err);
        }

        await pushAudit(guildId, {
          user: auditUser,
          action: 'Demande de vérification forcée',
          context: getGuildName(client, guildId),
          module: 'Sanctions',
          eventType: 'Manuel',
          details: `Vérification forcée pour ${target.tag} (${target.id}). Raison: ${reason}. DM envoyé: ${dmSent ? 'Oui' : 'Non'}. Membre mis en Timeout.`,
          channelId: null,
        });

        return send(c, { ok: true, dmSent });
      }

      if (action === 'WARN') {
        const sanction = await registerWarnSanction({ guildId, target, moderator, reason });

        await pushAudit(guildId, {
          user: auditUser,
          action: 'Warn depuis le profil membre',
          context: getGuildName(client, guildId),
          module: 'Sanctions',
          eventType: 'Manuel',
          details: `Warn appliqué à ${target.tag} (${target.id}). Raison: ${reason}`,
          channelId: null,
        });

        broadcastDashboardStateChange(guildId, 'member_warned');
        return send(c, { ok: true, sanctionId: sanction.id });
      }

      if (action === 'KICK') {
        if (!targetMember) {
          return send(c, { error: 'Le membre doit être présent sur le serveur pour être expulsé.' }, 404);
        }
        if (!targetMember.kickable) {
          return send(c, { error: 'Le bot ne peut pas exclure ce membre.' }, 400);
        }

        await targetMember.kick(`${reason} | Modération: ${user.username ?? user.userId}`);
        // Passé ce point le membre est expulsé : rien de ce qui suit ne doit répondre en
        // échec, sinon le modérateur relance l'action.
        const sanction = await recordAppliedSanction(guildId, 'Kick', () => registerKickSanction({ guildId, target, moderator, reason }));

        await pushAudit(guildId, {
          user: auditUser,
          action: 'Kick depuis le profil membre',
          context: getGuildName(client, guildId),
          module: 'Sanctions',
          eventType: 'Manuel',
          details: `Kick appliqué à ${target.tag} (${target.id}). Raison: ${reason}`,
          channelId: null,
        }).catch((err) => logger.error('MembersAPI', `Audit du kick de ${userId} en échec:`, err));

        broadcastDashboardStateChange(guildId, 'member_kicked');
        return send(c, sanction ? { ok: true, sanctionId: sanction.id } : { ok: true, sanctionId: null, recordFailed: true });
      }

      if (action === 'TIMEOUT') {
        if (!targetMember) {
          return send(c, { error: 'Le membre doit être présent sur le serveur pour un timeout.' }, 404);
        }
        if (!targetMember.moderatable) {
          return send(c, { error: 'Le bot ne peut pas appliquer de timeout à ce membre.' }, 400);
        }

        const durationMs = Number(body?.durationMs ?? 0);
        if (!Number.isFinite(durationMs) || durationMs <= 0) {
          return send(c, { error: 'Une durée valide en millisecondes est requise pour le timeout.' }, 400);
        }

        const sanction = await registerTimeoutSanction({
          guildId,
          target,
          moderator,
          reason,
          durationMs,
          member: targetMember,
        });

        await pushAudit(guildId, {
          user: auditUser,
          action: 'Timeout depuis le profil membre',
          context: getGuildName(client, guildId),
          module: 'Sanctions',
          eventType: 'Manuel',
          details: `Timeout appliqué à ${target.tag} (${target.id}) pour ${Math.floor(durationMs / 1000)}s. Raison: ${reason}`,
          channelId: null,
        });

        broadcastDashboardStateChange(guildId, 'member_timeout');
        return send(c, { ok: true, sanctionId: sanction.id });
      }

      if (action === 'BAN') {
        if (targetMember && !targetMember.bannable) {
          return send(c, { error: 'Le bot ne peut pas bannir ce membre.' }, 400);
        }

        // Le DM avec le lien d'appel doit partir avant le ban (sinon le bot
        // peut ne plus partager de serveur avec le membre pour lui écrire).
        await sendBanAppealNotificationDM(client, guildId, userId, reason).catch(() => false);
        await runGuildBan(discordGuild, userId, `${reason} | Modération: ${user.username ?? user.userId}`);
        const sanction = await recordAppliedSanction(guildId, 'Ban', () => registerBanSanction({ guildId, target, moderator, reason }));

        await pushAudit(guildId, {
          user: auditUser,
          action: 'Ban depuis le profil membre',
          context: getGuildName(client, guildId),
          module: 'Sanctions',
          eventType: 'Manuel',
          details: `Ban appliqué à ${target.tag} (${target.id}). Raison: ${reason}`,
          channelId: null,
        }).catch((err) => logger.error('MembersAPI', `Audit du ban de ${userId} en échec:`, err));

        broadcastDashboardStateChange(guildId, 'member_banned');
        return send(c, sanction ? { ok: true, sanctionId: sanction.id } : { ok: true, sanctionId: null, recordFailed: true });
      }
    } catch (err) {
      logger.error('MembersAPI', `Error executing moderation action for ${userId}:`, err);
      return fail(c, err, "Erreur lors de l'exécution de l'action de modération", 'MembersAPI');
    }
  });

  router.patch(`${base}/members/:userId/note`, ...gate, async (c) => {
    const canModerateMembers = c.var.effectiveAccess.canManageSettings
      || (c.var.effectiveAccess.canModerateContent && c.var.memberFeatureAccess?.members?.canModerate !== false)
      || c.var.memberFeatureAccess?.members?.canModerate === true;
    const guildId = c.req.param('guildId');
    const auditUser = auditUserOf(c);
    if (!canModerateMembers) {
      return send(c, { error: 'Action de modération non autorisée.' }, 403);
    }

    const rawUserId = c.req.param('userId')!;
    const userId = rawUserId.startsWith('!') ? rawUserId.substring(1) : rawUserId;
    const body = await readBody<{ note: string }>(c);
    try {
      // Une note peut viser un membre encore absent de la base : on lui pose
      // son identité Discord pour ne pas créer un profil anonyme.
      const noteGuild = client.guilds.cache.get(guildId);
      const noteMember = noteGuild
        ? noteGuild.members.cache.get(userId) ?? await noteGuild.members.fetch(userId).catch(() => null)
        : null;

      const profile = await prisma.memberProfile.upsert({
        where: { guildId_userId: { guildId, userId } },
        update: { moderatorNote: body?.note ?? null },
        create: {
          guildId,
          userId,
          ...(noteMember ? memberProfileIdentity(noteMember) : {}),
          moderatorNote: body?.note ?? null,
        },
      });

      // La note est déjà enregistrée : un échec de journalisation ne doit pas
      // faire remonter « Erreur lors de l'enregistrement » côté dashboard.
      await safePushAudit(guildId, {
        user: auditUser,
        action: 'Mise à jour note modérateur',
        context: getGuildName(client, guildId),
        module: 'Members',
        eventType: 'Manuel',
        details: `Note mise à jour pour l'utilisateur ${userId}.`,
        channelId: null,
      }, 'member note update');

      return send(c, { ok: true, note: profile.moderatorNote });
    } catch (err) {
      logger.error('MembersAPI', `Error updating note for ${userId}:`, err);
      return fail(c, err, 'Erreur lors de la mise à jour de la note', 'MembersAPI');
    }
  });

  router.get(`${base}/invitations`, ...invitationsGate, async (c) => {
    const method = c.req.method;
    const guildId = c.req.param('guildId');
    if (method === 'GET') {
      try {
        const invitations = await prisma.guildInvite.findMany({
          where: { guildId },
          orderBy: { createdAt: 'desc' },
        });
        const suspendedInviters = await prisma.suspendedInviter.findMany({
          where: { guildId },
          orderBy: { createdAt: 'desc' },
        });
        const inviteUsage = await prisma.memberInvite.groupBy({
          by: ['inviteCode'],
          where: { guildId },
          _count: {
            _all: true,
            leftAt: true,
          },
          _max: {
            joinedAt: true,
          },
        });
        // Groupé par compte seul : un inviteur qui a changé de nom sortait en double.
        const inviterUsage = await prisma.memberInvite.groupBy({
          by: ['inviterId'],
          where: { guildId, inviterId: { not: null } },
          _count: {
            _all: true,
            leftAt: true,
          },
          _max: {
            joinedAt: true,
            inviterTag: true,
          },
        });
        const enrichedInviterUsage = await withInviterAvatars(client, guildId, inviterUsage.map((row) => ({ ...row, inviterTag: row._max.inviterTag })));
        const totalJoined = await prisma.memberInvite.count({
          where: { guildId },
        });
        const totalLeft = await prisma.memberInvite.count({
          where: { guildId, leftAt: { not: null } },
        });

        return send(c, {
          invitations,
          suspendedInviters,
          inviteUsage,
          inviterUsage: enrichedInviterUsage,
          summary: { totalJoined, totalLeft },
        });
      } catch (err) {
        logger.error('InvitationsAPI', `Error listing invitations for guild ${guildId}:`, err);
        return fail(c, err, 'Erreur lors de la récupération des invitations', 'InvitationsAPI');
      }
    }
    return send(c, { error: 'Route introuvable' }, 404);
  });

  router.post(`${base}/invitations/suspended-inviters`, ...invitationsGate, async (c) => {
    const method = c.req.method;
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = auditUserOf(c);
    if (method === 'POST') {
      try {
        const body = await readBody<{
          userId: string;
          userTag?: string;
          reason?: string;
          cascade?: boolean;
        }>(c);

        if (!body?.userId || !isValidSnowflake(body.userId)) {
          return send(c, { error: 'ID utilisateur Discord invalide' }, 400);
        }

        const userId = body.userId;
        const userTag = body.userTag || null;
        const reason = body.reason || null;
        const cascade = !!body.cascade;

        const [suspendedInviter] = await prisma.$transaction([
          prisma.suspendedInviter.upsert({
            where: { guildId_userId: { guildId, userId } },
            update: { userTag, reason },
            create: { guildId, userId, userTag, reason },
          }),
          ...(cascade
            ? [prisma.guildInvite.updateMany({ where: { guildId, inviterId: userId }, data: { isSuspended: true } })]
            : []),
        ]);

        let cascadeResult = null;

        if (cascade) {
          const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
          if (discordGuild) {
            const activeJoins = await prisma.memberInvite.findMany({
              where: {
                guildId,
                inviterId: userId,
                leftAt: null,
              },
            });

            const actorMember = discordGuild.ownerId === user.userId
              ? null
              : await discordGuild.members.fetch(user.userId).catch(() => null);
            cascadeResult = await kickJoinedMembers(
              discordGuild,
              activeJoins,
              `Purge cascade créateur suspendu ${userId} par ${auditUser}`,
              // Même règle que les sanctions : on n'expulse pas un membre placé au moins aussi haut.
              (member) => (actorMember && member.roles.highest.position >= actorMember.roles.highest.position)
                || member.id === user.userId || member.id === discordGuild.ownerId,
            );
          }
        }

        await pushAudit(guildId, {
          user: auditUser,
          action: "Suspension créateur d'invitations",
          context: getGuildName(client, guildId),
          module: 'Invitations',
          eventType: 'Manuel',
          details: `Créateur suspendu : ${userId} (${userTag || 'sans tag'}). Cascade : ${cascade ? 'Oui' : 'Non'}.`,
          channelId: null,
        });

        return send(c, { ok: true, suspendedInviter, cascade: cascadeResult }, 201);
      } catch (err) {
        logger.error('InvitationsAPI', 'Error suspending inviter:', err);
        return fail(c, err, 'Erreur lors de la suspension du créateur', 'InvitationsAPI');
      }
    }
    return send(c, { error: 'Route introuvable' }, 404);
  });

  router.delete(`${base}/invitations/suspended-inviters/:userId`, ...invitationsGate, async (c) => {
    const method = c.req.method;
    const guildId = c.req.param('guildId');
    const auditUser = auditUserOf(c);
    if (method === 'DELETE') {
      const userId = c.req.param('userId');
      if (!isValidSnowflake(userId)) {
        return send(c, { error: 'ID utilisateur Discord invalide' }, 400);
      }

      try {
        const record = await prisma.suspendedInviter.findUnique({
          where: { guildId_userId: { guildId, userId } },
        });
        if (!record) {
          return send(c, { error: 'Créateur suspendu introuvable' }, 404);
        }

        await prisma.suspendedInviter.delete({
          where: { guildId_userId: { guildId, userId } },
        });

        await prisma.guildInvite.updateMany({
          where: { guildId, inviterId: userId },
          data: { isSuspended: false },
        });

        await pushAudit(guildId, {
          user: auditUser,
          action: "Réhabilitation créateur d'invitations",
          context: getGuildName(client, guildId),
          module: 'Invitations',
          eventType: 'Manuel',
          details: `Créateur réhabilité : ${userId}. Ses invitations ont été restaurées.`,
          channelId: null,
        });

        return send(c, { ok: true });
      } catch (err) {
        logger.error('InvitationsAPI', `Error removing suspended inviter ${userId}:`, err);
        return fail(c, err, 'Erreur lors de la réhabilitation du créateur', 'InvitationsAPI');
      }
    }
    return send(c, { error: 'Route introuvable' }, 404);
  });

  router.post(`${base}/invitations/inviters/:userId/purge`, ...invitationsGate, async (c) => {
    const method = c.req.method;
    const guildId = c.req.param('guildId');
    const auditUser = auditUserOf(c);
    if (method === 'POST') {
      const userId = c.req.param('userId');
      if (!isValidSnowflake(userId)) {
        return send(c, { error: 'ID utilisateur Discord invalide' }, 400);
      }

      try {
        const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
        if (!discordGuild) {
          return send(c, { error: 'Serveur Discord introuvable' }, 404);
        }

        const activeJoins = await prisma.memberInvite.findMany({
          where: {
            guildId,
            inviterId: userId,
            leftAt: null,
          },
        });

        const { purgedCount, failedCount } = await kickJoinedMembers(
          discordGuild,
          activeJoins,
          `Purge en cascade par créateur ${userId} par ${auditUser}`,
        );

        await pushAudit(guildId, {
          user: auditUser,
          action: 'Purge en cascade par créateur',
          context: getGuildName(client, guildId),
          module: 'Invitations',
          eventType: 'Manuel',
          details: `Membres invités par ${userId} purgés : ${purgedCount} membre(s) exclu(s)${failedCount > 0 ? `, ${failedCount} échec(s)` : ''}.`,
          channelId: null,
        });

        return send(c, { ok: true, purgedCount, failedCount });
      } catch (err) {
        logger.error('InvitationsAPI', `Error purging inviter members for ${userId}:`, err);
        return fail(c, err, 'Erreur lors de la purge en cascade des membres', 'InvitationsAPI');
      }
    }
    return send(c, { error: 'Route introuvable' }, 404);
  });

  // PUT /api/dashboard/guilds/:guildId/invitations/:code/source
  // PUT /api/dashboard/guilds/:guildId/invitations/:code/suspend
  // DELETE /api/dashboard/guilds/:guildId/invitations/:code
  // POST /api/dashboard/guilds/:guildId/invitations/:code/purge
  router.on(['GET', 'PUT', 'POST', 'DELETE'], [`${base}/invitations/:code`, `${base}/invitations/:code/:sub{source|suspend|purge}`], ...invitationsGate, async (c) => {
    const method = c.req.method;
    const sub = c.req.param('sub');
    const guildId = c.req.param('guildId')!;
    const auditUser = auditUserOf(c);
    const code = c.req.param('code');
    if (!isValidInviteCode(code)) {
      return send(c, { error: "Code d'invitation invalide" }, 400);
    }

    // GET /api/dashboard/guilds/:guildId/invitations/:code
    if (method === 'GET' && !sub) {
      try {
        const invite = await prisma.guildInvite.findUnique({
          where: { code },
        });
        if (!invite || invite.guildId !== guildId) {
          return send(c, { error: 'Invitation introuvable' }, 404);
        }

        // Bornée : la valeur pilote une boucle par jour plus bas.
        const days = Math.min(365, Math.max(1, Math.floor(Number((c.req.query('days') ?? null)) || 30)));

        const now = new Date();
        const startDate = new Date();
        startDate.setDate(now.getDate() - days + 1);
        startDate.setHours(0, 0, 0, 0);

        const periodJoins = await prisma.memberInvite.findMany({
          where: {
            guildId,
            inviteCode: code,
            joinedAt: { gte: startDate },
          },
        });

        const totalJoined = periodJoins.length;
        const totalLeft = periodJoins.filter((j) => j.leftAt !== null).length;
        const totalStayed = totalJoined - totalLeft;

        const countsByDate = new Map<string, number>();
        for (const join of periodJoins) {
          const dateKey = join.joinedAt.toISOString().slice(0, 10);
          countsByDate.set(dateKey, (countsByDate.get(dateKey) || 0) + 1);
        }

        const labels: string[] = [];
        const counts: number[] = [];
        for (let i = 0; i < days; i++) {
          const d = new Date(startDate);
          d.setDate(startDate.getDate() + i);
          const dateKey = d.toISOString().slice(0, 10);
          labels.push(dateKey);
          counts.push(countsByDate.get(dateKey) || 0);
        }

        const joins = await prisma.memberInvite.findMany({
          where: { guildId, inviteCode: code },
          orderBy: { joinedAt: 'desc' },
        });

        // Arrivées et départs jour par jour, sur la période et celle d'avant
        // (même longueur) : les courbes de la fiche, comparaison en pointillé.
        const dayIndex = (date: Date, from: Date) => Math.floor((date.getTime() - from.getTime()) / 86_400_000);
        const previousStart = new Date(startDate.getTime() - days * 86_400_000);
        const perDay = (dates: Array<Date | null>, from: Date) => {
          const out = new Array<number>(days).fill(0);
          for (const date of dates) {
            if (!date) continue;
            const i = dayIndex(date, from);
            if (i >= 0 && i < days) out[i] += 1;
          }
          return out;
        };
        const series = {
          departures: perDay(joins.map((j) => j.leftAt), startDate),
          previousArrivals: perDay(joins.map((j) => j.joinedAt), previousStart),
          previousDepartures: perDay(joins.map((j) => j.leftAt), previousStart),
        };

        const userIds = joins.map((j) => j.userId);
        const profiles = await prisma.memberProfile.findMany({
          where: { guildId, userId: { in: userIds } },
        });
        const profileMap = new Map(profiles.map((p) => [p.userId, p]));

        const enrichedJoins = joins.map((j) => {
          const p = profileMap.get(j.userId);
          return {
            userId: j.userId,
            userTag: p?.username || p?.userTag || `Utilisateur ${j.userId}`,
            joinedAt: j.joinedAt,
            leftAt: j.leftAt,
            avatarUrl: p?.avatarUrl || null,
            accountCreatedAt: p?.accountCreatedAt || null,
            messageCount: p?.messageCount ?? 0,
            ghostStatus: p?.ghostStatus || null,
            isBot: p?.isBot ?? false,
          };
        });

        // Blocs analytiques calculés sur tout l'historique du code, pas
        // seulement la période affichée : la rétention à 30 jours n'a pas de
        // sens si on tronque les arrivées à la fenêtre courante.
        const { getInviteInsights } = await import('../../../services/analytics/inviteDetailService.js');
        const timezone = await resolveViewTimezone((c.req.query('tz') ?? null), guildId);
        const insights = await getInviteInsights(guildId, code, joins, labels, counts, timezone);

        // Renvoie vers la fiche serveur : cette invitation est-elle celle par défaut ?
        const { resolveDefaultInvite } = await import('../../../services/analytics/serverProfileService.js');
        const defaultInvite = await resolveDefaultInvite(client, guildId).catch(() => null);
        const guild = client.guilds.cache.get(guildId);
        const serverBannerUrl = guild?.bannerURL({ size: 1024 })
          ?? guild?.discoverySplashURL({ size: 1024 })
          ?? guild?.splashURL({ size: 1024 })
          ?? null;

        return send(c, {
          invite,
          serverBannerUrl,
          defaultInvite: defaultInvite ? { ...defaultInvite, isThis: defaultInvite.code === code } : null,
          trend: {
            totalJoined,
            totalLeft,
            totalStayed,
            labels,
            counts,
            ...series,
          },
          joins: enrichedJoins,
          ...insights,
        });
      } catch (err) {
        logger.error('InvitationsAPI', `Error fetching invite details for ${code}:`, err);
        return fail(c, err, "Erreur lors de la récupération des détails de l'invitation", 'InvitationsAPI');
      }
    }

    // PUT /api/dashboard/guilds/:guildId/invitations/:code/source
    if (method === 'PUT' && sub === 'source' && true) {
      try {
        const body = await readBody<{ sourceLabel?: string | null }>(c);
        if (!body || (body.sourceLabel !== null && typeof body.sourceLabel !== 'string')) {
          return send(c, { error: 'Nom de provenance invalide' }, 400);
        }

        const sourceLabel = body.sourceLabel?.trim() || null;
        if (sourceLabel && sourceLabel.length > 60) {
          return send(c, { error: 'Le nom de provenance est limité à 60 caractères' }, 400);
        }

        const invite = await prisma.guildInvite.findUnique({ where: { code } });
        if (!invite || invite.guildId !== guildId) {
          return send(c, { error: 'Invitation introuvable' }, 404);
        }

        const updatedInvite = await prisma.guildInvite.update({
          where: { code },
          data: { sourceLabel },
        });

        await pushAudit(guildId, {
          user: auditUser,
          action: 'Provenance invitation',
          context: getGuildName(client, guildId),
          module: 'Invitations',
          eventType: 'Settings',
          details: sourceLabel
            ? `L'invitation ${code} est maintenant attribuée à la provenance « ${sourceLabel} ».`
            : `La provenance de l'invitation ${code} a été retirée.`,
          channelId: null,
        });

        return send(c, { ok: true, invite: updatedInvite });
      } catch (err) {
        logger.error('InvitationsAPI', `Error updating invite source for ${code}:`, err);
        return fail(c, err, "Erreur lors de la modification de la provenance", 'InvitationsAPI');
      }
    }

    // PUT /api/dashboard/guilds/:guildId/invitations/:code/suspend
    if (sub === 'suspend') {
      if (method === 'PUT') {
        try {
          const body = await readBody<{ suspended: boolean }>(c);
          const suspended = !!body?.suspended;

          const invite = await prisma.guildInvite.findUnique({
            where: { code },
          });
          if (!invite || invite.guildId !== guildId) {
            return send(c, { error: 'Invitation introuvable' }, 404);
          }

          const updatedInvite = await prisma.guildInvite.update({
            where: { code },
            data: { isSuspended: suspended },
          });

          await pushAudit(guildId, {
            user: auditUser,
            action: suspended ? 'Suspension invitation' : 'Restauration invitation',
            context: getGuildName(client, guildId),
            module: 'Invitations',
            eventType: 'Manuel',
            details: `L'invitation ${code} a été ${suspended ? 'suspendue' : 'restaurée'}.`,
            channelId: null,
          });

          return send(c, { ok: true, invite: updatedInvite });
        } catch (err) {
          logger.error('InvitationsAPI', `Error toggling invite suspension for ${code}:`, err);
          return fail(c, err, "Erreur lors de la modification de l'invitation", 'InvitationsAPI');
        }
      }
    }

    // DELETE /api/dashboard/guilds/:guildId/invitations/:code
    if (method === 'DELETE' && !sub) {
      try {
        const invite = await prisma.guildInvite.findUnique({
          where: { code },
        });
        if (!invite || invite.guildId !== guildId) {
          return send(c, { error: 'Invitation introuvable' }, 404);
        }

        const updatedInvite = await prisma.guildInvite.update({
          where: { code },
          data: { isDeleted: true },
        });

        const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
        if (discordGuild) {
          const discordInvites = await discordGuild.invites.fetch().catch(() => null);
          const discordInvite = discordInvites?.get(code);
          if (discordInvite) {
            await discordInvite.delete('Supprimée via le dashboard Kotbo').catch(() => null);
          }
        }

        await pushAudit(guildId, {
          user: auditUser,
          action: 'Suppression invitation',
          context: getGuildName(client, guildId),
          module: 'Invitations',
          eventType: 'Manuel',
          details: `L'invitation ${code} a été marquée comme supprimée.`,
          channelId: null,
        });

        return send(c, { ok: true, invite: updatedInvite });
      } catch (err) {
        logger.error('InvitationsAPI', `Error deleting invite ${code}:`, err);
        return fail(c, err, "Erreur lors de la suppression de l'invitation", 'InvitationsAPI');
      }
    }

    // POST /api/dashboard/guilds/:guildId/invitations/:code/purge
    if (sub === 'purge') {
      if (method === 'POST') {
        try {
          const invite = await prisma.guildInvite.findUnique({
            where: { code },
          });
          if (!invite || invite.guildId !== guildId) {
            return send(c, { error: 'Invitation introuvable' }, 404);
          }

          const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
          if (!discordGuild) {
            return send(c, { error: 'Serveur Discord introuvable' }, 404);
          }

          const activeJoins = await prisma.memberInvite.findMany({
            where: {
              guildId,
              inviteCode: code,
              leftAt: null,
            },
          });

          const { purgedCount, failedCount } = await kickJoinedMembers(
            discordGuild,
            activeJoins,
            `Purge de l'invitation ${code} par ${auditUser}`,
          );

          await pushAudit(guildId, {
            user: auditUser,
            action: 'Purge invitation',
            context: getGuildName(client, guildId),
            module: 'Invitations',
            eventType: 'Manuel',
            details: `Purge de l'invitation ${code} : ${purgedCount} membre(s) exclu(s)${failedCount > 0 ? `, ${failedCount} échec(s)` : ''}.`,
            channelId: null,
          });

          return send(c, { ok: true, purgedCount, failedCount });
        } catch (err) {
          logger.error('InvitationsAPI', `Error purging invite ${code}:`, err);
          return fail(c, err, "Erreur lors de la purge de l'invitation", 'InvitationsAPI');
        }
      }
    }
    return send(c, { error: 'Route introuvable' }, 404);
  });

  return router;
}


/**
 * Expulse un à un (API limitée en débit) les membres arrivés par `joins`, puis
 * marque partis d'un seul UPDATE ceux qui sont réellement sortis : expulsés, ou
 * déjà absents. Un membre épargné ou dont l'expulsion échoue reste présent, il
 * n'est ni compté ni marqué.
 */
async function kickJoinedMembers(
  guild: Guild,
  joins: Array<{ id: string; userId: string }>,
  reason: string,
  spare: (member: GuildMember) => boolean = () => false,
): Promise<{ purgedCount: number; failedCount: number }> {
  const now = new Date();
  const leftJoinIds: string[] = [];
  let purgedCount = 0;
  let failedCount = 0;
  for (const join of joins) {
    // Seul « Unknown Member » prouve un départ : une panne ou un délai dépassé
    // laisse le membre en place, compté en échec.
    const member = await guild.members.fetch(join.userId).catch((e: unknown) => {
      if (e instanceof DiscordAPIError && e.code === RESTJSONErrorCodes.UnknownMember) return null;
      logger.warn('InvitationsAPI', `Failed to fetch member ${join.userId}:`, e);
      return undefined;
    });
    if (member === undefined) {
      failedCount++;
      continue;
    }
    if (member) {
      if (spare(member)) continue;
      const kicked = await member.kick(reason).then(() => true, (e) => {
        logger.warn('InvitationsAPI', `Failed to kick member ${join.userId}:`, e);
        return false;
      });
      if (!kicked) {
        failedCount++;
        continue;
      }
      purgedCount++;
    }
    leftJoinIds.push(join.id);
  }
  if (leftJoinIds.length > 0) {
    await prisma.memberInvite.updateMany({ where: { id: { in: leftJoinIds } }, data: { leftAt: now } });
  }
  return { purgedCount, failedCount };
}

function detectionEvidencePayload(
  evidence: DetectionEvidence | null,
  altProfileByUserId: Map<string, { username: string | null; avatarUrl: string | null }>,
  discordMembers: Map<string, GuildMember>,
) {
  const suspectedAlts = (evidence?.suspectedAlts ?? []).slice(0, 5).map((altId) => {
    const altProfile = altProfileByUserId.get(altId) ?? null;
    const altDiscord = discordMembers.get(altId);
    return {
      userId: altId,
      username: altProfile?.username ?? altDiscord?.user?.username ?? null,
      avatarUrl: altProfile?.avatarUrl ?? resolveMemberAvatarUrl(altDiscord, 64),
    };
  });
  return {
    suspectedAlts,
    evidence: evidence ? {
      reasons: evidence.reasons.map(r => ({ type: r.type, label: r.label, score: r.score, matchedUserId: r.matchedUserId, detail: r.detail })),
      totalScore: evidence.totalScore,
    } : null,
  };
}

function isValidSnowflake(id: string): boolean {
  return /^\d{17,20}$/.test(id);
}

function isValidInviteCode(code: string): boolean {
  return /^[a-zA-Z0-9_-]{2,20}$/.test(code);
}
