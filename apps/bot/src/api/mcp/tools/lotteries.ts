/** Outils MCP - Loterie : brouillons, publication, tirage, demandes de tickets et lots. */
import { z } from 'zod';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const lotteryId = z.string().describe('ID de la loterie (get_lotteries)');
const channel = z.string().nullable().optional();
const record = z.record(z.string(), z.unknown());

const lotteryFields = {
  description: z.string().optional(),
  channel: channel.describe("Salon de l'annonce : nom, <#id> ou ID"),
  request_channel: channel.describe('Salon où le staff reçoit les demandes de tickets libres ; null = aucun'),
  ends_at: z.string().optional().describe('Date du tirage, ISO 8601 avec fuseau'),
  max_tickets_per_member: z.number().int().optional(),
  max_tickets: z.number().int().nullable().optional().describe('Plafond de tickets de la loterie ; null = aucun'),
  required_role_ids: z.array(z.string()).optional().describe('IDs des rôles qui donnent le droit de jouer ; vide = tout le monde'),
  wheel_animation: z.boolean().optional(),
  offers: z.array(record).optional().describe(
    'Façons d\'obtenir des tickets : {kind:"COINS",coins,tickets}, {kind:"ITEM",itemId,quantity,tickets}, {kind:"FREE",tickets} ou {kind:"CUSTOM",label,tickets} (payé hors de Discord, validé par le staff). Remplace la liste.',
  ),
  prizes: z.array(record).optional().describe(
    'Lots par rang : {kind:"COINS",coins}, {kind:"ITEM",itemId,quantity}, {kind:"ROLE",roleId} ou {kind:"CUSTOM",label}. Remplace la liste.',
  ),
  appearance: record.optional().describe('{embedColor:"#RRGGBB", imageUrl}'),
  key_name: keyName,
};

export function registerLotteryTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, put, remove, channel: channelId, member, run } = dashboardRoutes(ctx);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lotteryBody = (args: any) => provided({
    title: args.title,
    description: args.description,
    channelId: channelId(args.channel),
    requestChannelId: channelId(args.request_channel),
    endsAt: args.ends_at,
    maxTicketsPerMember: args.max_tickets_per_member,
    maxTickets: args.max_tickets,
    requiredRoleIds: args.required_role_ids,
    wheelAnimation: args.wheel_animation,
    offers: args.offers,
    prizes: args.prizes,
    appearance: args.appearance,
  });

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_lotteries',
      {
        description:
          'Loteries du serveur (50 plus récentes) : réglages, statut DRAFT/OPEN/DRAWN/CANCELLED, participants, gagnants et demandes de tickets en attente. Requiert READ_COMMUNITY.',
        inputSchema: { include_items: z.boolean().optional().describe("Ajoute les objets RPG utilisables dans une offre ou un lot, avec leur ID") },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async ({ include_items }) => {
        const { lotteries, items, economyEnabled, rpgEnabled, currency } = await get(['lotteries']);
        return { lotteries, economyEnabled, rpgEnabled, currency, ...(include_items ? { items } : {}) };
      })),
    );

    server.registerTool(
      'get_lottery_stats',
      {
        description: "Ventes d'une loterie, ou bilan des dernières loteries tirées sans lottery_id. Requiert READ_COMMUNITY.",
        inputSchema: { lottery_id: lotteryId.optional() },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(({ lottery_id }) => get(lottery_id === undefined ? ['lotteries', 'overview'] : ['lotteries', lottery_id, 'stats']))),
    );

    server.registerTool(
      'get_lottery_member',
      {
        description: "Tickets et achats d'un membre dans une loterie. Requiert READ_COMMUNITY.",
        inputSchema: { lottery_id: lotteryId, member: z.string().describe('Nom, mention ou ID du membre') },
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async ({ lottery_id, member: raw }) => get(['lotteries', lottery_id, 'members', await member(raw)]))),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'create_lottery',
      {
        description:
          'Prépare une loterie en brouillon, invisible des membres jusqu\'à publish_lottery. Requiert WRITE_COMMUNITY.',
        inputSchema: { title: z.string(), ...lotteryFields, ends_at: z.string().describe('Date du tirage, ISO 8601 avec fuseau'), max_tickets_per_member: z.number().int().describe('Tickets au plus par membre') },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['lotteries'], lotteryBody(args)))),
    );

    server.registerTool(
      'update_lottery',
      {
        description:
          "Modifie une loterie ; seuls les champs fournis changent. Une fois ouverte, seuls le texte, la date du tirage, le salon des demandes, l'animation et l'apparence bougent encore. Requiert WRITE_COMMUNITY.",
        inputSchema: { lottery_id: lotteryId, title: z.string().optional(), ...lotteryFields },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => put(['lotteries', args.lottery_id], lotteryBody(args)))),
    );

    server.registerTool(
      'publish_lottery',
      {
        description: 'Publie un brouillon dans son salon : les membres peuvent jouer. Confirme avec l\'utilisateur avant. Requiert WRITE_COMMUNITY.',
        inputSchema: { lottery_id: lotteryId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ lottery_id }) => post(['lotteries', lottery_id, 'publish']))),
    );

    server.registerTool(
      'draw_lottery',
      {
        description: "Tire au sort tout de suite une loterie ouverte, sans attendre sa date. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { lottery_id: lotteryId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ lottery_id }) => post(['lotteries', lottery_id, 'draw']))),
    );

    server.registerTool(
      'cancel_lottery',
      {
        description: "Annule une loterie ouverte et rembourse les tickets. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { lottery_id: lotteryId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ lottery_id }) => post(['lotteries', lottery_id, 'cancel']))),
    );

    server.registerTool(
      'delete_lottery_draft',
      {
        description: "Supprime un brouillon de loterie. Une loterie ouverte s'annule avec cancel_lottery. Requiert WRITE_COMMUNITY.",
        inputSchema: { lottery_id: lotteryId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ lottery_id }) => remove(['lotteries', lottery_id]))),
    );

    server.registerTool(
      'decide_lottery_request',
      {
        description: "Accepte ou refuse la demande de tickets libres d'un membre. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          lottery_id: lotteryId,
          request_id: z.string().describe('ID de la demande (requests de get_lotteries)'),
          decision: z.enum(['accept', 'reject']),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ lottery_id, request_id, decision }) => post(['lotteries', lottery_id, 'requests', request_id, decision]))),
    );

    server.registerTool(
      'settle_lottery_prize',
      {
        description:
          'Règle les lots d\'une loterie tirée : « delivered » note un lot libre comme remis, « reroll » tire un autre gagnant pour ce rang, « retry » retente la remise de tous les lots en attente. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          lottery_id: lotteryId,
          action: z.enum(['delivered', 'reroll', 'retry']),
          winner_id: z.string().optional().describe('ID du gagnant (winners de get_lotteries), sauf pour « retry »'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ lottery_id, action, winner_id }) =>
        post(action === 'retry' ? ['lotteries', lottery_id, 'retry-prizes'] : ['lotteries', lottery_id, 'winners', winner_id ?? '', action]))),
    );
  }
}
