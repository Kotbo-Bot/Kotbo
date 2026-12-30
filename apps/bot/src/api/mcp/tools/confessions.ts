/**
 * Outils MCP - Confessions : réglages et message permanent.
 *
 * L'auteur d'une confession ne sort jamais par ici : ni les révélations du staff, ni le
 * réglage qui affiche les auteurs dans le journal.
 */
import { z } from 'zod';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");

export function registerConfessionTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, patch, channel: channelId, run } = dashboardRoutes(ctx);

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_confessions',
      {
        description: 'Réglages des confessions et 50 dernières confessions, sans leur auteur. Requiert READ_COMMUNITY.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async () => {
        const { config, confessions } = await get(['confessions']);
        return { config, confessions };
      })),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'update_confession_settings',
      {
        description:
          "Change les réglages des confessions ; seuls les champs fournis changent. L'affichage des auteurs au staff se règle uniquement dans le dashboard. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          channel: z.string().nullable().optional().describe('Salon des confessions ; null = aucun'),
          log_channel: z.string().nullable().optional().describe('Journal du staff, invisible pour @everyone ; null = aucun'),
          cooldown_seconds: z.number().int().optional(),
          reply_cooldown_seconds: z.number().int().optional(),
          review_enabled: z.boolean().optional().describe('Le staff valide chaque confession avant publication'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(async (args) => {
        const { config } = await get(['confessions']);
        return patch(['confessions', 'config'], {
          ...config,
          ...provided({
            channelId: channelId(args.channel),
            logChannelId: channelId(args.log_channel),
            cooldownSeconds: args.cooldown_seconds,
            replyCooldownSeconds: args.reply_cooldown_seconds,
            reviewEnabled: args.review_enabled,
          }),
        });
      })),
    );

    server.registerTool(
      'publish_confession_panel',
      {
        description: 'Publie dans le salon des confessions le message permanent avec le bouton pour se confesser. Requiert WRITE_COMMUNITY.',
        inputSchema: { key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(() => post(['confessions', 'panel']))),
    );
  }
}
