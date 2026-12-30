/**
 * Outils MCP - Vérification de sécurité : réglages de la vérification des arrivants.
 *
 * La route porte aussi les réglages d'avertissements et de bannissement : ils ne sortent
 * pas ici. Garder l'adresse IP ou l'appareil des membres se décide dans le dashboard.
 */
import { z } from 'zod';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const channelArg = z.string().nullable().optional();
const level = z.enum(['LINK', 'LOW', 'MEDIUM', 'HIGH']).optional();

export function registerSecurityVerificationTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, patch, channel: channelId, run } = dashboardRoutes(ctx);

  if (shouldRegister('READ_MODERATION')) {
    server.registerTool(
      'get_security_verification',
      {
        description: 'Réglages de la vérification de sécurité : mode, salons, rôle donné, niveaux et seuil. Requiert READ_MODERATION.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_MODERATION', run(async () => {
        const config: Record<string, unknown> = await get(['verification']);
        return Object.fromEntries(Object.entries(config).filter(([key]) => key.startsWith('verification')));
      })),
    );
  }

  if (shouldRegister('WRITE_MEMBERS')) {
    server.registerTool(
      'update_security_verification',
      {
        description:
          "Change les réglages de la vérification de sécurité ; seuls les champs fournis changent. Le module s'allume avec set_module_activation. Requiert WRITE_MEMBERS.",
        inputSchema: {
          mode: z.enum(['DM', 'EMBED']).optional().describe('Message privé, ou message dans un salon'),
          action: z.enum(['AUTO_LINK', 'NOTIFY_STAFF']).optional().describe('En cas de double compte : lier les comptes, ou prévenir le staff'),
          channel: channelArg.describe('Salon du message de vérification'),
          fallback_channel: channelArg.describe('Salon utilisé si les messages privés sont fermés'),
          log_channel: channelArg.describe('Salon des alertes du staff'),
          role_id: z.string().regex(/^\d{16,20}$/).nullable().optional().describe('ID du rôle donné après vérification ; un rôle puissant est refusé ; null = aucun'),
          on_join: z.boolean().optional().describe("Vérifie chaque membre à son arrivée"),
          level_command: level.describe('Exigence de la commande'),
          level_join: level.describe("Exigence à l'arrivée"),
          embed_title: z.string().optional(),
          embed_description: z.string().optional(),
          embed_color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
          warn_threshold: z.number().int().min(0).optional().describe("Avertissements qui déclenchent une vérification ; 0 = jamais"),
          warn_mode: z.enum(['FULL_AUTO', 'NOTIFY_STAFF']).optional(),
          warn_reason: z.string().optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_MEMBERS', run((args) => patch(['verification'], provided({
        verificationMode: args.mode,
        verificationAction: args.action,
        verificationChannelId: channelId(args.channel),
        verificationFallbackChannelId: channelId(args.fallback_channel),
        verificationLogChannelId: channelId(args.log_channel),
        verificationRoleId: args.role_id,
        verificationOnJoin: args.on_join,
        verificationLevelCommand: args.level_command,
        verificationLevelJoin: args.level_join,
        verificationEmbedTitle: args.embed_title,
        verificationEmbedDesc: args.embed_description,
        verificationEmbedColor: args.embed_color,
        verificationWarnThreshold: args.warn_threshold,
        verificationWarnAutoMode: args.warn_mode,
        verificationWarnReason: args.warn_reason,
      })))),
    );
  }
}
