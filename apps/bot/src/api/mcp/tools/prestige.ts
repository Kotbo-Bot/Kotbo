/** Outils MCP - Prestige : classement par points, paliers et événements. */
import { z } from 'zod';
import { RANKED_EVENT_TYPES } from '@kotbo/shared';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const memberArg = z.string().describe('Nom, mention ou ID du membre');
const flag = z.boolean().optional();
const amount = z.number().optional();

/** Mêmes noms que `config` dans get_prestige. Le salon d'annonce a son propre argument. */
const settings = z.object({
  rpPerXp: amount,
  reactionRp: amount,
  reactionDailyCap: amount,
  dailyRpCap: amount,
  streakEnabled: flag,
  streakBonusPerDay: amount,
  streakMaxBonus: amount,
  streakGraceDays: amount,
  streakWeeklyFreezes: amount,
  streakMaxFreezes: amount,
  decayEnabled: flag,
  decayGraceDays: amount,
  decayRpPerDay: amount,
  decayPercentPerDay: amount,
  decayFloorTierKey: z.string().nullable().optional(),
  tierRolesEnabled: flag,
  tierRolesExclusive: flag,
  announcePromotions: flag,
  announceDemotions: flag,
  announcePromotionMessage: z.string().nullable().optional(),
  announceDemotionMessage: z.string().nullable().optional(),
  globalLeaderboard: flag,
});

export function registerPrestigeTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, put, patch, remove, channel: channelId, member, run } = dashboardRoutes(ctx);

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_prestige',
      {
        description: 'Prestige : réglages, échelle des paliers, rôles de palier, statistiques, têtes du classement et événements. Requiert READ_COMMUNITY.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async () => {
        const { defaultLadder: _ladder, defaultLadderCurve: _curve, ...overview } = await get(['ranked']);
        return overview;
      })),
    );

    server.registerTool(
      'get_prestige_leaderboard',
      {
        description: 'Classement du prestige, page par page ou par recherche de pseudo. Requiert READ_COMMUNITY.',
        inputSchema: { page: z.number().int().min(1).optional(), search: z.string().optional() },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(({ page, search }) => get(['ranked', 'leaderboard'], { page: page ?? 1, search }))),
    );

    server.registerTool(
      'get_prestige_member',
      {
        description: "Points, palier, série et historique de prestige d'un membre. Requiert READ_COMMUNITY.",
        inputSchema: { member: memberArg },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async ({ member: raw }) => get(['ranked', 'members', await member(raw)]))),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'update_prestige_settings',
      {
        description: "Change les réglages du prestige ; seuls les champs fournis changent. L'échelle des paliers se modifie dans le dashboard. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          settings: settings.optional().describe('Mêmes noms que config dans get_prestige'),
          announce_channel: z.string().nullable().optional().describe('Salon des annonces ; null = aucun'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(async (args) => {
        const { config } = await patch(['ranked', 'config'], { ...args.settings, ...provided({ announceChannelId: channelId(args.announce_channel) }) });
        return { config };
      })),
    );

    server.registerTool(
      'adjust_prestige_points',
      {
        description: "Ajoute ou retire des points de prestige à un membre ; son palier suit. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          member: memberArg,
          delta: z.number().int().describe('Positif pour ajouter, négatif pour retirer'),
          reason: z.string().optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(async ({ member: raw, delta, reason }) => post(['ranked', 'members', await member(raw), 'adjust'], provided({ delta, reason })))),
    );

    server.registerTool(
      'set_prestige_tier_role',
      {
        description: "Associe un rôle à un palier de prestige, ou retire l'association sans role_id. Le bot donne ce rôle aux membres du palier : un rôle puissant est refusé. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          tier_key: z.string().describe('Clé du palier (ladder de get_prestige)'),
          role_id: z.string().regex(/^\d{16,20}$/).optional().describe('ID du rôle (list_roles)'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ tier_key, role_id }) => (role_id === undefined
        ? remove(['ranked', 'tier-roles', tier_key])
        : put(['ranked', 'tier-roles', tier_key], { roleId: role_id })))),
    );

    server.registerTool(
      'create_prestige_event',
      {
        description: 'Lance ou programme un événement qui multiplie les points de prestige. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          type: z.enum(RANKED_EVENT_TYPES).describe('MESSAGE_RUSH = messages, REACTION_STORM = réactions, VOCAL_TIME = vocal, CUSTOM = tout'),
          name: z.string(),
          multiplier: z.number().positive().optional().describe('2 par défaut'),
          starts_at: z.string().optional().describe('ISO 8601 avec fuseau ; tout de suite par défaut'),
          duration_minutes: z.number().int().min(5).max(1440).optional().describe('60 par défaut'),
          announce_channel: z.string().optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['ranked', 'events'], provided({
        type: args.type,
        name: args.name,
        multiplier: args.multiplier,
        startsAt: args.starts_at,
        durationMinutes: args.duration_minutes,
        announceChannelId: channelId(args.announce_channel),
      })))),
    );

    server.registerTool(
      'cancel_prestige_event',
      {
        description: 'Arrête ou déprogramme un événement de prestige. Requiert WRITE_COMMUNITY.',
        inputSchema: { event_id: z.string().describe("ID de l'événement (events de get_prestige)"), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ event_id }) => remove(['ranked', 'events', event_id]))),
    );
  }
}
