/**
 * Configuration des tickets par l'API REST : types, panneau, macros et chiffres.
 * L'authentification et les droits sont posés par `ticketsRestApi.ts`.
 */
import { parseKbArticleInput } from '../../services/features/ticketKbService.js';
import type { Hono } from 'hono';
import type { Client } from 'discord.js';
import type { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { auditApi, fail, readBody, SNOWFLAKE, type TicketsApiEnv } from './ticketsRestApi.js';
import { listTicketPanelTypes, sendTicketSetupEmbed } from '../../services/features/ticketService.js';
import { sanitizeTicketType } from '../../services/features/ticketTypeInput.js';
import { parseMacroInput } from '../../services/features/ticketMacroService.js';
import { autoGrantRoleRefusal } from './elevatedPermissions.js';
import { getTicketStats } from '../../services/features/ticketStatsService.js';
import { getSatisfactionTrend } from '../../services/features/ticketSatisfactionService.js';

export const CONFIG_RESOURCES = ['ticket-types', 'ticket-panel', 'ticket-macros', 'ticket-articles', 'ticket-stats', 'ticket-satisfaction'];

/** Le type finit dans les `customId` Discord, découpés sur `:`. */
const TYPE_ID = /^[\w-]{1,80}$/;
/** Un menu déroulant Discord n'a pas plus de 25 entrées. */
const MAX_TYPES = 25;

export function registerTicketConfigRoutes(router: Hono<TicketsApiEnv>, client: Client): void {
  const base = '/api/v1/:guildId';

  const rawTypes = async (guildId: string): Promise<Array<Record<string, unknown>>> => {
    const guild = await prisma.guild.findUnique({ where: { id: guildId }, select: { ticketTypes: true } });
    return Array.isArray(guild?.ticketTypes) ? (guild.ticketTypes as Array<Record<string, unknown>>) : [];
  };
  const saveTypes = (guildId: string, types: unknown[]) =>
    prisma.guild.update({ where: { id: guildId }, data: { ticketTypes: types as Prisma.InputJsonValue } });

  /** Un salon de panneau : du serveur, où l'on écrit, et jamais celui des alertes de la cellule de suivi. */
  const panelChannelAllowed = async (guildId: string, channelId: string): Promise<boolean> => {
    const channel = client.guilds.cache.get(guildId)?.channels.cache.get(channelId);
    if (!channel?.isTextBased()) return false;
    const wellbeing = await prisma.wellbeingConfig.findUnique({ where: { guildId }, select: { alertChannelId: true } });
    return wellbeing?.alertChannelId !== channelId;
  };

  router.get(`${base}/ticket-types`, async (c) => {
    const guild = await prisma.guild.findUnique({ where: { id: c.var.guildId } });
    return c.json({ data: guild ? listTicketPanelTypes(guild as unknown as Record<string, unknown>) : [] });
  });

  router.put(`${base}/ticket-types/:typeId`, async (c) => {
    const typeId = c.req.param('typeId');
    if (!TYPE_ID.test(typeId)) return fail(c, 400, 'invalid_params', 'Identifiant de type : lettres, chiffres, « _ » ou « - ».');
    const types = await rawTypes(c.var.guildId);
    const index = types.findIndex((t) => t.id === typeId);
    if (index === -1 && types.length >= MAX_TYPES) return fail(c, 409, 'conflict', `${MAX_TYPES} types au maximum.`);
    const input = await readBody(c);
    // Les champs absents gardent leur valeur : le corps complète le type existant.
    const type = sanitizeTicketType({ ...types[index], ...input, id: typeId }, index === -1 ? types.length : index);
    if (type.panelChannelId && !(await panelChannelAllowed(c.var.guildId, type.panelChannelId))) {
      return fail(c, 400, 'invalid_params', 'panelChannelId doit être un salon textuel de ce serveur.');
    }
    await saveTypes(c.var.guildId, index === -1 ? [...types, type] : types.map((t, i) => (i === index ? type : t)));
    await auditApi(c, 'Type de ticket enregistré par API', typeId);
    return c.json({ data: type }, index === -1 ? 201 : 200);
  });

  router.delete(`${base}/ticket-types/:typeId`, async (c) => {
    const typeId = c.req.param('typeId');
    const types = await rawTypes(c.var.guildId);
    const kept = types.filter((t) => t.id !== typeId);
    if (kept.length === types.length) return fail(c, 404, 'not_found', 'Type introuvable.');
    await saveTypes(c.var.guildId, kept);
    await auditApi(c, 'Type de ticket supprimé par API', typeId);
    return c.body(null, 204);
  });

  const readPanel = async (guildId: string) => {
    const g = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { ticketChannelId: true, ticketEmbedType: true, ticketEmbedTitle: true, ticketEmbedDesc: true, ticketEmbedButtonText: true, ticketEmbedColor: true },
    });
    return g && {
      channelId: g.ticketChannelId,
      style: g.ticketEmbedType,
      title: g.ticketEmbedTitle,
      description: g.ticketEmbedDesc,
      buttonText: g.ticketEmbedButtonText,
      color: g.ticketEmbedColor,
    };
  };

  router.get(`${base}/ticket-panel`, async (c) => c.json({ data: await readPanel(c.var.guildId) }));

  router.patch(`${base}/ticket-panel`, async (c) => {
    const input = await readBody(c);
    const data: Prisma.GuildUpdateInput = {};
    const invalid: string[] = [];
    const take = (field: string, valid: (v: string) => boolean, set: (v: string) => void) => {
      if (input[field] === undefined) return;
      const value = input[field];
      if (typeof value === 'string' && valid(value)) set(value);
      else invalid.push(field);
    };
    const upTo = (max: number) => (v: string) => v.trim().length > 0 && v.length <= max;
    take('style', (v) => v === 'BUTTONS' || v === 'DROPDOWN', (v) => { data.ticketEmbedType = v; });
    take('title', upTo(256), (v) => { data.ticketEmbedTitle = v; });
    take('description', upTo(4000), (v) => { data.ticketEmbedDesc = v; });
    take('buttonText', upTo(80), (v) => { data.ticketEmbedButtonText = v; });
    take('color', (v) => /^#[0-9a-fA-F]{6}$/.test(v), (v) => { data.ticketEmbedColor = v; });
    take('channelId', (v) => SNOWFLAKE.test(v), (v) => { data.ticketChannelId = v; });
    if (typeof data.ticketChannelId === 'string' && !(await panelChannelAllowed(c.var.guildId, data.ticketChannelId))) invalid.push('channelId');
    if (invalid.length > 0) return fail(c, 400, 'invalid_params', `Valeur refusée : ${invalid.join(', ')}.`);
    await prisma.guild.update({ where: { id: c.var.guildId }, data });
    await auditApi(c, 'Panneau de tickets modifié par API', Object.keys(data).join(', '));
    return c.json({ data: await readPanel(c.var.guildId) });
  });

  router.post(`${base}/ticket-panel/send`, async (c) => {
    const input = await readBody(c);
    const typeId = typeof input.typeId === 'string' && input.typeId ? input.typeId : undefined;
    const guild = await prisma.guild.findUnique({ where: { id: c.var.guildId } });
    const channelId = typeId
      ? guild && listTicketPanelTypes(guild as unknown as Record<string, unknown>).find((t) => t.id === typeId)?.panelChannelId
      : guild?.ticketChannelId;
    if (!channelId || !(await panelChannelAllowed(c.var.guildId, channelId))) {
      return fail(c, 409, 'conflict', "Aucun salon de panneau utilisable n'est configuré.");
    }
    await sendTicketSetupEmbed(client, c.var.guildId, typeId);
    await auditApi(c, 'Panneau de tickets envoyé par API', typeId ?? '');
    return c.json({ data: { channelId } }, 201);
  });

  /** Une macro donne son rôle à l'auteur du ticket : même refus que les outils MCP. */
  const macroRoleRefusal = async (guildId: string, roleId: string | null) =>
    (roleId ? autoGrantRoleRefusal(client, guildId, roleId) : null);

  router.get(`${base}/ticket-macros`, async (c) => {
    const data = await prisma.ticketMacro.findMany({ where: { guildId: c.var.guildId }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
    return c.json({ data });
  });

  router.post(`${base}/ticket-macros`, async (c) => {
    const parsed = parseMacroInput(await readBody(c));
    if ('error' in parsed) return fail(c, 400, 'invalid_params', parsed.error);
    const refusal = await macroRoleRefusal(c.var.guildId, parsed.data.addRoleId);
    if (refusal) return fail(c, 403, 'forbidden', refusal);
    const macro = await prisma.ticketMacro.create({ data: { guildId: c.var.guildId, ...parsed.data } });
    await auditApi(c, 'Macro créée par API', macro.id);
    return c.json({ data: macro }, 201);
  });

  router.patch(`${base}/ticket-macros/:macroId`, async (c) => {
    const existing = await prisma.ticketMacro.findFirst({ where: { id: c.req.param('macroId'), guildId: c.var.guildId } });
    if (!existing) return fail(c, 404, 'not_found', 'Macro introuvable.');
    const parsed = parseMacroInput({ ...existing, ...(await readBody(c)) });
    if ('error' in parsed) return fail(c, 400, 'invalid_params', parsed.error);
    const refusal = parsed.data.addRoleId === existing.addRoleId ? null : await macroRoleRefusal(c.var.guildId, parsed.data.addRoleId);
    if (refusal) return fail(c, 403, 'forbidden', refusal);
    const macro = await prisma.ticketMacro.update({ where: { id: existing.id }, data: parsed.data });
    await auditApi(c, 'Macro modifiée par API', macro.id);
    return c.json({ data: macro });
  });

  router.delete(`${base}/ticket-macros/:macroId`, async (c) => {
    const { count } = await prisma.ticketMacro.deleteMany({ where: { id: c.req.param('macroId'), guildId: c.var.guildId } });
    if (count === 0) return fail(c, 404, 'not_found', 'Macro introuvable.');
    await auditApi(c, 'Macro supprimée par API', c.req.param('macroId'));
    return c.body(null, 204);
  });

  router.get(`${base}/ticket-articles`, async (c) => {
    const data = await prisma.ticketKbArticle.findMany({ where: { guildId: c.var.guildId }, orderBy: [{ position: 'asc' }, { title: 'asc' }] });
    return c.json({ data });
  });

  router.post(`${base}/ticket-articles`, async (c) => {
    const parsed = parseKbArticleInput(await readBody(c));
    if ('error' in parsed) return fail(c, 400, 'invalid_params', parsed.error);
    const article = await prisma.ticketKbArticle.create({ data: { guildId: c.var.guildId, ...parsed.data } });
    await auditApi(c, 'Article créé par API', article.id);
    return c.json({ data: article }, 201);
  });

  router.patch(`${base}/ticket-articles/:articleId`, async (c) => {
    const existing = await prisma.ticketKbArticle.findFirst({ where: { id: c.req.param('articleId'), guildId: c.var.guildId } });
    if (!existing) return fail(c, 404, 'not_found', 'Article introuvable.');
    const parsed = parseKbArticleInput(await readBody(c), existing);
    if ('error' in parsed) return fail(c, 400, 'invalid_params', parsed.error);
    const article = await prisma.ticketKbArticle.update({ where: { id: existing.id }, data: parsed.data });
    await auditApi(c, 'Article modifié par API', article.id);
    return c.json({ data: article });
  });

  router.delete(`${base}/ticket-articles/:articleId`, async (c) => {
    const { count } = await prisma.ticketKbArticle.deleteMany({ where: { id: c.req.param('articleId'), guildId: c.var.guildId } });
    if (count === 0) return fail(c, 404, 'not_found', 'Article introuvable.');
    await auditApi(c, 'Article supprimé par API', c.req.param('articleId'));
    return c.body(null, 204);
  });

  router.get(`${base}/ticket-stats`, async (c) => {
    const guild = await prisma.guild.findUnique({ where: { id: c.var.guildId }, select: { timezone: true } });
    return c.json({ data: await getTicketStats(c.var.guildId, Number(c.req.query('days')) || 30, guild?.timezone || 'Europe/Paris') });
  });

  router.get(`${base}/ticket-satisfaction`, async (c) => {
    const days = Math.min(90, Math.max(7, Math.trunc(Number(c.req.query('days'))) || 30));
    return c.json({ data: await getSatisfactionTrend(c.var.guildId, days) });
  });
}
