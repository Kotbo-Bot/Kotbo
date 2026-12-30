/** Outils MCP - L'Archipel : mer en cours, réglages et doublons. */
import { z } from 'zod';
import { ARCHIPELAGO_GRANT_MAX, ARCHIPELAGO_SEA_SIZES } from '@kotbo/shared';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const memberArg = z.string().describe('Nom, mention ou ID du membre');

export function registerArchipelagoTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, patch, channel: channelId, member, run } = dashboardRoutes(ctx);

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_archipelago',
      {
        description: "L'Archipel : réglages, avancée de la mer en cours et classement. Avec member, ajoute les doublons de ce membre. Requiert READ_COMMUNITY.",
        inputSchema: { member: memberArg.optional() },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async ({ member: raw }) => {
        const overview = await get(['archipelago']);
        if (raw === undefined) return overview;
        const userId = await member(raw);
        return { ...overview, member: { userId, ...(await get(['archipelago', 'purses', userId])) } };
      })),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'update_archipelago_settings',
      {
        description: "Change les réglages de L'Archipel ; seuls les champs fournis changent. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          sea_size: z.enum(ARCHIPELAGO_SEA_SIZES).optional().describe('Taille des prochaines mers'),
          announce_channel: z.string().nullable().optional().describe('Salon des annonces ; null = salon de jeu'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ sea_size, announce_channel }) =>
        patch(['archipelago', 'config'], provided({ seaSize: sea_size, announceChannelId: channelId(announce_channel) })))),
    );

    server.registerTool(
      'close_archipelago_sea',
      {
        description: "Referme la mer en cours pour que la prochaine partie en ouvre une neuve. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { number: z.number().int().describe('Numéro de la mer en cours (sea.number de get_archipelago)'), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ number }) => post(['archipelago', 'close'], { number }))),
    );

    server.registerTool(
      'adjust_archipelago_doubloons',
      {
        description: "Donne ou retire des doublons, la monnaie de L'Archipel. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          member: memberArg,
          amount: z.number().int().min(-ARCHIPELAGO_GRANT_MAX).max(ARCHIPELAGO_GRANT_MAX).describe('Positif pour donner, négatif pour retirer'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(async ({ member: raw, amount }) => post(['archipelago', 'purses', await member(raw)], { amount }))),
    );
  }
}
