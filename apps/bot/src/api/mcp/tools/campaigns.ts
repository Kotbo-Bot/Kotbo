/**
 * Outils MCP - Campagnes : préparation, ciblage, lancement et bilan.
 *
 * L'envoi vers d'autres serveurs reste réservé au dashboard : une clé vaut pour un serveur.
 */
import { z } from 'zod';
import { provided, refuseTool } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const campaignId = z.string().describe('ID de la campagne (get_campaigns)');

const audienceFields = {
  role_ids: z.array(z.string()).optional().describe('IDs des rôles ciblés ; vide = tout le serveur'),
  exclude_role_ids: z.array(z.string()).optional(),
  min_level: z.number().int().nullable().optional(),
  min_tenure_days: z.number().int().nullable().optional().describe('Ancienneté minimale en jours'),
  inactive_days: z.number().int().nullable().optional().describe('Seulement les membres inactifs depuis ce nombre de jours'),
};

const step = z.object({
  offset_minutes: z.number().int().optional().describe('Décalage par rapport à la date de départ, négatif pour un teaser ; 0 par défaut'),
  delivery: z.enum(['CHANNEL', 'DM']).optional().describe("CHANNEL par défaut ; DM = message privé à l'audience"),
  channel: z.string().optional().describe('Salon, obligatoire pour CHANNEL'),
  content: z.string(),
  embed: z.object({
    title: z.string().optional(),
    description: z.string().optional(),
    imageUrl: z.string().optional(),
    color: z.string().optional().describe('#RRGGBB'),
  }).optional(),
});

const campaignFields = {
  description: z.string().nullable().optional(),
  starts_at: z.string().nullable().optional().describe('Date de départ, ISO 8601 avec fuseau'),
  ...audienceFields,
  invite_code: z.string().nullable().optional().describe("Invitation dont on mesure l'usage"),
  key_name: keyName,
};

export function registerCampaignTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, patch, remove, channel: channelId, run } = dashboardRoutes(ctx);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const audienceBody = (args: any) => provided({
    audienceRoleIds: args.role_ids,
    audienceExcludeRoleIds: args.exclude_role_ids,
    audienceMinLevel: args.min_level,
    audienceMinTenureDays: args.min_tenure_days,
    audienceInactiveDays: args.inactive_days,
  });
  const stepBody = ({ offset_minutes, delivery = 'CHANNEL', channel, content, embed }: z.infer<typeof step>) => {
    if (delivery === 'CHANNEL' && !channel) return refuseTool('Une étape en salon a besoin de channel.');
    return provided({ offsetMinutes: offset_minutes ?? 0, delivery, channelId: channelId(channel), content, embed });
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const campaignBody = (args: any) => provided({
    name: args.name,
    description: args.description,
    startAt: args.starts_at,
    ...audienceBody(args),
    inviteCode: args.invite_code,
    steps: args.steps?.map(stepBody),
  });

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_campaigns',
      {
        description: "Campagnes du serveur avec leurs étapes et leur statut, ou bilan d'une campagne avec campaign_id. Requiert READ_COMMUNITY.",
        inputSchema: { campaign_id: campaignId.optional() },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(({ campaign_id }) => get(campaign_id === undefined ? ['campaigns'] : ['campaigns', campaign_id, 'report']))),
    );

    server.registerTool(
      'check_campaign_audience',
      {
        description: 'Compte les membres que toucherait un ciblage, avec un échantillon. À faire avant de lancer une campagne en messages privés. Requiert READ_COMMUNITY.',
        inputSchema: audienceFields,
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run((args) => post(['campaigns', 'audience-preview'], audienceBody(args)))),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'create_campaign',
      {
        description: "Prépare une campagne en brouillon : rien ne part avant launch_campaign. Requiert WRITE_COMMUNITY.",
        inputSchema: { name: z.string(), steps: z.array(step).min(1), ...campaignFields },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['campaigns'], campaignBody(args)))),
    );

    server.registerTool(
      'update_campaign',
      {
        description: 'Modifie une campagne ; seuls les champs fournis changent. Les étapes ne se modifient qu\'en brouillon. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          campaign_id: campaignId,
          name: z.string().optional(),
          steps: z.array(step).min(1).optional().describe('Remplace toutes les étapes'),
          ...campaignFields,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => patch(['campaigns', args.campaign_id], campaignBody(args)))),
    );

    server.registerTool(
      'launch_campaign',
      {
        description: "Programme une campagne : ses étapes partiront à leur heure. Confirme avec l'utilisateur avant, en rappelant l'audience. Requiert WRITE_COMMUNITY.",
        inputSchema: { campaign_id: campaignId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ campaign_id }) => post(['campaigns', campaign_id, 'status'], { status: 'SCHEDULED' }))),
    );

    server.registerTool(
      'cancel_campaign',
      {
        description: 'Arrête une campagne : les étapes restantes ne partent pas. Avec back_to_draft, la remet en brouillon si rien n\'est encore parti. Requiert WRITE_COMMUNITY.',
        inputSchema: { campaign_id: campaignId, back_to_draft: z.boolean().optional(), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ campaign_id, back_to_draft }) =>
        post(['campaigns', campaign_id, 'status'], { status: back_to_draft ? 'DRAFT' : 'CANCELLED' }))),
    );

    server.registerTool(
      'delete_campaign',
      {
        description: "Supprime une campagne et son bilan. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { campaign_id: campaignId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ campaign_id }) => remove(['campaigns', campaign_id]))),
    );
  }
}
