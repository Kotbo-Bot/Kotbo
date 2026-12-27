/** Routes dashboard du module `tickets`. */
import { registerGithubRoutes } from './ticketGithubRoutes.js';
import { registerAiKeyRoutes } from './ticketAiKeyRoutes.js';
import { registerTranscriptStorageRoutes } from './ticketTranscriptStorageRoutes.js';
import { parseKbArticleInput } from '../../../../services/features/ticketKbService.js';
import { sanitizeSupportHours, slotsFromAvailability } from '../../../../services/features/ticketSupportHours.js';
import { UserFacingError } from '../../../../utils/userFacingError.js';
import { normalizeApprovalsRequired } from '../../../../services/features/ticketHelpdesk.js';
import { listTicketPanelTypes, publishTicketLifecycle } from '../../../../services/features/ticketService.js';
import { Hono, type Context } from 'hono';
import { validateSiteSlug } from '@kotbo/shared';
import { createMiddleware } from 'hono/factory';
import type { Client } from 'discord.js';
import { randomBytes } from 'node:crypto';
import { cache } from '../../../../utils/cache.js';
import prisma from '../../../../utils/db.js';
import { errorMessage, errorStack } from '../../../../utils/errors.js';
import { resolveGuildLocale } from '../../../../utils/i18n.js';
import { logger } from '../../../../utils/logger.js';
import * as m from '../../../../lib/paraglide/messages.js';
import { broadcastDashboardStateChange, getDashboardUrl, getGuildName, pushAudit, resolveMemberFeatureAccess, type FeatureAccessMap } from '../../../shared.js';
import { type ProvisionedEntry, acquireProvisionLock, missingProvisionPermissions, provisionCooldown, provisionCooldownMessage, releaseProvisionLock, startProvisionCooldown } from '../../../../services/core/channelProvisioningService.js';
import { Prisma } from '@prisma/client';
import { EmbedBuilder, PermissionFlagsBits, TextChannel } from 'discord.js';
import { STORED_TRANSCRIPT_SELECT, transcriptConversation } from '../../../../services/features/transcriptReader.js';
import { CONTENT_SEARCH_MIN, CONTENT_SEARCH_SCAN_LIMIT, findHits, likePattern, type TranscriptHits } from '../../../../services/features/transcriptSearch.js';
import { sanitizeTicketType, roleIdList, limitedText } from '../../../../services/features/ticketTypeInput.js';
import { addExternalMessage, buildConversation, type DiscordConversation } from '../../../../services/features/transcriptData.js';
import { clampCommentTimeout } from '../../../../services/features/ticketSatisfactionService.js';
import { INBOX_VIEWS, computeSla, normalizeView, viewWhere, waitingOn, type SlaConfig } from '../../../../services/features/ticketHelpdesk.js';
import { noticeSeconds } from '../../../../services/features/ticketRecordingNotice.js';
import { getStaffSignature, parseMacroInput, SIGNATURE_MAX_LENGTH } from '../../../../services/features/ticketMacroService.js';

import { auditUserOf, fail, guildRoute, readBody, send } from '../../../hono/dashboard/kit.js';
import { publicErrorMessage } from '../../../../utils/publicError.js';

/**
 * Configuration tickets lue par le dashboard. Partagee entre `GET /tickets` et
 * `GET /tickets/config` : la page recharge sa config depuis la liste, et une
 * colonne oubliee ici revient a `undefined`, s'affiche a sa valeur par defaut
 * et ecrase la base au prochain enregistrement.
 */
/** Le secret du relais e-mail ne sert qu'à qui peut modifier la configuration. */
function visibleTicketConfig<T extends { ticketInboundEmailSecret?: string | null }>(config: T | null, level: string) {
  if (!config) return {};
  return level === 'admin' ? config : { ...config, ticketInboundEmailSecret: null };
}

/** Un e-mail entrant sans secret serait ouvert à tous : on en garde un, ou on en génère un. */
async function inboundSecretFallback(guildId: string): Promise<string> {
  const g = await prisma.guild.findUnique({ where: { id: guildId }, select: { ticketInboundEmailSecret: true } });
  return g?.ticketInboundEmailSecret || `ies_${randomBytes(24).toString('hex')}`;
}

/** Profils d'equipe pour repondre aux tickets (« Pole Communication » + avatar). */
const MAX_REPLY_PROFILES = 10;
type ReplyProfile = { id: string; name: string; avatarUrl: string | null };
const replyProfileList = (value: unknown): ReplyProfile[] => (Array.isArray(value) ? value : [])
  .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
  .map((item) => ({
    id: typeof item.id === 'string' && /^[\w-]{1,40}$/.test(item.id) ? item.id : randomBytes(6).toString('hex'),
    // Discord refuse « discord » et « clyde » dans un pseudo de webhook : l'envoi retomberait sur le bot.
    name: limitedText(item.name, 80) ?? '',
    avatarUrl: typeof item.avatarUrl === 'string' && /^https:\/\/\S+$/.test(item.avatarUrl.trim()) ? item.avatarUrl.trim().slice(0, 500) : null,
  }))
  .filter((profile) => profile.name)
  .slice(0, MAX_REPLY_PROFILES);

const TICKET_CONFIG_SELECT = {
  ticketReplyProfiles: true,
  ticketRecordingNoticeEnabled: true,
  ticketRecordingNoticeSeconds: true,
  ticketRecordingNoticeText: true,
  ticketSlaFirstResponseMinutes: true,
  ticketSlaResolutionHours: true,
  ticketSlaAlertsEnabled: true,
  ticketSlaEscalatePriority: true,
  ticketCategoryId: true,
  ticketLogChannelId: true,
  ticketStaffRoleId: true,
  ticketStaffRoleIds: true,
  ticketSupervisorRoleIds: true,
  ticketPingRoleIds: true,
  ticketChannelId: true,
  ticketEmbedTitle: true,
  ticketEmbedDesc: true,
  ticketEmbedButtonText: true,
  ticketEmbedColor: true,
  ticketEmbedType: true,
  ticketMode: true,
  ticketDmRelayChannelId: true,
  ticketTypes: true,
  ticketFormEnabled: true,
  ticketFormCustomFields: true,
  ticketEmbedThumbnail: true,
  ticketEmbedImage: true,
  ticketEmbedFooter: true,
  ticketEmbedAuthorName: true,
  ticketEmbedAuthorIcon: true,
  ticketWelcomeTitle: true,
  ticketWelcomeDesc: true,
  ticketWelcomeColor: true,
  ticketWelcomeThumbnail: true,
  ticketWelcomeImage: true,
  ticketWelcomeFooter: true,
  ticketAllowOverclaim: true,
  ticketOverclaimPermission: true,
  ticketAutoClaimOnReply: true,
  ticketAutoAssignEnabled: true,
  ticketInactivityEnabled: true,
  ticketInactivityHours: true,
  ticketInactivityMessage: true,
  ticketInactivityCloseEnabled: true,
  ticketInactivityCloseHours: true,
  ticketSupportHours: true,
  ticketOutOfHoursMode: true,
  ticketOutOfHoursMessage: true,
  ticketAiEnabled: true,
  ticketAiAutoReplyEnabled: true,
  ticketKbSuggestEnabled: true,
  ticketStaffReminderEnabled: true,
  ticketStaffReminderMinutes: true,
  ticketStaffReminderTarget: true,
  ticketStaffReminderChannelId: true,
  ticketSatisfactionCommentEnabled: true,
  ticketSatisfactionCommentQuestion: true,
  ticketSatisfactionCommentTimeout: true,
  ticketSatisfactionLogChannelId: true,
  ticketSatisfactionLogAnonymous: true,
  ticketLockUntilClaim: true,
  ticketApprovalEnabled: true,
  ticketApprovalChannelId: true,
  ticketApprovalsRequired: true,
  ticketArchiveCategoryId: true,
  ticketArchiveKeepOpenerView: true,
  ticketTranscriptEnd: true,
  ticketTranscriptSkipClosed: true,
  ticketTranscriptDmOpener: true,
  ticketTranscriptDmStaff: true,
  ticketHistoryPanelEnabled: true,
  ticketPanelShowTypes: true,
  ticketSelfReopenEnabled: true,
  ticketSelfDeleteEnabled: true,
  ticketQuotaOpenEnabled: true,
  ticketQuotaOpenMax: true,
  ticketQuotaCooldownEnabled: true,
  ticketQuotaCooldownMinutes: true,
  ticketQuotaPeriodEnabled: true,
  ticketQuotaPeriodMax: true,
  ticketQuotaPeriodHours: true,
  ticketQuotaStaffLoadMode: true,
  ticketQuotaStaffLoadMax: true,
  ticketQuotaStaffLoadBypassRoleIds: true,
  ticketQuotaReopenEnabled: true,
  ticketQuotaReopenMax: true,
  ticketWebFormEnabled: true,
  ticketWebSlug: true,
  ticketInboundEmailEnabled: true,
  ticketInboundEmailAddress: true,
  ticketInboundEmailSecret: true,
} satisfies Prisma.GuildSelect;

/** Objectif de service : entier strictement positif et borne, ou `null` pour « aucun ». */
function slaTarget(value: unknown, max: number): number | null {
  if (value === null || value === '' || value === undefined) return null;
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : null;
}

/**
 * Garde des routes Tickets, partagée avec le centre de support : réservé au
 * staff, et à qui le rôle ouvre la section.
 */
/** Discord refuse au-delà de 2 000 caractères ; l'en-tête ajouté en prend une part. */
const TICKET_DASHBOARD_MESSAGE_MAX = 1800;

export function ticketsGate(client: Client) {
  const ticketAccess = createMiddleware<{ Variables: { ticketFeatureAccess: FeatureAccessMap } }>(async (c, next) => {
    const access = c.var.effectiveAccess;
    const isStaff = access.level === 'admin' || access.level === 'moderator';
    if (!isStaff) return send(c, { error: 'Accès refusé. Réservé au staff.' }, 403);

    // Masquer la section dans la navigation ne suffit pas : sans ce controle,
    // l'URL et l'API continuent de servir les tickets et leurs transcripts a
    // un staff a qui le role interdit la page.
    const featureAccess = await resolveMemberFeatureAccess(client, c.req.param('guildId')!, access, c.var.dashboardUser.userId);
    if (!featureAccess.tickets?.canView) {
      return send(c, { error: 'Accès refusé. Votre rôle ne donne pas accès aux tickets.' }, 403);
    }
    c.set('ticketFeatureAccess', featureAccess);
    await next();
  });
  return [...guildRoute(client), ticketAccess] as const;
}

export function createTicketsRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId';
  const gate = ticketsGate(client);

  const helpers = (c: Context) => ({
    // Voir n'est pas effacer : sans ce controle, tout staff a qui la section
    // est ouverte pouvait supprimer une macro ou vider la liste noire.
    canDeleteTickets: () => !!c.var.ticketFeatureAccess.tickets?.canDelete,
  });

  // GET|PUT /api/dashboard/guilds/:guildId/tickets/signature : celle du staff connecte.
  // Déclarée avant `/tickets/:ticketId`, qui la prendrait pour un identifiant.
  router.on(['GET', 'PUT'], `${base}/tickets/signature`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    const userId = c.var.dashboardUser.userId;
    try {
      if (c.req.method === 'PUT') {
        const body = (await readBody<{ content?: unknown; sendAsMe?: unknown }>(c)) ?? {};
        const content = typeof body.content === 'string' ? body.content.trim().slice(0, SIGNATURE_MAX_LENGTH) : '';
        const sendAsMe = body.sendAsMe === true;
        await prisma.ticketStaffSignature.upsert({
          where: { guildId_userId: { guildId, userId } },
          create: { guildId, userId, content, sendAsMe },
          update: { content, sendAsMe },
        });
      }
      const signature = await getStaffSignature(guildId, userId);
      return send(c, { content: signature.content ?? '', sendAsMe: signature.sendAsMe });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error on ticket signature: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de l’enregistrement de la signature' }, 500);
    }
  });



  router.get(`${base}/tickets/config`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const guildConfig = await prisma.guild.findUnique({
        where: { id: guildId },
        select: TICKET_CONFIG_SELECT,
      });
      return send(c, visibleTicketConfig(guildConfig, c.var.effectiveAccess.level));
    } catch (err) {
      logger.error('TicketsAPI', 'Error getting ticket config:', err);
      return fail(c, err, 'Erreur configuration', 'TicketsAPI');
    }
  });

  // Proposition seulement : rien n'est enregistré avant que l'administrateur ne sauvegarde.
  router.get(`${base}/tickets/support-hours-auto`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    if (c.var.effectiveAccess.level !== 'admin') {
      return send(c, { error: 'Seuls les administrateurs peuvent modifier la configuration.' }, 403);
    }
    try {
      const [guild, staff, availabilities] = await Promise.all([
        prisma.guild.findUnique({ where: { id: guildId }, select: { timezone: true } }),
        prisma.staffMember.findMany({ where: { guildId }, select: { userId: true } }),
        prisma.staffAvailability.findMany({ where: { guildId }, select: { userId: true, cells: true } }),
      ]);
      // Un ancien membre du staff garde sa ligne de disponibilités : elle ne compte plus.
      const current = new Set(staff.map((s) => s.userId));
      const cells = availabilities.filter((a) => current.has(a.userId)).map((a) => a.cells);
      return send(c, { slots: slotsFromAvailability(cells, String(guild?.timezone ?? '')) });
    } catch (err) {
      logger.error('TicketsAPI', 'Error computing support hours:', err);
      return fail(c, err, 'Erreur configuration', 'TicketsAPI');
    }
  });

  router.get(`${base}/tickets/transcripts`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const q = (c.req.query('q') ?? null)?.trim() || '';
      const from = (c.req.query('from') ?? null);
      const to = (c.req.query('to') ?? null);
      const limit = Math.min(Math.max(parseInt((c.req.query('limit') ?? null) || '50', 10) || 50, 1), 200);
      const offset = Math.max(parseInt((c.req.query('offset') ?? null) || '0', 10) || 0, 0);
      const includeTotal = (c.req.query('includeTotal') ?? null) !== 'false';

      // Au-delà du nom du salon : les messages des transcriptions JSON récentes. La base
      // présélectionne, `findHits` confirme qu'un message contient bien le mot.
      const hitsById = new Map<string, TranscriptHits>();
      if (q.length >= CONTENT_SEARCH_MIN) {
        const candidates = await prisma.$queryRaw<Array<{ id: string }>>`
          SELECT t."id" FROM "transcripts" t
           WHERE t."id" IN (
             SELECT "id" FROM "transcripts"
              WHERE "guildId" = ${guildId}
              ORDER BY "createdAt" DESC LIMIT ${CONTENT_SEARCH_SCAN_LIMIT}
           ) AND (
             (t."format" = 'json' AND t."data"::text ILIKE ${likePattern(q)})
             OR (t."format" = 'html' AND t."html" ILIKE ${likePattern(q)})
           )`;
        if (candidates.length > 0) {
          const rows = await prisma.transcript.findMany({ where: { id: { in: candidates.map((r) => r.id) } }, select: { id: true, ...STORED_TRANSCRIPT_SELECT } });
          for (const row of rows) {
            // Les historiques (HTML) repassent par la lecture commune : mêmes extraits que le JSON.
            const hits = findHits(transcriptConversation(row, new Date().toISOString()), q);
            if (hits) hitsById.set(row.id, hits);
          }
        }
      }

      const where: Record<string, unknown> = { guildId };
      if (q) {
        where.OR = [
          { channelName: { contains: q, mode: 'insensitive' } },
          { channelId: { contains: q } },
          { id: { contains: q } },
          ...(hitsById.size > 0 ? [{ id: { in: [...hitsById.keys()] } }] : []),
        ];
      }
      if (from || to) {
        const createdAt: Record<string, Date> = {};
        if (from) { const d = new Date(from); if (!isNaN(d.getTime())) createdAt.gte = d; }
        if (to) { const d = new Date(to); if (!isNaN(d.getTime())) createdAt.lte = d; }
        if (Object.keys(createdAt).length > 0) where.createdAt = createdAt;
      }

      const [transcripts, total] = await Promise.all([
        prisma.transcript.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip: offset,
          take: limit,
          select: {
            id: true,
            guildId: true,
            channelId: true,
            channelName: true,
            startMessageId: true,
            endMessageId: true,
            startTime: true,
            endTime: true,
            createdAt: true
          }
        }),
        includeTotal ? prisma.transcript.count({ where }) : Promise.resolve(null),
      ]);
      return send(c, { transcripts: transcripts.map((t) => ({ ...t, hits: hitsById.get(t.id) ?? null })), total, limit, offset });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error listing transcripts: ${(err as Error).message}`);
      return send(c, { error: 'Erreur lors de la récupération des transcriptions' }, 500);
    }
  });

  // Lecture d'une transcription (lecteur de l'onglet), quel que soit son format.
  router.get(`${base}/tickets/transcripts/:transcriptId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const transcriptId = c.req.param('transcriptId');
    if (!/^[a-zA-Z0-9_-]+$/.test(transcriptId)) return send(c, { error: 'ID de transcription invalide' }, 400);
    try {
      const transcript = await prisma.transcript.findFirst({
        where: { id: transcriptId, guildId },
        select: { ...STORED_TRANSCRIPT_SELECT, id: true, channelName: true, startTime: true, endTime: true, createdAt: true },
      });
      if (!transcript) return send(c, { error: 'Transcription introuvable' }, 404);
      const conversation = transcriptConversation(transcript, (transcript.endTime ?? transcript.createdAt).toISOString());
      return send(c, {
        transcript: { id: transcript.id, channelName: transcript.channelName, startTime: transcript.startTime, endTime: transcript.endTime, createdAt: transcript.createdAt },
        conversation,
      });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error reading transcript ${transcriptId}: ${(err as Error).message}`);
      return send(c, { error: 'Erreur lors de la lecture de la transcription' }, 500);
    }
  });

  router.delete(`${base}/tickets/transcripts/:transcriptId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const access = c.var.effectiveAccess;
    if (access.level !== 'admin') {
      return send(c, { error: 'Seuls les administrateurs peuvent supprimer des transcriptions.' }, 403);
    }
    const transcriptId = c.req.param('transcriptId');
    if (!/^[a-zA-Z0-9_-]+$/.test(transcriptId)) {
      return send(c, { error: 'ID de transcription invalide' }, 400);
    }
    try {
      const transcript = await prisma.transcript.findUnique({
        where: { id: transcriptId },
        select: { id: true, guildId: true },
      });
      if (!transcript || transcript.guildId !== guildId) {
        return send(c, { error: 'Transcription introuvable' }, 404);
      }
      await prisma.transcript.delete({ where: { id: transcriptId } });
      return send(c, { ok: true });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error deleting transcript: ${(err as Error).message}`);
      return send(c, { error: 'Erreur lors de la suppression de la transcription' }, 500);
    }
  });

  router.patch(`${base}/tickets/config`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const access = c.var.effectiveAccess;
    if (access.level !== 'admin') {
      return send(c, { error: 'Seuls les administrateurs peuvent modifier la configuration.' }, 403);
    }

    // La réponse automatique ne s'allume qu'avec la clé du serveur : sans elle, les appels seraient payés par Kotbo.
    const hasAiKey = !!(await prisma.guild.findUnique({ where: { id: guildId }, select: { ticketAiApiKeyEnc: true } }))?.ticketAiApiKeyEnc;

    interface TicketConfigInput {
      ticketWebFormEnabled?: boolean;
      ticketWebSlug?: unknown;
      ticketInboundEmailEnabled?: boolean;
      ticketInboundEmailAddress?: string | null;
      ticketInboundEmailSecret?: string | null;
      ticketCategoryId?: string | null;
      ticketLogChannelId?: string | null;
      ticketStaffRoleId?: string | null;
      ticketStaffRoleIds?: unknown;
      ticketSupervisorRoleIds?: unknown;
      ticketPingRoleIds?: unknown;
      ticketChannelId?: string | null;
      ticketEmbedTitle?: string | null;
      ticketEmbedDesc?: string | null;
      ticketEmbedButtonText?: string | null;
      ticketEmbedColor?: string | null;
      ticketEmbedType?: string | null;
      ticketMode?: string | null;
      ticketDmRelayChannelId?: string | null;
      ticketFormEnabled?: boolean | null;
      ticketFormCustomFields?: Record<string, unknown> | unknown[] | null;
      ticketEmbedThumbnail?: string | null;
      ticketEmbedImage?: string | null;
      ticketEmbedFooter?: string | null;
      ticketEmbedAuthorName?: string | null;
      ticketEmbedAuthorIcon?: string | null;
      ticketWelcomeTitle?: string | null;
      ticketWelcomeDesc?: string | null;
      ticketWelcomeColor?: string | null;
      ticketWelcomeThumbnail?: string | null;
      ticketWelcomeImage?: string | null;
      ticketWelcomeFooter?: string | null;
      /** Types de tickets proposes a l'ouverture, valides plus bas champ par champ. */
      ticketTypes?: unknown;
      ticketReplyProfiles?: unknown;
      ticketAllowOverclaim?: unknown;
      ticketInactivityEnabled?: unknown;
      ticketInactivityHours?: unknown;
      ticketInactivityMessage?: unknown;
      ticketInactivityCloseEnabled?: unknown;
      ticketInactivityCloseHours?: unknown;
      ticketSupportHours?: unknown;
      ticketOutOfHoursMode?: unknown;
      ticketOutOfHoursMessage?: unknown;
      ticketAiEnabled?: unknown;
      ticketAiAutoReplyEnabled?: unknown;
      ticketKbSuggestEnabled?: unknown;
      ticketStaffReminderEnabled?: unknown;
      ticketStaffReminderMinutes?: unknown;
      ticketStaffReminderTarget?: unknown;
      ticketStaffReminderChannelId?: string | null;
      ticketSatisfactionCommentEnabled?: unknown;
      ticketSatisfactionCommentQuestion?: unknown;
      ticketSatisfactionCommentTimeout?: unknown;
      ticketSatisfactionLogChannelId?: string | null;
      ticketSatisfactionLogAnonymous?: unknown;
      ticketOverclaimPermission?: unknown;
      ticketAutoClaimOnReply?: unknown;
      ticketAutoAssignEnabled?: unknown;
      ticketLockUntilClaim?: unknown;
      ticketApprovalEnabled?: unknown;
      ticketApprovalChannelId?: string | null;
      ticketApprovalsRequired?: unknown;
      ticketArchiveCategoryId?: string | null;
      ticketArchiveKeepOpenerView?: unknown;
      ticketTranscriptEnd?: unknown;
      ticketTranscriptSkipClosed?: unknown;
      ticketTranscriptDmOpener?: unknown;
      ticketTranscriptDmStaff?: unknown;
      ticketHistoryPanelEnabled?: unknown;
      ticketPanelShowTypes?: unknown;
      ticketSelfReopenEnabled?: unknown;
      ticketSelfDeleteEnabled?: unknown;
      ticketQuotaOpenEnabled?: unknown;
      ticketQuotaOpenMax?: unknown;
      ticketQuotaCooldownEnabled?: unknown;
      ticketQuotaCooldownMinutes?: unknown;
      ticketQuotaPeriodEnabled?: unknown;
      ticketQuotaPeriodMax?: unknown;
      ticketQuotaPeriodHours?: unknown;
      ticketQuotaStaffLoadMode?: unknown;
      ticketQuotaStaffLoadMax?: unknown;
      ticketQuotaStaffLoadBypassRoleIds?: unknown;
      ticketQuotaReopenEnabled?: unknown;
      ticketQuotaReopenMax?: unknown;
      ticketSlaFirstResponseMinutes?: unknown;
      ticketSlaResolutionHours?: unknown;
      ticketSlaAlertsEnabled?: unknown;
      ticketSlaEscalatePriority?: unknown;
      ticketRecordingNoticeEnabled?: unknown;
      ticketRecordingNoticeSeconds?: unknown;
      ticketRecordingNoticeText?: unknown;
    }

    /**
     * Borne un quota numerique. Le plancher est a 1 : un quota a 0 fermerait
     * la fonction en silence, ce qui se regle en decochant l'interrupteur.
     */
    const quotaNumber = (value: unknown, fallback: number, max: number): number => {
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) return fallback;
      return Math.min(max, Math.max(1, Math.floor(parsed)));
    };

    try {
      const body = (await readBody<TicketConfigInput>(c)) ?? {};
      const webSlug = typeof body.ticketWebSlug === 'string' ? body.ticketWebSlug.trim().toLowerCase() : '';
      if (webSlug && validateSiteSlug(webSlug) !== null) {
        return send(c, { error: 'Lien personnalisé invalide : 3 à 40 caractères (lettres sans accent, chiffres, tirets), pas uniquement des chiffres, hors noms réservés.' }, 400);
      }
      // La contrainte unique reste le filet en cas de course entre deux serveurs.
      if (webSlug && await prisma.guild.findFirst({ where: { ticketWebSlug: webSlug, id: { not: guildId } }, select: { id: true } })) {
        return send(c, { error: 'Ce lien personnalisé est déjà pris par un autre serveur.' }, 409);
      }

      const updated = await prisma.guild.update({
        where: { id: guildId },
        data: {
          ...('ticketWebSlug' in body ? { ticketWebSlug: webSlug || null } : {}),
          ticketCategoryId: body.ticketCategoryId || null,
          ticketLogChannelId: body.ticketLogChannelId || null,
          ticketStaffRoleId: body.ticketStaffRoleId || null,
          // Absents d'un enregistrement partiel (mise en route) : conservés.
          ...(body.ticketStaffRoleIds !== undefined ? { ticketStaffRoleIds: roleIdList(body.ticketStaffRoleIds) } : {}),
          ...(body.ticketSupervisorRoleIds !== undefined ? { ticketSupervisorRoleIds: roleIdList(body.ticketSupervisorRoleIds) } : {}),
          ...(body.ticketPingRoleIds !== undefined ? { ticketPingRoleIds: roleIdList(body.ticketPingRoleIds) } : {}),
          ticketChannelId: body.ticketChannelId || null,
          // Un champ vide est conserve tel quel : c'est ainsi que le bot sait
          // qu'il doit composer le texte par defaut dans la langue du serveur.
          // Y reecrire un texte francais le figerait a chaque enregistrement.
          ticketEmbedTitle: body.ticketEmbedTitle ?? '',
          ticketEmbedDesc: body.ticketEmbedDesc ?? '',
          ticketEmbedButtonText: body.ticketEmbedButtonText ?? '',
          ticketEmbedColor: body.ticketEmbedColor || '#5865F2',
          ticketEmbedType: body.ticketEmbedType === 'DROPDOWN' ? 'DROPDOWN' : 'BUTTONS',
          ticketMode: body.ticketMode === 'DM' || body.ticketMode === 'THREAD' ? body.ticketMode : 'CHANNEL',
          ticketDmRelayChannelId: body.ticketDmRelayChannelId || null,
          ticketFormEnabled: body.ticketFormEnabled ?? true,
          ticketFormCustomFields: (body.ticketFormCustomFields ?? null) as Prisma.InputJsonValue,
          ticketEmbedThumbnail: body.ticketEmbedThumbnail || null,
          ticketEmbedImage: body.ticketEmbedImage || null,
          ticketEmbedFooter: body.ticketEmbedFooter || null,
          ticketEmbedAuthorName: body.ticketEmbedAuthorName || null,
          ticketEmbedAuthorIcon: body.ticketEmbedAuthorIcon || null,
          ticketWelcomeTitle: body.ticketWelcomeTitle ?? '',
          ticketWelcomeDesc: body.ticketWelcomeDesc ?? '',
          ticketWelcomeColor: body.ticketWelcomeColor || "#5865F2",
          ticketWelcomeThumbnail: body.ticketWelcomeThumbnail || null,
          ticketWelcomeImage: body.ticketWelcomeImage || null,
          ticketWelcomeFooter: body.ticketWelcomeFooter ?? '',
          ...(body.ticketTypes !== undefined
            ? {
                ticketTypes: Array.isArray(body.ticketTypes)
                  ? body.ticketTypes
                      .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
                      .map(sanitizeTicketType) as unknown as Prisma.InputJsonValue
                  : Prisma.JsonNull,
              }
            : {}),
          ...('ticketReplyProfiles' in body
            ? { ticketReplyProfiles: replyProfileList(body.ticketReplyProfiles) as unknown as Prisma.InputJsonValue }
            : {}),
          ticketAllowOverclaim: typeof body.ticketAllowOverclaim === 'boolean' ? body.ticketAllowOverclaim : true,
          ticketOverclaimPermission: typeof body.ticketOverclaimPermission === 'string' ? body.ticketOverclaimPermission : 'ANY',
          ticketAutoClaimOnReply: body.ticketAutoClaimOnReply === true,
          ...('ticketAutoAssignEnabled' in body ? { ticketAutoAssignEnabled: body.ticketAutoAssignEnabled === true } : {}),
          ticketInactivityEnabled: typeof body.ticketInactivityEnabled === 'boolean' ? body.ticketInactivityEnabled : false,
          ticketInactivityHours: body.ticketInactivityHours !== undefined ? Number(body.ticketInactivityHours) : 24,
          ticketInactivityMessage: body.ticketInactivityMessage !== undefined ? String(body.ticketInactivityMessage) : '',
          ...('ticketInactivityCloseEnabled' in body ? { ticketInactivityCloseEnabled: body.ticketInactivityCloseEnabled === true } : {}),
          ...('ticketKbSuggestEnabled' in body ? { ticketKbSuggestEnabled: body.ticketKbSuggestEnabled === true } : {}),
          ...('ticketAiAutoReplyEnabled' in body ? { ticketAiAutoReplyEnabled: body.ticketAiAutoReplyEnabled === true && hasAiKey } : {}),
          ...('ticketAiEnabled' in body ? { ticketAiEnabled: body.ticketAiEnabled === true } : {}),
          ...('ticketSupportHours' in body
            ? { ticketSupportHours: (sanitizeSupportHours(body.ticketSupportHours) as unknown as Prisma.InputJsonValue) ?? Prisma.JsonNull }
            : {}),
          ...('ticketOutOfHoursMode' in body ? { ticketOutOfHoursMode: body.ticketOutOfHoursMode === 'BLOCK' ? 'BLOCK' : 'NOTICE' } : {}),
          ...('ticketOutOfHoursMessage' in body ? { ticketOutOfHoursMessage: String(body.ticketOutOfHoursMessage ?? '').trim().slice(0, 1000) } : {}),
          ...('ticketInactivityCloseHours' in body ? { ticketInactivityCloseHours: quotaNumber(body.ticketInactivityCloseHours, 24, 168) } : {}),
          ...('ticketStaffReminderEnabled' in body ? { ticketStaffReminderEnabled: body.ticketStaffReminderEnabled === true } : {}),
          ...('ticketStaffReminderMinutes' in body ? { ticketStaffReminderMinutes: quotaNumber(body.ticketStaffReminderMinutes, 60, 7 * 24 * 60) } : {}),
          ...('ticketStaffReminderTarget' in body
            ? { ticketStaffReminderTarget: ['TICKET', 'DASHBOARD', 'CHANNEL'].includes(String(body.ticketStaffReminderTarget)) ? String(body.ticketStaffReminderTarget) : 'TICKET' }
            : {}),
          // Identifiant Discord seulement : le salon peut être sur un autre serveur (celui du staff).
          ...('ticketStaffReminderChannelId' in body
            ? { ticketStaffReminderChannelId: /^\d{15,25}$/.test(String(body.ticketStaffReminderChannelId ?? '')) ? String(body.ticketStaffReminderChannelId) : null }
            : {}),
          ticketSatisfactionCommentEnabled: typeof body.ticketSatisfactionCommentEnabled === 'boolean' ? body.ticketSatisfactionCommentEnabled : true,
          // Vide = le bot pose sa question par defaut, comme pour les textes d'embed.
          ticketSatisfactionCommentQuestion: typeof body.ticketSatisfactionCommentQuestion === 'string' ? body.ticketSatisfactionCommentQuestion.trim().slice(0, 200) : '',
          ticketSatisfactionCommentTimeout: clampCommentTimeout(body.ticketSatisfactionCommentTimeout),
          ticketSatisfactionLogChannelId: body.ticketSatisfactionLogChannelId || null,
          ticketSatisfactionLogAnonymous: body.ticketSatisfactionLogAnonymous === true,
          ticketLockUntilClaim: body.ticketLockUntilClaim === true,
          ticketApprovalEnabled: body.ticketApprovalEnabled === true,
          ticketApprovalChannelId: body.ticketApprovalChannelId || null,
          ...('ticketApprovalsRequired' in body ? { ticketApprovalsRequired: normalizeApprovalsRequired(body.ticketApprovalsRequired) } : {}),
          ticketArchiveCategoryId: body.ticketArchiveCategoryId || null,
          ticketArchiveKeepOpenerView: body.ticketArchiveKeepOpenerView === true,
          // Absents d'un enregistrement partiel : conservés (les MP sont actifs par défaut).
          ...('ticketTranscriptEnd' in body ? { ticketTranscriptEnd: body.ticketTranscriptEnd === 'CLOSE' ? 'CLOSE' : 'DELETION' } : {}),
          ...('ticketTranscriptSkipClosed' in body ? { ticketTranscriptSkipClosed: body.ticketTranscriptSkipClosed === true } : {}),
          ...('ticketTranscriptDmOpener' in body ? { ticketTranscriptDmOpener: body.ticketTranscriptDmOpener !== false } : {}),
          ...('ticketTranscriptDmStaff' in body ? { ticketTranscriptDmStaff: body.ticketTranscriptDmStaff !== false } : {}),
          // Ces deux-la sont actifs par defaut : `!== false` et non `=== true`,
          // pour qu'un formulaire qui ne les renvoie pas ne les eteigne pas.
          ticketHistoryPanelEnabled: body.ticketHistoryPanelEnabled !== false,
          ticketPanelShowTypes: body.ticketPanelShowTypes !== false,
          ticketSelfReopenEnabled: body.ticketSelfReopenEnabled !== false,
          ticketSelfDeleteEnabled: body.ticketSelfDeleteEnabled === true,
          ...('ticketWebFormEnabled' in body ? { ticketWebFormEnabled: body.ticketWebFormEnabled === true } : {}),
          ...('ticketInboundEmailEnabled' in body ? { ticketInboundEmailEnabled: body.ticketInboundEmailEnabled === true } : {}),
          ...('ticketInboundEmailAddress' in body ? { ticketInboundEmailAddress: typeof body.ticketInboundEmailAddress === 'string' ? body.ticketInboundEmailAddress.trim().slice(0, 160) || null : null } : {}),
          ...('ticketInboundEmailSecret' in body || body.ticketInboundEmailEnabled === true
            ? {
                ticketInboundEmailSecret: (typeof body.ticketInboundEmailSecret === 'string' ? body.ticketInboundEmailSecret.trim().slice(0, 120) : '')
                  || (body.ticketInboundEmailEnabled === true ? await inboundSecretFallback(guildId) : null),
              }
            : {}),
          // Quotas : chaque interrupteur commande, la valeur n'est qu'un seuil.
          ticketQuotaOpenEnabled: body.ticketQuotaOpenEnabled === true,
          ticketQuotaOpenMax: quotaNumber(body.ticketQuotaOpenMax, 1, 50),
          ticketQuotaCooldownEnabled: body.ticketQuotaCooldownEnabled === true,
          ticketQuotaCooldownMinutes: quotaNumber(body.ticketQuotaCooldownMinutes, 30, 10080),
          ticketQuotaPeriodEnabled: body.ticketQuotaPeriodEnabled === true,
          ticketQuotaPeriodMax: quotaNumber(body.ticketQuotaPeriodMax, 5, 500),
          ticketQuotaPeriodHours: quotaNumber(body.ticketQuotaPeriodHours, 24, 720),
          ticketQuotaStaffLoadMode:
            body.ticketQuotaStaffLoadMode === 'WARN' || body.ticketQuotaStaffLoadMode === 'BLOCK'
              ? body.ticketQuotaStaffLoadMode
              : 'OFF',
          ticketQuotaStaffLoadMax: quotaNumber(body.ticketQuotaStaffLoadMax, 5, 200),
          ticketQuotaStaffLoadBypassRoleIds: Array.isArray(body.ticketQuotaStaffLoadBypassRoleIds)
            ? (body.ticketQuotaStaffLoadBypassRoleIds as unknown[]).filter((id): id is string => typeof id === 'string')
            : [],
          ticketQuotaReopenEnabled: body.ticketQuotaReopenEnabled === true,
          ticketQuotaReopenMax: quotaNumber(body.ticketQuotaReopenMax, 3, 50),
          // Objectifs de service : ecrits seulement s'ils sont envoyes, pour
          // qu'un ancien ecran qui ne les connait pas ne les efface pas.
          ...('ticketSlaFirstResponseMinutes' in body ? { ticketSlaFirstResponseMinutes: slaTarget(body.ticketSlaFirstResponseMinutes, 7 * 24 * 60) } : {}),
          ...('ticketSlaResolutionHours' in body ? { ticketSlaResolutionHours: slaTarget(body.ticketSlaResolutionHours, 30 * 24) } : {}),
          ...('ticketSlaAlertsEnabled' in body ? { ticketSlaAlertsEnabled: body.ticketSlaAlertsEnabled === true } : {}),
          ...('ticketSlaEscalatePriority' in body ? { ticketSlaEscalatePriority: body.ticketSlaEscalatePriority !== false } : {}),
          // Avertissement d'enregistrement : même règle, écrit seulement s'il est envoyé.
          ...(typeof body.ticketRecordingNoticeEnabled === 'boolean' ? { ticketRecordingNoticeEnabled: body.ticketRecordingNoticeEnabled } : {}),
          ...('ticketRecordingNoticeSeconds' in body ? { ticketRecordingNoticeSeconds: noticeSeconds(body.ticketRecordingNoticeSeconds) } : {}),
          ...('ticketRecordingNoticeText' in body
            ? { ticketRecordingNoticeText: typeof body.ticketRecordingNoticeText === 'string' && body.ticketRecordingNoticeText.trim() ? body.ticketRecordingNoticeText.trim().slice(0, 3000) : null }
            : {}),
        }
      });

      broadcastDashboardStateChange(guildId, 'tickets_updated');
      return send(c, { success: true, config: updated });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error updating ticket config: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la mise à jour de la configuration' }, 500);
    }
  });

  router.post(`${base}/tickets/config/send-embed`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const access = c.var.effectiveAccess;
    if (access.level !== 'admin') {
      return send(c, { error: 'Seuls les administrateurs peuvent envoyer le panel.' }, 403);
    }

    try {
      const { sendTicketSetupEmbed } = await import('../../../../services/features/ticketService.js');
      const body = (await c.req.json().catch(() => null)) as { typeId?: unknown } | null;
      await sendTicketSetupEmbed(client, guildId, typeof body?.typeId === 'string' ? body.typeId : undefined);
      return send(c, { success: true });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error sending ticket setup embed: ${errorMessage(err)}`);
      return send(c, { error: publicErrorMessage(err, "Erreur lors de l'envoi de l'embed") }, 500);
    }
  });

  router.post(`${base}/tickets/config/setup`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const access = c.var.effectiveAccess;
    const auditUser = auditUserOf(c);
    if (access.level !== 'admin') {
      return send(c, { error: 'Seuls les administrateurs peuvent mettre le module en route.' }, 403);
    }

    const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    if (!discordGuild) {
      return send(c, { error: 'Serveur Discord introuvable.' }, 404);
    }

    const lockKey = `tickets:${guildId}`;
    if (!acquireProvisionLock(lockKey)) {
      return send(c, { error: 'Une mise en route est déjà en cours sur ce serveur.' }, 409);
    }

    const items: ProvisionedEntry[] = [];
    const data: Prisma.GuildUpdateInput = {};
    // Ecrits au fil de l'eau : si une creation echoue en cours de route, la
    // tentative suivante reprend ce qui existe deja au lieu de le dupliquer.
    const persist = async () => {
      if (Object.keys(data).length > 0) {
        await prisma.guild.update({ where: { id: guildId }, data });
      }
    };

    try {
      const cooldown = await provisionCooldown(lockKey);
      if (cooldown) {
        return send(c, { error: provisionCooldownMessage(cooldown, 'La mise en route a déjà été lancée') }, 429);
      }

      const missing = await missingProvisionPermissions(discordGuild, [PermissionFlagsBits.ManageChannels]);
      if (missing.length > 0) {
        return send(c, { error: `Le bot n'a pas les permissions nécessaires : ${missing.join(', ')}.` }, 400);
      }

      // Les salons crees portent le nom dans la langue du serveur : ils sont
      // lus par ses membres, pas par l'admin qui clique depuis le dashboard.
      // Le motif inscrit au journal d'audit Discord la suit pour la meme
      // raison, c'est le serveur qui le relit.
      const locale = await resolveGuildLocale(guildId, discordGuild.preferredLocale);
      const reason = m.setup_reason_tickets({ user: auditUser }, { locale });

      const { provisionTicketChannels } = await import('../../../../services/features/ticketProvisioning.js');
      const outcome = await provisionTicketChannels(discordGuild, { locale, reason, items, data, persist });

      // Sur un salon repris comme sur un salon neuf : l'envoi remplace le
      // panneau de Kotbo deja en place, donc rien a empiler.
      let panelSent = false;
      if (outcome) {
        const { sendTicketSetupEmbed } = await import('../../../../services/features/ticketService.js');
        await sendTicketSetupEmbed(client, guildId);
        panelSent = true;
      }

      // Arme apres l'envoi du panel : un echec a cette etape doit pouvoir
      // etre repris tout de suite, la reprise par identifiant garantissant
      // qu'aucun salon ne sera cree une seconde fois.
      if (items.some(item => item.created)) {
        // Le pseudo seul : l'identifiant Discord alourdit un message d'interface,
        // et le journal d'audit le porte deja pour qui veut remonter la trace.
        await startProvisionCooldown(lockKey, user.username ?? 'Utilisateur');
      }

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Mise en route tickets',
        context: getGuildName(client, guildId),
        module: 'Tickets',
        eventType: 'Manuel',
        details: `Créés : ${items.filter(i => i.created).map(i => i.name).join(', ') || 'aucun'}. Repris : ${items.filter(i => !i.created).map(i => i.name).join(', ') || 'aucun'}.`,
        channelId: outcome.panelChannelId,
      });

      await cache.invalidateGuild(guildId);
      return send(c, { success: true, items, panelSent });
    } catch (err: unknown) {
      await persist().catch(() => null);
      logger.error('TicketsAPI', `Error provisioning ticket module: ${errorMessage(err)}`, errorStack(err));
      return send(c, { error: `Mise en route interrompue : ${publicErrorMessage(err)}`, items }, 500);
    } finally {
      releaseProvisionLock(lockKey);
    }
  });

  registerTranscriptStorageRoutes(router, base, gate, client);
  registerAiKeyRoutes(router, base, gate, client);
  registerGithubRoutes(router, base, gate, client);

  // ── Base de connaissances : mêmes droits et même forme que les macros ──────
  router.get(`${base}/tickets/articles`, ...gate, async (c) => {
    const articles = await prisma.ticketKbArticle.findMany({
      where: { guildId: c.req.param('guildId') },
      orderBy: [{ position: 'asc' }, { title: 'asc' }],
    });
    return send(c, { articles });
  });

  router.post(`${base}/tickets/articles`, ...gate, async (c) => {
    const parsed = parseKbArticleInput((await readBody<Record<string, unknown>>(c)) ?? {});
    if ('error' in parsed) return send(c, { error: parsed.error }, 400);
    const article = await prisma.ticketKbArticle.create({ data: { guildId: c.req.param('guildId'), ...parsed.data } });
    return send(c, { article }, 201);
  });

  router.patch(`${base}/tickets/articles/:articleId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const existing = await prisma.ticketKbArticle.findFirst({ where: { id: c.req.param('articleId'), guildId } });
    if (!existing) return send(c, { error: 'Article introuvable' }, 404);
    const parsed = parseKbArticleInput((await readBody<Record<string, unknown>>(c)) ?? {}, existing);
    if ('error' in parsed) return send(c, { error: parsed.error }, 400);
    const article = await prisma.ticketKbArticle.update({ where: { id: existing.id }, data: parsed.data });
    return send(c, { article });
  });

  router.delete(`${base}/tickets/articles/:articleId`, ...gate, async (c) => {
    if (!helpers(c).canDeleteTickets()) {
      return send(c, { error: 'Accès refusé. Votre rôle ne permet pas de supprimer dans les tickets.' }, 403);
    }
    const { count } = await prisma.ticketKbArticle.deleteMany({ where: { id: c.req.param('articleId'), guildId: c.req.param('guildId') } });
    return count === 0 ? send(c, { error: 'Article introuvable' }, 404) : send(c, { success: true });
  });

  router.get(`${base}/tickets/macros`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const macros = await prisma.ticketMacro.findMany({
        where: { guildId },
        orderBy: [{ position: 'asc' }, { name: 'asc' }],
      });
      return send(c, { macros });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error listing ticket macros: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la récupération des macros' }, 500);
    }
  });

  router.post(`${base}/tickets/macros`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const body = (await readBody<Record<string, unknown>>(c)) ?? {};
      const parsed = parseMacroInput(body);
      if ('error' in parsed) {
        return send(c, { error: parsed.error }, 400);
      }

      const macro = await prisma.ticketMacro.create({ data: { guildId, ...parsed.data } });
      return send(c, { macro }, 201);
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error creating ticket macro: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la création de la macro' }, 500);
    }
  });

  router.patch(`${base}/tickets/macros/:macroId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const macroId = c.req.param('macroId');
    try {
      const body = (await readBody<Record<string, unknown>>(c)) ?? {};
      const parsed = parseMacroInput(body);
      if ('error' in parsed) {
        return send(c, { error: parsed.error }, 400);
      }

      // `updateMany` plutot que `update` : la clause porte aussi le guildId,
      // ce qui interdit de modifier la macro d'un autre serveur en devinant
      // son identifiant.
      const { count } = await prisma.ticketMacro.updateMany({
        where: { id: macroId, guildId },
        data: parsed.data,
      });
      if (count === 0) {
        return send(c, { error: 'Macro introuvable' }, 404);
      }

      const macro = await prisma.ticketMacro.findUnique({ where: { id: macroId } });
      return send(c, { macro });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error updating ticket macro: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la mise à jour de la macro' }, 500);
    }
  });

  router.delete(`${base}/tickets/macros/:macroId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const macroId = c.req.param('macroId');
    const { canDeleteTickets } = helpers(c);
    if (!canDeleteTickets()) {
      return send(c, { error: 'Accès refusé. Votre rôle ne permet pas de supprimer dans les tickets.' }, 403);
    }
    try {
      const { count } = await prisma.ticketMacro.deleteMany({ where: { id: macroId, guildId } });
      if (count === 0) {
        return send(c, { error: 'Macro introuvable' }, 404);
      }
      return send(c, { success: true });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error deleting ticket macro: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la suppression de la macro' }, 500);
    }
  });

  router.get(`${base}/tickets/blacklist`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      // Les entrées échues sont purgées à la lecture : la liste montrée au
      // staff ne doit contenir que des interdictions encore en vigueur.
      await prisma.ticketBlacklist.deleteMany({
        where: { guildId, expiresAt: { not: null, lte: new Date() } },
      });

      const entries = await prisma.ticketBlacklist.findMany({
        where: { guildId },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });

      const enriched = entries.map((entry) => {
        const cached = client.users.cache.get(entry.userId);
        return {
          ...entry,
          username: entry.username || cached?.username || null,
          avatarUrl: cached?.displayAvatarURL({ size: 64 })
            ?? `https://cdn.discordapp.com/embed/avatars/${(BigInt(entry.userId) >> 22n) % 6n}.png`,
        };
      });

      return send(c, { entries: enriched });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error listing ticket blacklist: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la récupération de la blacklist' }, 500);
    }
  });

  router.post(`${base}/tickets/blacklist`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = auditUserOf(c);
    try {
      const body = (await readBody<{ userId?: string; reason?: string; durationDays?: unknown; allowReopen?: unknown }>(c)) ?? {};
      const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
      if (!/^\d{15,25}$/.test(userId)) {
        return send(c, { error: 'Identifiant Discord invalide.' }, 400);
      }

      const durationDays = Number(body.durationDays);
      const expiresAt = Number.isFinite(durationDays) && durationDays > 0
        ? new Date(Date.now() + Math.min(durationDays, 3650) * 24 * 60 * 60 * 1000)
        : null;
      const reason = typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 500)
        : null;

      // La blacklist ferme la creation de tickets. Elle ne ferme la
      // reouverture d'un dossier deja traite que si le staff le decide : un
      // membre exclu peut avoir un litige en cours a ne pas enterrer.
      const allowReopen = body.allowReopen === true;

      const discordUser = client.users.cache.get(userId) ?? await client.users.fetch(userId).catch(() => null);

      const entry = await prisma.ticketBlacklist.upsert({
        where: { guildId_userId: { guildId, userId } },
        create: {
          guildId,
          userId,
          username: discordUser?.username ?? null,
          reason,
          expiresAt,
          allowReopen,
          addedByUserId: user.userId,
          addedByTag: user.username,
        },
        update: {
          username: discordUser?.username ?? null,
          reason,
          expiresAt,
          allowReopen,
          addedByUserId: user.userId,
          addedByTag: user.username,
        },
      });

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Blacklist tickets',
        context: getGuildName(client, guildId),
        module: 'Tickets',
        eventType: 'Manuel',
        details: `${discordUser?.username ?? userId} ne peut plus ouvrir de ticket${expiresAt ? ` jusqu'au ${expiresAt.toISOString()}` : ''}.${allowReopen ? ' Réouverture de ses anciens tickets autorisée.' : ''}${reason ? ` Raison : ${reason}` : ''}`,
        channelId: null,
      });

      return send(c, { success: true, entry });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error adding to ticket blacklist: ${errorMessage(err)}`);
      return send(c, { error: "Erreur lors de l'ajout à la blacklist" }, 500);
    }
  });

  router.delete(`${base}/tickets/blacklist/:userId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const auditUser = auditUserOf(c);
    const userId = c.req.param('userId');
    const { canDeleteTickets } = helpers(c);
    if (!canDeleteTickets()) {
      return send(c, { error: 'Accès refusé. Votre rôle ne permet pas de supprimer dans les tickets.' }, 403);
    }
    const targetUserId = userId;
    try {
      const deleted = await prisma.ticketBlacklist.deleteMany({ where: { guildId, userId: targetUserId } });
      if (deleted.count === 0) {
        return send(c, { error: 'Entrée introuvable' }, 404);
      }

      await pushAudit(guildId, {
        user: auditUser,
        action: 'Retrait blacklist tickets',
        context: getGuildName(client, guildId),
        module: 'Tickets',
        eventType: 'Manuel',
        details: `${targetUserId} peut de nouveau ouvrir un ticket.`,
        channelId: null,
      });

      return send(c, { success: true });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error removing from ticket blacklist: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors du retrait de la blacklist' }, 500);
    }
  });

  // POST /tickets/import/scan|apply : reprise des tickets d'un autre bot.
  router.post(`${base}/tickets/import/:step{scan|apply}`, ...gate, async (c) => {
    const guildId = c.req.param('guildId')!;
    // Le scan lit tous les salons, y compris ceux que le staff ne voit pas.
    if (c.var.effectiveAccess.level !== 'admin') {
      return send(c, { error: 'Accès refusé. L’import est réservé aux administrateurs.' }, 403);
    }
    try {
      const body = (await readBody<{ categoryIds?: unknown; channelIds?: unknown; offset?: unknown; postPanel?: unknown; transcripts?: unknown }>(c)) ?? {};
      const ids = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string').slice(0, 100) : []);
      const { scanForeignTickets, importForeignTickets } = await import('../../../../services/features/ticketImportService.js');
      if (c.req.param('step') === 'scan') {
        const offset = Math.max(0, Math.trunc(Number(body.offset)) || 0);
        return send(c, await scanForeignTickets(client, guildId, ids(body.categoryIds), offset));
      }

      const result = await importForeignTickets(client, guildId, {
        channelIds: ids(body.channelIds),
        categoryIds: ids(body.categoryIds),
        postPanel: body.postPanel === true,
        transcripts: body.transcripts === true,
      });
      if (result.imported > 0) {
        await pushAudit(guildId, {
          user: auditUserOf(c),
          action: 'Import de tickets',
          context: getGuildName(client, guildId),
          module: 'Tickets',
          eventType: 'Manuel',
          details: `${result.imported} ticket(s) repris d’un autre bot.`,
          channelId: null,
        });
        broadcastDashboardStateChange(guildId, 'tickets_updated');
      }
      return send(c, result);
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error importing tickets: ${errorStack(err)}`);
      return send(c, { error: `Erreur lors de l’import : ${publicErrorMessage(err)}` }, 500);
    }
  });

  router.get(`${base}/tickets`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    try {
      const limit = Math.min(Math.max(parseInt((c.req.query('limit') ?? null) || '75', 10) || 75, 1), 200);
      const offset = Math.max(parseInt((c.req.query('offset') ?? null) || '0', 10) || 0, 0);
      const requestedStatus = (c.req.query('status') ?? null);
      const status = requestedStatus === 'PENDING' || requestedStatus === 'QUEUED' || requestedStatus === 'OPEN' || requestedStatus === 'CLAIMED'
        || requestedStatus === 'CLOSED' || requestedStatus === 'REJECTED' || requestedStatus === 'ORPHANED'
        ? requestedStatus
        : null;

      const avatarFromCache = (discordId: string, size = 64): string | null => {
        try {
          const cachedUser = client.users.cache.get(discordId);
          if (cachedUser) return cachedUser.displayAvatarURL({ size: size as 64 | 128 });
          // La liste doit rester une lecture locale et rapide. Une URL
          // d'avatar par défaut est déterministe à partir du snowflake, sans
          // déclencher un appel REST Discord par ligne.
          return `https://cdn.discordapp.com/embed/avatars/${(BigInt(discordId) >> 22n) % 6n}.png`;
        } catch {
          return null;
        }
      };

      // Vues du centre de support (`view`) : remplacent le filtre par statut,
      // qui reste accepte pour les anciens appels.
      const slaRow = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { ticketSlaFirstResponseMinutes: true, ticketSlaResolutionHours: true },
      });
      const sla: SlaConfig = {
        firstResponseMinutes: slaRow?.ticketSlaFirstResponseMinutes ?? null,
        resolutionHours: slaRow?.ticketSlaResolutionHours ?? null,
      };
      const now = new Date();
      const viewContext = { guildId, userId: user.userId, now, sla, staffTurnField: prisma.ticket.fields.lastStaffMessageAt };
      const requestedView = (c.req.query('view') ?? null);
      const query = (c.req.query('q') ?? '').trim().slice(0, 100);
      const search: Prisma.TicketWhereInput = query
        ? { OR: [
          { username: { contains: query, mode: 'insensitive' } },
          { reason: { contains: query, mode: 'insensitive' } },
          { userId: query },
          { tags: { has: query.toLowerCase() } },
        ] }
        : {};
      const viewFilter = requestedView ? viewWhere(normalizeView(requestedView), viewContext) : null;
      const listWhere: Prisma.TicketWhereInput = requestedView
        ? { AND: [viewFilter ?? { id: '__aucun__' }, search] }
        : { guildId, ...(status ? { status } : {}), ...search };
      // Les files de travail se traitent du plus ancien au plus récent ; les
      // archives se relisent du plus récent au plus ancien.
      const sort = (c.req.query('sort') ?? null) === 'oldest' ? 'asc' : 'desc';

      const viewCounts = requestedView
        ? Object.fromEntries(await Promise.all(INBOX_VIEWS.filter((view) => view !== 'all' && view !== 'closed').map(async (view) => {
          const where = viewWhere(view, viewContext);
          return [view, where ? await prisma.ticket.count({ where }) : 0] as const;
        })))
        : null;

      const [ticketRows, guildConfig] = await Promise.all([
        prisma.ticket.findMany({
          where: listWhere,
          orderBy: [{ createdAt: sort }, { id: sort }],
          skip: offset,
          // Une ligne supplémentaire permet de signaler la page suivante
          // sans imposer un COUNT(*) à chaque affichage.
          take: limit + 1,
          select: {
            id: true,
            originGuildId: true,
            userId: true,
            username: true,
            reason: true,
            status: true,
            claimedById: true,
            claimedByName: true,
            transcriptId: true,
            createdAt: true,
            ticketTypeLabel: true,
            priority: true,
            tags: true,
            firstResponseAt: true,
            closedAt: true,
            lastMemberMessageAt: true,
            lastStaffMessageAt: true,
            source: true,
            requesterEmail: true,
            // Humeur du demandeur (Kotbo × AegisAI).
            moodLabel: true,
            moodScore: true,
            peakToxicity: true,
          },
        }),
        prisma.guild.findUnique({
          where: { id: guildId },
          select: TICKET_CONFIG_SELECT,
        }),
      ]);

      const hasMore = ticketRows.length > limit;
      const tickets = hasMore ? ticketRows.slice(0, limit) : ticketRows;
      const enrichedTickets = tickets.map((t) => {
        const userAvatar = avatarFromCache(t.userId);
        const claimedByAvatar = t.claimedById ? avatarFromCache(t.claimedById) : null;
        return { ...t, userAvatar, claimedByAvatar, waitingOn: waitingOn(t), sla: computeSla(t, sla, now) };
      });

      return send(c, {
        tickets: enrichedTickets,
        config: visibleTicketConfig(guildConfig, c.var.effectiveAccess.level),
        ...(viewCounts ? { views: viewCounts } : {}),
        pagination: {
          limit,
          offset,
          hasMore,
          nextOffset: hasMore ? offset + limit : null,
        },
      });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error listing tickets: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la récupération des tickets' }, 500);
    }
  });

  router.get(`${base}/tickets/:ticketId`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const ticketId = c.req.param('ticketId');
    try {
      const ticket = await prisma.ticket.findFirst({
        where: { id: ticketId, guildId },
        include: { webMessages: { orderBy: { createdAt: 'asc' } } },
      });

      if (!ticket) {
        return send(c, { error: 'Ticket introuvable' }, 404);
      }

      let channelName: string | null = null;
      // Messages au format de l'API Discord, rendus par @arcscord/discord-ui
      // (Components V2 compris), avec les noms des mentions et les auteurs.
      let conversation: DiscordConversation = { messages: [], entities: {}, authors: {} };
      // Salon du ticket, ou fil pour les modes « fil » et MP relayé : sans
      // le fil, ces tickets s'affichaient vides.
      const conversationId = ticket.channelId ?? ticket.threadId;
      if (conversationId) {
        const discordChannel = client.channels.cache.get(conversationId)
          ?? await client.channels.fetch(conversationId).catch(() => null);
        if (discordChannel && (discordChannel instanceof TextChannel || discordChannel.isThread())) {
          channelName = discordChannel.name;
          try {
            const fetched = await discordChannel.messages.fetch({ limit: 50 });
            // Vue rafraîchie à chaque message : pas d'appel Discord pour les citations hors fenêtre.
            conversation = await buildConversation(discordChannel.guild, [...fetched.values()].reverse(), { fetchMissingReferences: false });
          } catch { /* ignored */ }
        }
      }

      // Un ticket fermé n'a plus de salon à lire : on relit alors sa transcription
      // archivée, sans quoi le panneau affiche « Aucun message ».
      if (conversation.messages.length === 0 && ticket.transcriptId) {
        try {
          const transcript = await prisma.transcript.findFirst({
            where: { id: ticket.transcriptId, guildId },
            select: { ...STORED_TRANSCRIPT_SELECT, endTime: true, createdAt: true },
          });
          if (transcript) {
            conversation = transcriptConversation(transcript, (transcript.endTime ?? transcript.createdAt).toISOString());
          }
        } catch (err) {
          logger.warn('TicketsAPI', `Transcript fallback failed for ticket ${ticketId}: ${(err as Error).message}`);
        }
      }

      // Messages écrits hors Discord (formulaire web, e-mail, dashboard).
      if (ticket.webMessages.length > 0) {
        for (const wm of ticket.webMessages) addExternalMessage(conversation, wm);
        conversation.messages.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
      }

      const fetchAvatarDetail = async (discordId: string, size = 128): Promise<string | null> => {
        // Un ticket web ou e-mail porte `web:…` / `email:…` : aucun avatar Discord à calculer.
        if (!/^\d+$/.test(discordId)) return null;
        try {
          const u = client.users.cache.get(discordId) || await client.users.fetch(discordId);
          return u.displayAvatarURL({ size: size as 64 | 128 });
        } catch {
          return `https://cdn.discordapp.com/embed/avatars/${(BigInt(discordId) >> 22n) % 6n}.png`;
        }
      };
      const [userAvatar, claimedByAvatar] = await Promise.all([
        fetchAvatarDetail(ticket.userId, 128),
        ticket.claimedById ? fetchAvatarDetail(ticket.claimedById) : Promise.resolve(null),
      ]);

      const { resolveReopenMax } = await import('../../../../services/features/ticketQuotaService.js');
      const quotaConfig = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { ticketQuotaReopenEnabled: true, ticketQuotaReopenMax: true, ticketTypes: true },
      });
      const reopenMax = resolveReopenMax((quotaConfig ?? {}) as Record<string, unknown>, ticket.ticketTypeId);

      return send(c, { ticket: { ...ticket, channelName, userAvatar, claimedByAvatar, reopenMax }, ...conversation });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error reading ticket details: ${errorStack(err)}`);
      return send(c, { error: 'Erreur lors de la récupération du ticket' }, 500);
    }
  });

  router.post(`${base}/tickets/:ticketId/message`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const ticketId = c.req.param('ticketId');
    try {
      const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
      if (!ticket) {
        return send(c, { error: 'Ticket introuvable' }, 404);
      }

      const body = await readBody<{ content: string; profileId?: unknown }>(c);
      if (typeof body?.content !== 'string' || !body.content.trim()) {
        return send(c, { error: 'Contenu du message requis' }, 400);
      }
      if (body.content.length > TICKET_DASHBOARD_MESSAGE_MAX) {
        return send(c, { error: `Message trop long (${TICKET_DASHBOARD_MESSAGE_MAX} caractères maximum).` }, 400);
      }

      // Ticket hors Discord (formulaire web / e-mail) : la réponse est enregistrée en base.
      if (!ticket.channelId) {
        const now = new Date();
        const saved = await prisma.ticketWebMessage.create({
          data: {
            ticketId: ticket.id,
            authorId: user.userId,
            authorName: user.username ?? 'Staff',
            isStaff: true,
            source: 'DASHBOARD',
            content: body.content.trim(),
          },
        });
        await prisma.ticket.update({
          where: { id: ticket.id },
          data: {
            lastStaffMessageAt: now,
            ...(ticket.firstResponseAt ? {} : { firstResponseAt: now, firstResponderId: user.userId }),
          },
        }).catch(() => null);
        return send(c, {
          success: true,
          message: {
            id: saved.id,
            author: {
              id: user.userId,
              username: user.username ?? 'Staff',
              displayName: user.username ?? 'Staff',
              avatar: '',
              bot: false,
            },
            content: saved.content,
            createdAt: saved.createdAt.toISOString(),
          },
        });
      }

      const discordChannel = client.channels.cache.get(ticket.channelId);
      if (!discordChannel || !(discordChannel instanceof TextChannel)) {
        return send(c, { error: 'Salon Discord introuvable' }, 400);
      }

      let profile: ReplyProfile | null = null;
      if (typeof body.profileId === 'string' && body.profileId) {
        const guildRow = await prisma.guild.findUnique({ where: { id: guildId }, select: { ticketReplyProfiles: true } });
        profile = replyProfileList(guildRow?.ticketReplyProfiles).find((p) => p.id === body.profileId) ?? null;
        if (!profile) return send(c, { error: 'Profil de réponse introuvable' }, 400);
      }

      // Comme depuis Discord : signature, envoi au nom du staff (ou du profil
      // d'equipe) par webhook, tour de parole enregistre.
      const staff = await discordChannel.guild.members.fetch(user.userId).catch(() => null);
      const content = body.content.trim();
      if (staff) {
        const { postStaffMessage } = await import('../../../../services/features/ticketService.js');
        const vars = { ticket, staffTag: `<@${staff.id}>`, guildName: discordChannel.guild.name };
        // Aucune mention : le texte vient du dashboard, il ne doit pinguer ni @everyone ni un rôle.
        const messageId = await postStaffMessage({ channel: discordChannel, ticket, staff, content, vars, allowedMentions: { parse: [] }, profile: profile ?? undefined });
        return send(c, {
          success: true,
          message: {
            id: messageId,
            author: {
              id: staff.id,
              username: profile?.name ?? staff.user.username,
              displayName: profile?.name ?? staff.displayName,
              avatar: profile?.avatarUrl ?? staff.displayAvatarURL(),
              bot: false,
            },
            content,
            createdAt: new Date().toISOString(),
          },
        });
      }

      // Hors du serveur (admin global) : pas de membre pour le webhook, le bot poste.
      const sent = await discordChannel.send({
        content: (profile ? content : `**${user.username}** · ${content}`).slice(0, 2000),
        allowedMentions: { parse: [] },
      });
      await prisma.ticket.update({
        where: { id: ticket.id },
        data: { lastStaffMessageAt: sent.createdAt, ...(ticket.firstResponseAt ? {} : { firstResponseAt: sent.createdAt, firstResponderId: user.userId }) },
      }).catch(() => null);

      return send(c, {
        success: true,
        message: {
          id: sent.id,
          author: {
            id: client.user?.id || 'bot',
            username: 'Kotbo',
            displayName: 'Kotbo',
            avatar: client.user?.displayAvatarURL() || '',
            bot: true
          },
          content: sent.content,
          createdAt: sent.createdAt.toISOString()
        }
      });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error sending message to ticket: ${errorMessage(err)}`);
      return send(c, { error: "Erreur lors de l'envoi du message" }, 500);
    }
  });

  router.post(`${base}/tickets/:ticketId/claim`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const access = c.var.effectiveAccess;
    const ticketId = c.req.param('ticketId');
    try {
      const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
      if (!ticket) {
        return send(c, { error: 'Ticket introuvable' }, 404);
      }

      const { claimTicket } = await import('../../../../services/features/ticketActionsService.js');
      const updated = await claimTicket(client, ticket, { id: user.userId, username: user.username ?? user.userId }, access.level === 'admin');
      return send(c, updated);
    } catch (err: unknown) {
      if (err instanceof UserFacingError) return send(c, { error: err.message }, 400);
      logger.error('TicketsAPI', `Error claiming ticket: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la prise en charge du ticket' }, 500);
    }
  });

  // Transfert vers une autre catégorie (un autre type de ticket) : droits du salon, prise en charge et annonce suivent.
  router.post(`${base}/tickets/:ticketId/transfer`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    try {
      const ticket = await prisma.ticket.findFirst({ where: { id: c.req.param('ticketId'), guildId } });
      if (!ticket) return send(c, { error: 'Ticket introuvable' }, 404);
      const body = (await readBody<{ typeId?: unknown; reason?: unknown }>(c)) ?? {};
      const config = await prisma.guild.findUnique({ where: { id: guildId } });
      const target = config ? listTicketPanelTypes(config as unknown as Record<string, unknown>).find((type) => type.id === body.typeId) : undefined;
      if (!target) return send(c, { error: 'Catégorie inconnue' }, 400);

      const { transferTicket } = await import('../../../../services/features/ticketTransferService.js');
      const updated = await transferTicket(client, ticket, target, { id: user.userId, username: user.username ?? user.userId }, typeof body.reason === 'string' ? body.reason : null);
      return send(c, updated);
    } catch (err: unknown) {
      if (err instanceof UserFacingError) return send(c, { error: err.message }, 400);
      logger.error('TicketsAPI', `Error transferring ticket: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors du transfert du ticket' }, 500);
    }
  });

  router.post(`${base}/tickets/:ticketId/close`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const ticketId = c.req.param('ticketId');
    try {
      const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
      if (!ticket) {
        return send(c, { error: 'Ticket introuvable' }, 404);
      }

      const { closeTicket } = await import('../../../../services/features/ticketService.js');
      const updated = await closeTicket(client, ticketId, user.userId, user.username ?? user.userId);

      return send(c, updated);
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error closing ticket: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur' }, 500);
    }
  });

  router.post(`${base}/tickets/:ticketId/reopen`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const ticketId = c.req.param('ticketId');
    try {
      const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
      if (!ticket) {
        return send(c, { error: 'Ticket introuvable' }, 404);
      }

      const { reopenTicket } = await import('../../../../services/features/ticketActionsService.js');
      const updated = await reopenTicket(client, ticket, { id: user.userId, username: user.username ?? user.userId });
      return send(c, updated);
    } catch (err: unknown) {
      if (err instanceof UserFacingError) return send(c, { error: err.message }, 400);
      logger.error('TicketsAPI', `Error reopening ticket: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur' }, 500);
    }
  });

  router.post(`${base}/tickets/:ticketId/rename`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const ticketId = c.req.param('ticketId');
    try {
      const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
      if (!ticket) {
        return send(c, { error: 'Ticket introuvable' }, 404);
      }

      const body = await readBody<{ name?: string }>(c);
      const requestedName = body?.name?.trim();
      if (!requestedName) {
        return send(c, { error: 'Le nouveau nom est requis' }, 400);
      }

      const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });
      if (!guildConfig) {
        return send(c, { error: 'Serveur introuvable' }, 404);
      }

      const { renameTicketChannel } = await import('../../../../services/features/ticketService.js');
      const finalName = await renameTicketChannel(
        client,
        ticket,
        guildConfig!,
        { id: user.userId, username: user.username || 'Utilisateur' },
        requestedName,
      );

      broadcastDashboardStateChange(guildId, 'tickets_updated');
      return send(c, { success: true, channelName: finalName });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error renaming ticket: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors du renommage du ticket' }, 500);
    }
  });

  router.post(`${base}/tickets/:ticketId/restore`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const ticketId = c.req.param('ticketId');
    try {
      const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
      if (!ticket) {
        return send(c, { error: 'Ticket introuvable' }, 404);
      }

      // Quotas et rejeu de la transcription vivent dans le service : le
      // bouton Discord de l'historique membre applique exactement les memes
      // regles, ce que deux implantations paralleles ne garantiraient pas.
      const { checkRestoreEligibility, restoreTicketFromTranscript } = await import('../../../../services/features/ticketLifecycleService.js');
      const { resolveReopenMax } = await import('../../../../services/features/ticketQuotaService.js');
      const quotaConfig = await prisma.guild.findUnique({
        where: { id: guildId },
        select: { ticketQuotaReopenEnabled: true, ticketQuotaReopenMax: true, ticketTypes: true },
      });
      const eligibility = checkRestoreEligibility(
        ticket,
        resolveReopenMax((quotaConfig ?? {}) as Record<string, unknown>, ticket.ticketTypeId),
      );
      if (!eligibility.ok) {
        return send(c, { error: eligibility.error }, 429);
      }

      const result = await restoreTicketFromTranscript(
        client,
        ticketId,
        { id: user.userId, username: user.username || 'Staff' },
        'DASHBOARD',
      );

      return send(c, { success: true, channelId: result.channelId, restoreCount: result.ticket.restoreCount });
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error restoring ticket: ${errorStack(err)}`);
      return send(c, { error: `Erreur lors de la restauration: ${publicErrorMessage(err)}` }, 500);
    }
  });

  router.post(`${base}/tickets/:ticketId/:archiveAction{archive|unarchive}`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const archiveAction = c.req.param('archiveAction');
      const ticketId = c.req.param('ticketId');
      const archiving = archiveAction === 'archive';
      try {
        const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
        if (!ticket) {
          return send(c, { error: 'Ticket introuvable' }, 404);
        }

        const actor = { id: user.userId, username: user.username || 'Staff' };
        const { archiveTicket, unarchiveTicket } = await import('../../../../services/features/ticketLifecycleService.js');
        const { logTicketEvent } = await import('../../../../services/features/ticketService.js');
        const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });

        if (archiving) {
          const result = await archiveTicket(client, ticketId, actor);
          if (guildConfig) {
            const link = result.transcriptId
              ? `${getDashboardUrl().replace(/\/$/, '')}/transcripts/${result.transcriptId}`
              : undefined;
            await logTicketEvent(client, guildConfig, 'ARCHIVED', result.ticket, actor, link);
          }
          return send(c, { success: true, ticket: result.ticket, transcriptId: result.transcriptId });
        } else {
          const updated = await unarchiveTicket(client, ticketId, actor);
          if (guildConfig) await logTicketEvent(client, guildConfig, 'UNARCHIVED', updated, actor);
          return send(c, { success: true, ticket: updated });
        }
      } catch (err: unknown) {
        logger.error('TicketsAPI', `Error on ticket ${archiveAction}: ${errorMessage(err)}`);
        return send(c, { error: publicErrorMessage(err) }, 400);
      }
  });

  router.post(`${base}/tickets/:ticketId/:lockAction{lock|unlock}`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const lockAction = c.req.param('lockAction');
      const ticketId = c.req.param('ticketId');
      const locking = lockAction === 'lock';
      try {
        const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
        if (!ticket) {
          return send(c, { error: 'Ticket introuvable' }, 404);
        }

        const actor = { id: user.userId, username: user.username || 'Staff' };
        const { lockTicketDeletion, unlockTicketDeletion } = await import('../../../../services/features/ticketLifecycleService.js');
        const { logTicketEvent } = await import('../../../../services/features/ticketService.js');
        const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });

        let updated;
        if (locking) {
          const body = await readBody<{ durationMs?: number | null; reason?: string | null }>(c);
          updated = await lockTicketDeletion(ticketId, actor, {
            durationMs: typeof body?.durationMs === 'number' ? body.durationMs : null,
            reason: body?.reason ?? null,
          });
          if (guildConfig) {
            await logTicketEvent(
              client, guildConfig, 'LOCKED', updated, actor,
              updated.deletionLockedUntil ? `<t:${Math.floor(updated.deletionLockedUntil.getTime() / 1000)}:f>` : undefined,
            );
          }
        } else {
          updated = await unlockTicketDeletion(ticketId);
          if (guildConfig) await logTicketEvent(client, guildConfig, 'UNLOCKED', updated, actor);
        }

        return send(c, { success: true, ticket: updated });
      } catch (err: unknown) {
        logger.error('TicketsAPI', `Error on ticket ${lockAction}: ${errorMessage(err)}`);
        return send(c, { error: 'Erreur lors de la mise à jour du verrou' }, 500);
      }
  });

  router.post(`${base}/tickets/:ticketId/delete`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const ticketId = c.req.param('ticketId');
    try {
      const ticket = await prisma.ticket.findFirst({ where: { id: ticketId, guildId } });
      if (!ticket) {
        return send(c, { error: 'Ticket introuvable' }, 404);
      }

      // Le verrou vaut pour toutes les surfaces : il ne servirait à rien si
      // le dashboard pouvait passer outre ce que Discord refuse.
      const { resolveDeletionLock } = await import('../../../../services/features/ticketLifecycleService.js');
      const lock = resolveDeletionLock(ticket);
      if (lock.locked) {
        return send(c, {
          error: 'Ce ticket est protégé contre la suppression.',
          lockedUntil: lock.until,
          lockReason: lock.reason,
          lockedByName: lock.byName,
        }, 423);
      }

      if (!ticket.channelId) {
        // Web et e-mail n'ont ni salon ni transcription : supprimer, c'est effacer la ligne et ses messages.
        if (ticket.source === 'DISCORD') return send(c, { success: true });
        if (!helpers(c).canDeleteTickets()) {
          return send(c, { error: 'Accès refusé. Votre rôle ne permet pas de supprimer dans les tickets.' }, 403);
        }
        await prisma.ticket.delete({ where: { id: ticket.id } });
        const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });
        if (guildConfig) {
          const { logTicketEvent } = await import('../../../../services/features/ticketService.js');
          await logTicketEvent(client, guildConfig, 'DELETED', ticket, { id: user.userId, username: user.username || 'Staff' });
        }
        broadcastDashboardStateChange(guildId, 'tickets_updated');
        return send(c, { success: true });
      }

      const ch = client.channels.cache.get(ticket.channelId);
      if (ch && ch instanceof TextChannel) {
        const { generateTranscript } = await import('../../../../services/features/transcriptService.js');
        const { ticketTranscriptFilter, transcriptDmRecipients } = await import('../../../../services/features/ticketTranscriptOptions.js');
        const guildConfig = await prisma.guild.findUnique({ where: { id: guildId } });
        const transcriptData = await generateTranscript(ch, guildConfig ? ticketTranscriptFilter(ticket, guildConfig) : undefined, 'ticket');

        await prisma.ticket.update({
          where: { id: ticketId },
          data: {
            channelId: null,
            status: 'CLOSED',
            transcriptId: transcriptData.id
          }
        });

        const { getDashboardUrl } = await import('../../../shared.js');
        const dashboardUrl = getDashboardUrl();
        const publicLink = `${dashboardUrl}/transcripts/${transcriptData.id}`;
        
        // Sans configuration lisible, on garde le comportement historique : tout le monde est prévenu.
        const usersToDm = guildConfig
          ? transcriptDmRecipients(ticket, guildConfig, user.userId)
          : new Set([ticket.userId, ticket.claimedById, ticket.closedById, user.userId].filter((id): id is string => !!id));

        const serverName = getGuildName(client, guildId);
        const { notifyMany } = await import('../../../../services/notifications/notifyService.js');
        if (usersToDm.size > 0) await notifyMany(usersToDm, {
          guildId,
          kind: 'tickets.update',
          title: 'Transcription de ticket',
          message: `Le ticket d'assistance **${ticket.reason}** du serveur **${serverName}** a été supprimé.\n\nLa transcription complète reste consultable : [Consulter le transcript](${publicLink})`,
          link: publicLink,
        });

        if (guildConfig && guildConfig.ticketLogChannelId) {
          const logCh = client.channels.cache.get(guildConfig.ticketLogChannelId);
          if (logCh && logCh instanceof TextChannel) {
            const logEmbed = new EmbedBuilder()
              .setTitle('🗑️ Ticket Supprimé')
              .setDescription(`Le ticket ouvert par **${ticket.username}** a été définitivement supprimé par **${user.username}** depuis le Dashboard.`)
              .setColor(0x000000)
              .addFields([
                { name: 'Créateur', value: `<@${ticket.userId}>`, inline: true },
                { name: 'Supprimé par', value: `<@${user.userId}>`, inline: true },
                { name: 'Transcription publique', value: `🌐 [Consulter le transcript](${publicLink})` }
              ])
              .setTimestamp()
              .setFooter({ text: `Kotbo · Ticket ID: ${ticket.id}` });
            await logCh.send({ embeds: [logEmbed], allowedMentions: { parse: [] } }).catch(() => {});
          }
        }

        setTimeout(async () => {
          await ch.delete(`Ticket supprimé depuis le Dashboard par ${user.username}`).catch(() => {});
        }, 1000);

        publishTicketLifecycle('DELETED', { ...ticket }, user.userId);
        broadcastDashboardStateChange(guildId, 'tickets_updated');
        return send(c, { success: true, transcriptId: transcriptData.id });
      } else {
        await prisma.ticket.update({
          where: { id: ticketId },
          data: { channelId: null }
        });
        broadcastDashboardStateChange(guildId, 'tickets_updated');
        return send(c, { success: true });
      }
    } catch (err: unknown) {
      logger.error('TicketsAPI', `Error deleting ticket: ${errorMessage(err)}`);
      return send(c, { error: 'Erreur lors de la suppression' }, 500);
    }
  });

  return router;
}

