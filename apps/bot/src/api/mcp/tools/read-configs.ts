/**
 * Outils MCP - lectures de réglages longtemps rangées sous une permission
 * d'écriture : une clé en lecture seule ne les avait pas. L'ancienne permission
 * les ouvre toujours, pour les clés déjà distribuées.
 */
import { getAllLinkedUserIds } from '../../../services/moderation/altAccountService.js';
import { listXpBoosts } from '../../../services/progression/xpBoostService.js';
import prisma from '../../../utils/db.js';
import { xpBoostStatus } from '@kotbo/shared';
import { z } from 'zod';
import { type McpToolContext, ok, resolveMember, toolError } from '../toolkit.js';

export function registerReadConfigsTools(ctx: McpToolContext) {
  const { server, guildId, shouldRegister, guard, toolMeta } = ctx;

  if (shouldRegister(['READ_STATS', 'WRITE_MEMBERS'])) {
    server.registerTool(
      'get_overview_layout',
      {
        description: 'Récupère la disposition (layout Bento) de la page d\'accueil du dashboard pour un utilisateur donné. Retourne la liste des modules visibles avec leurs tailles.',
        inputSchema: {
          user_id: z.string().describe('ID Discord de l\'utilisateur dont on veut voir le layout'),
          key_name: z.string().optional().describe('Nom de la clé MCP pour audit'),
        },
        _meta: toolMeta,
      },
      guard(['READ_STATS', 'WRITE_MEMBERS'], async ({ user_id }) => {
        try {
          const settings = await prisma.dashboardUserSettings.findUnique({
            where: { guildId_userId: { guildId, userId: user_id } },
          });

          if (!settings || !settings.bentoLayout) {
            return ok({
              userId: user_id,
              layout: null,
              message: 'Aucun layout personnalisé. L\'utilisateur utilise le layout par défaut.',
              defaultModules: ['liveStats', 'analytics', 'system', 'channels', 'moderation', 'members', 'notifications', 'staff', 'audit', 'actions'],
            });
          }

          return ok({
            userId: user_id,
            layout: settings.bentoLayout,
          });
        } catch (e) {
          return toolError(e);
        }
      })
    );
  }

  if (shouldRegister(['READ_STATS', 'WRITE_MEMBERS'])) {
    server.registerTool(
      'get_invite_stats',
      {
        description: "Statistiques d'invitations d'un membre (nombre d'invités, codes utilisés).",
        inputSchema: {
          member: z.string().describe('Nom, surnom, @mention ou ID Discord du membre'),
        },
        _meta: toolMeta,
      },
      guard(['READ_STATS', 'WRITE_MEMBERS'], async ({ member }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        const [invites, invited] = await Promise.all([
          prisma.guildInvite.findMany({
            where: { guildId, inviterId: resolved.userId },
            select: { code: true, uses: true, createdAt: true },
          }),
          prisma.memberInvite.findMany({
            where: { guildId, inviterId: resolved.userId },
            select: { userId: true, joinedAt: true, leftAt: true },
          }),
        ]);

        const active = invited.filter((i) => !i.leftAt).length;
        const left = invited.filter((i) => i.leftAt).length;

        return ok({
          userId: resolved.userId,
          name: resolved.label,
          totalInvited: invited.length,
          activeInvited: active,
          leftInvited: left,
          inviteCodes: invites.map((i) => ({
            code: i.code,
            usedCount: i.uses,
            createdAt: i.createdAt.toISOString(),
          })),
        });
      })
    );
  }

  if (shouldRegister(['READ_MODERATION', 'WRITE_MEMBERS'])) {
    server.registerTool(
      'get_linked_accounts',
      {
        description: "Liste tous les comptes liés (doubles comptes) d'un membre. Requiert READ_MODERATION ou WRITE_MEMBERS.",
        inputSchema: {
          member: z.string().describe('Nom, surnom, @mention ou ID Discord du membre'),
        },
        _meta: toolMeta,
      },
      guard(['READ_MODERATION', 'WRITE_MEMBERS'], async ({ member }) => {
        const resolved = await resolveMember(guildId, member);
        if (!resolved.ok) return resolved.response;

        try {
          const linkedIds = await getAllLinkedUserIds(guildId, resolved.userId);
          const others = linkedIds.filter(id => id !== resolved.userId);

          if (others.length === 0) {
            return ok({ userId: resolved.userId, label: resolved.label, linkedAccounts: [] });
          }

          // Enrichir avec les profils
          const profiles = await prisma.memberProfile.findMany({
            where: { guildId, userId: { in: others } },
            select: { userId: true, username: true, displayName: true },
          });
          const profileMap = new Map(profiles.map(p => [p.userId, p]));

          return ok({
            userId: resolved.userId,
            label: resolved.label,
            linkedAccounts: others.map(id => ({
              userId: id,
              username: profileMap.get(id)?.username ?? null,
              displayName: profileMap.get(id)?.displayName ?? null,
            })),
          });
        } catch (e) {
          return toolError(e);
        }
      })
    );
  }

  if (shouldRegister(['READ_MODERATION', 'WRITE_MEMBERS'])) {
    server.registerTool(
      'get_nickname_moderation_config',
      {
        description: 'Récupère les réglages de modération automatique de pseudos.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard(['READ_MODERATION', 'WRITE_MEMBERS'], async () => {
        const guild = await prisma.guild.findUnique({
          where: { id: guildId },
          select: {
            autoNicknameModerationEnabled: true,
            nicknameModerationWhitelist: true,
            nicknameModerationBypass: true,
            nickModOnJoin: true,
            nickModOnUpdate: true,
            nickModCheckInvisible: true,
            nickModCheckGlobal: true,
            nickModCheckCustom: true,
            nickModDisabledCategories: true,
          }
        });
        return ok(guild);
      })
    );
  }

  if (shouldRegister(['READ_COMMUNITY', 'WRITE_MEMBERS'])) {
    server.registerTool(
      'get_leveling_config',
      {
        description: 'Récupère la configuration du système de progression et leveling (XP).',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard(['READ_COMMUNITY', 'WRITE_MEMBERS'], async () => {
        const config = await prisma.levelConfig.findUnique({
          where: { guildId },
          select: {
            enabled: true,
            xpMin: true,
            xpMax: true,
            cooldownSeconds: true,
            vocalXpPerMin: true,
            levelUpChannelId: true,
            levelUpMessage: true,
            stackRewards: true,
            ignoredChannels: true,
            ignoredRoles: true,
          }
        });
        return ok(config);
      })
    );
  }

  if (shouldRegister(['READ_COMMUNITY', 'WRITE_MEMBERS'])) {
    server.registerTool(
      'get_xp_boosts',
      {
        description: 'Liste les boosts d\'XP à venir, en cours et terminés depuis moins de 30 jours.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard(['READ_COMMUNITY', 'WRITE_MEMBERS'], async () => {
        try {
          const now = new Date();
          const boosts = await listXpBoosts(guildId, now);
          return ok(boosts.map((boost) => ({
            id: boost.id,
            multiplier: boost.multiplier,
            label: boost.label,
            startsAt: boost.startsAt.toISOString(),
            endsAt: boost.endsAt.toISOString(),
            announceChannelId: boost.announceChannelId,
            status: xpBoostStatus(boost, now),
          })));
        } catch (e) {
          return toolError(e);
        }
      })
    );
  }

  if (shouldRegister(['READ_TICKETS', 'WRITE_TICKETS'])) {
    server.registerTool(
      'get_ticket_system_config',
      {
        description: 'Récupère la configuration globale du système de tickets sur le serveur.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard(['READ_TICKETS', 'WRITE_TICKETS'], async () => {
        const guild = await prisma.guild.findUnique({
          where: { id: guildId },
          select: {
            ticketCategoryId: true,
            ticketLogChannelId: true,
            ticketStaffRoleId: true,
            ticketChannelId: true,
            ticketEmbedTitle: true,
            ticketEmbedDesc: true,
            ticketEmbedButtonText: true,
            ticketEmbedColor: true,
            ticketEmbedType: true,
            ticketMode: true,
            ticketDmRelayChannelId: true,
            ticketTypes: true,
            ticketAllowOverclaim: true,
            ticketInactivityEnabled: true,
            ticketInactivityHours: true,
            ticketInactivityCloseEnabled: true,
            ticketInactivityCloseHours: true,
            ticketSatisfactionCommentEnabled: true,
            ticketSatisfactionCommentQuestion: true,
            ticketSatisfactionCommentTimeout: true,
            ticketSatisfactionLogChannelId: true,
            ticketSatisfactionLogAnonymous: true,
          }
        });
        return ok(guild);
      })
    );
  }
}
