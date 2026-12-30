/** Outils MCP - Drops : réglages généraux, réglages par récompense et historique. */
import { z } from 'zod';
import { DROP_TYPES } from '@kotbo/shared';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const dropType = z.enum(DROP_TYPES as [string, ...string[]]);
const mode = { enabled: z.boolean().optional(), minAmount: z.number().int().optional(), maxAmount: z.number().int().optional() };

export function registerDropTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, put, channel: channelId, run } = dashboardRoutes(ctx);

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_drops',
      {
        description: 'Réglages des drops, généraux et par type de récompense, avec le bilan de la semaine. Requiert READ_COMMUNITY.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(() => get(['drops']))),
    );

    server.registerTool(
      'get_drop_history',
      {
        description: "Historique des drops, du plus récent au plus ancien, ou gagnants d'un drop avec drop_id. Requiert READ_COMMUNITY.",
        inputSchema: {
          drop_id: z.string().optional(),
          type: dropType.optional(),
          before: z.string().optional().describe('Page suivante : createdAt du dernier drop reçu'),
        },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(({ drop_id, type, before }) =>
        (drop_id === undefined ? get(['drops', 'history'], { type, before }) : get(['drops', 'history', drop_id])))),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'update_drop_settings',
      {
        description: "Change les réglages communs à tous les drops ; seuls les champs fournis changent. Le module s'allume avec set_module_activation. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          channel: z.string().nullable().optional().describe('Salon par défaut ; null = aucun'),
          mention_role_id: z.string().nullable().optional().describe('ID du rôle prévenu ; null = aucun'),
          mention_jackpot_only: z.boolean().optional(),
          lifetime_minutes: z.number().int().optional().describe('Durée pendant laquelle un drop se ramasse'),
          delete_after_minutes: z.number().int().optional().describe('Suppression du message après clôture ; 0 = jamais'),
          jackpot_enabled: z.boolean().optional(),
          jackpot_chance: z.number().int().optional().describe('Un drop sur N est un jackpot'),
          jackpot_multiplier: z.number().optional(),
          daily_limit: z.number().int().optional().describe('Ramassages par membre sur 24 h ; 0 = sans limite'),
          min_member_days: z.number().int().optional().describe('Ancienneté minimale en jours ; 0 = aucune'),
          required_role_id: z.string().nullable().optional().describe('ID du rôle exigé pour ramasser ; null = aucun'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => put(['drops'], provided({
        dropChannelId: channelId(args.channel),
        dropMentionRoleId: args.mention_role_id,
        dropMentionJackpotOnly: args.mention_jackpot_only,
        dropLifetimeMinutes: args.lifetime_minutes,
        dropDeleteAfterMinutes: args.delete_after_minutes,
        dropJackpotEnabled: args.jackpot_enabled,
        dropJackpotChance: args.jackpot_chance,
        dropJackpotMultiplier: args.jackpot_multiplier,
        dropClaimRules: provided({
          dailyLimit: args.daily_limit,
          minMemberDays: args.min_member_days,
          requiredRoleId: args.required_role_id,
        }),
      })))),
    );

    server.registerTool(
      'update_drop_type',
      {
        description: "Change les réglages d'un type de récompense ; seuls les champs fournis changent. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          type: dropType,
          enabled: z.boolean().optional(),
          channel: z.string().nullable().optional().describe('Salon propre à ce type ; null = salon par défaut'),
          interval_minutes: z.number().int().optional().describe('Écart moyen entre deux drops'),
          first: z.object(mode).optional().describe('Drop pour le premier qui clique'),
          race: z.object({ ...mode, winnerCount: z.number().int().optional() }).optional().describe('Drop pour les N premiers'),
          window: z.object({ ...mode, durationMinutes: z.number().int().optional() }).optional().describe('Drop ouvert à tous pendant une durée'),
          activity: z.object({ minMessages: z.number().int().optional(), windowMinutes: z.number().int().optional() }).optional()
            .describe('Messages récents exigés avant un drop ; minMessages 0 = pas de condition'),
          items: z.array(z.object({ itemId: z.string(), weight: z.number().int() })).optional().describe('Pour RPG_ITEM : objets possibles et leur part du tirage. Remplace la liste.'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => put(['drops', args.type], provided({
        enabled: args.enabled,
        channelId: channelId(args.channel),
        intervalMinutes: args.interval_minutes,
        first: args.first,
        race: args.race,
        window: args.window,
        activity: args.activity,
        items: args.items,
      })))),
    );
  }
}
