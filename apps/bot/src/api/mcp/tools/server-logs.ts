/**
 * Outils MCP - Logs : salons et réglages des journaux Discord.
 *
 * Le journal se lit avec search_audit_logs. La recherche dans le texte des messages n'est
 * pas exposée : elle couvre aussi des salons privés.
 */
import { z } from 'zod';
import { LOG_EVENT_CATEGORIES, LOG_FORMATS, LOG_MESSAGE_CACHE_HOURS } from '@kotbo/shared';
import { provided, refuseTool } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

type EventConfig = { eventType: string; enabled: boolean; channelId: string | null };

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const eventType = z.string().describe('Type de journal (events de get_server_logs)');
const logChannel = z.string().nullable().optional().describe('Nom, <#id> ou ID du salon ; null = salon par défaut');

export function registerServerLogTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, put, channel: channelId, run } = dashboardRoutes(ctx);

  if (shouldRegister('READ_MODERATION')) {
    server.registerTool(
      'get_server_logs',
      {
        description:
          "Réglages des journaux Discord : types publiés et leur salon, salon par famille, format. Pour lire le journal lui-même : search_audit_logs. Requiert READ_MODERATION.",
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_MODERATION', run(async () => {
        const [{ configs, moduleChannels }, settings] = await Promise.all([get(['logs', 'event-configs']), get(['logs', 'settings'])]);
        return { settings, events: configs, moduleChannels };
      })),
    );
  }

  if (shouldRegister('WRITE_MEMBERS')) {
    server.registerTool(
      'update_server_log_events',
      {
        description: 'Active, coupe ou redirige des types de journal ; les autres ne changent pas. Requiert WRITE_MEMBERS.',
        inputSchema: {
          events: z.array(z.object({ type: eventType, enabled: z.boolean().optional(), channel: logChannel })).min(1),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(async ({ events }: { events: Array<{ type: string; enabled?: boolean; channel?: string | null }> }) => {
        const { configs } = await get(['logs', 'event-configs']) as { configs: EventConfig[] };
        return put(['logs', 'event-configs'], {
          configs: events.map(({ type, enabled, channel }) => {
            const current = configs.find((config) => config.eventType === type) ?? refuseTool(`Type de journal inconnu : ${type}.`);
            return { ...current, ...provided({ enabled, channelId: channelId(channel) }) };
          }),
        });
      })),
    );

    server.registerTool(
      'update_server_log_settings',
      {
        description: 'Change le format des journaux, le salon de chaque famille et la mémoire des messages ; seuls les champs fournis changent. Requiert WRITE_MEMBERS.',
        inputSchema: {
          format: z.enum(LOG_FORMATS).optional(),
          attachment_copy: z.boolean().optional().describe('Garde une copie des pièces jointes supprimées'),
          message_cache_hours: z.number().int().refine((hours) => (LOG_MESSAGE_CACHE_HOURS as readonly number[]).includes(hours)).optional()
            .describe(`Durée de mémoire des messages : ${LOG_MESSAGE_CACHE_HOURS.join(', ')}`),
          category_channels: z.array(z.object({ category: z.enum(LOG_EVENT_CATEGORIES), channel: logChannel })).optional()
            .describe('Salon par famille ; les familles absentes ne changent pas'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(async (args) => {
        const families = args.category_channels as Array<{ category: string; channel?: string | null }> | undefined;
        const categoryChannels = families && {
          ...(await get(['logs', 'settings'])).categoryChannels,
          ...Object.fromEntries(families.map(({ category, channel }) => [category, channelId(channel ?? null)])),
        };
        return put(['logs', 'settings'], provided({
          format: args.format,
          attachmentCopy: args.attachment_copy,
          messageCacheHours: args.message_cache_hours,
          categoryChannels,
        }));
      })),
    );

    server.registerTool(
      'test_server_log',
      {
        description: "Envoie un message d'essai là où partirait un journal de ce type. Requiert WRITE_MEMBERS.",
        inputSchema: { type: eventType, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run(({ type }) => post(['logs', 'event-configs', type, 'test']))),
    );
  }
}
