/**
 * Routes dashboard du module Confessions.
 *
 * - GET   /confessions         réglages, dernières confessions, révélations
 * - PATCH /confessions/config  salons, délai, validation, auteur affiché
 * - POST  /confessions/panel   publie le message permanent « Se confier »
 *
 * Aucune route ne renvoie l'auteur : il ne se consulte que depuis Discord, par
 * un administrateur, et chaque consultation est gardée.
 */
import { Hono, type Context } from 'hono';
import { PermissionFlagsBits, type Client } from 'discord.js';
import prisma from '../../../utils/db.js';
import { logger } from '../../../utils/logger.js';
import { resolveGuildLocale } from '../../../utils/i18n.js';
import { checkSharedRateLimit, getGuildName, pushAudit } from '../../shared.js';
import { normalizeConfessionCooldown } from '../../../services/features/confessionPolicy.js';
import {
  checkConfessionSettings,
  loadConfessionConfig,
  saveConfessionConfig,
  type ConfessionConfig,
  type ConfessionSettingsError,
} from '../../../services/features/confessionService.js';
import { confessionPanelMessage } from '../../../services/features/confessionMessages.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

type Refusal = { code: string; message: string };

const SETTINGS_ERRORS: Record<ConfessionSettingsError, Refusal> = {
  channel_unavailable: { code: 'conf_channel_unavailable', message: 'Salon introuvable ou fermé au bot' },
  log_unavailable: { code: 'conf_log_unavailable', message: 'Salon introuvable ou fermé au bot' },
  log_not_private: { code: 'conf_log_not_private', message: 'Le journal doit être un salon distinct, invisible pour @everyone' },
  log_required: { code: 'conf_log_required', message: 'Choisis un salon de journal pour utiliser cette option' },
};

const REFUSALS = {
  forbidden: { code: 'conf_forbidden', message: 'Permissions insuffisantes' },
  adminOnly: { code: 'conf_admin_only', message: 'Seul un administrateur du serveur peut afficher les auteurs' },
  invalid: { code: 'conf_invalid', message: 'Réglages de confessions invalides' },
  guildNotFound: { code: 'conf_guild_not_found', message: 'Serveur Discord introuvable' },
  rateLimited: { code: 'conf_rate_limited', message: 'Trop d\'essais. Réessayez dans une minute.' },
} satisfies Record<string, Refusal>;

const refuse = (c: Context, status: number, refusal: Refusal): Response =>
  send(c, { error: refusal.message, code: refusal.code }, status);

const panelRateLimiter = new Map<string, number[]>();

function parseChannel(value: unknown): string | null | undefined {
  if (value === null || value === '') return null;
  return typeof value === 'string' && /^\d{17,20}$/.test(value) ? value : undefined;
}

function parseConfig(body: Record<string, unknown> | null): ConfessionConfig | null {
  const channelId = parseChannel(body?.channelId);
  const logChannelId = parseChannel(body?.logChannelId);
  const cooldownSeconds = normalizeConfessionCooldown(body?.cooldownSeconds);
  const replyCooldownSeconds = normalizeConfessionCooldown(body?.replyCooldownSeconds);
  const { showAuthor, reviewEnabled } = body ?? {};
  if (channelId === undefined || logChannelId === undefined || cooldownSeconds === null || replyCooldownSeconds === null) return null;
  if (typeof showAuthor !== 'boolean' || typeof reviewEnabled !== 'boolean') return null;
  return { channelId, logChannelId, cooldownSeconds, replyCooldownSeconds, showAuthor, reviewEnabled };
}

export function createConfessionsRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId';
  const gate = guildRoute(client);

  router.get(`${base}/confessions`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const [config, confessions, reveals] = await Promise.all([
        loadConfessionConfig(guildId),
        prisma.confession.findMany({
          where: { guildId },
          orderBy: { number: 'desc' },
          take: 50,
          select: {
            number: true, content: true, createdAt: true, deletedAt: true, status: true,
            _count: { select: { replies: { where: { deletedAt: null } } } },
          },
        }),
        prisma.confessionReveal.findMany({
          where: { guildId },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: { id: true, revealedBy: true, reason: true, replyId: true, createdAt: true, confession: { select: { number: true } } },
        }),
      ]);
      const identities = await getMemberIdentities(client, guildId, [...new Set(reveals.map((entry) => entry.revealedBy))]);
      return send(c, {
        config,
        confessions: confessions.map(({ _count, ...entry }) => ({ ...entry, replies: _count.replies })),
        reveals: reveals.map(({ confession, replyId, ...entry }) => ({
          ...entry,
          number: confession.number,
          isReply: replyId !== null,
          revealedByName: identities.get(entry.revealedBy)?.displayName ?? entry.revealedBy,
        })),
      });
    } catch (err) {
      logger.error('ConfessionsAPI', 'Error fetching confessions:', err);
      return fail(c, err, 'Erreur lors de la récupération des confessions', 'ConfessionsAPI');
    }
  });

  router.patch(`${base}/confessions/config`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) return refuse(c, 403, REFUSALS.forbidden);

    try {
      const config = parseConfig(await readBody<Record<string, unknown>>(c));
      if (!config) return refuse(c, 400, REFUSALS.invalid);
      const guild = client.guilds.cache.get(guildId);
      if (!guild) return refuse(c, 404, REFUSALS.guildNotFound);

      // Afficher les auteurs, ou déplacer le journal qui les montre, équivaut à une révélation.
      const current = await loadConfessionConfig(guildId);
      if (config.showAuthor && (!current.showAuthor || current.logChannelId !== config.logChannelId)) {
        const member = await guild.members.fetch(user.userId).catch(() => null);
        if (!member?.permissions.has(PermissionFlagsBits.Administrator)) return refuse(c, 403, REFUSALS.adminOnly);
      }
      const error = await checkConfessionSettings(guild, config);
      if (error) return refuse(c, 400, SETTINGS_ERRORS[error]);

      await saveConfessionConfig(guildId, config);
      await pushAudit(guildId, {
        user: `${user.username} (${user.userId})`,
        action: 'Mise à jour configuration Confessions',
        context: getGuildName(client, guildId),
        module: 'Confessions',
        eventType: 'Manuel',
        details: [
          `Salon : ${config.channelId ?? 'aucun'}`,
          `journal : ${config.logChannelId ?? 'aucun'}`,
          `délai : ${config.cooldownSeconds} s`,
          `délai des réponses : ${config.replyCooldownSeconds} s`,
          `validation : ${config.reviewEnabled ? 'oui' : 'non'}`,
          `auteur affiché au staff : ${config.showAuthor ? 'oui' : 'non'}`,
        ].join(', ') + '.',
        channelId: null,
      });
      return send(c, { config });
    } catch (err) {
      logger.error('ConfessionsAPI', 'Error saving confession settings:', err);
      return fail(c, err, 'Erreur lors de la mise à jour', 'ConfessionsAPI');
    }
  });

  router.post(`${base}/confessions/panel`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) return refuse(c, 403, REFUSALS.forbidden);
    if (!(await checkSharedRateLimit(`confession-panel:${guildId}`, 3, 60_000, panelRateLimiter))) {
      return refuse(c, 429, REFUSALS.rateLimited);
    }

    try {
      const guild = client.guilds.cache.get(guildId);
      if (!guild) return refuse(c, 404, REFUSALS.guildNotFound);
      const { channelId } = await loadConfessionConfig(guildId);
      const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
      if (!channel?.isSendable()) return refuse(c, 400, SETTINGS_ERRORS.channel_unavailable);

      await channel.send(confessionPanelMessage(await resolveGuildLocale(guildId, guild.preferredLocale)));
      await pushAudit(guildId, {
        user: `${user.username} (${user.userId})`,
        action: 'Message permanent Confessions',
        context: getGuildName(client, guildId),
        module: 'Confessions',
        eventType: 'Manuel',
        details: `Message permanent publié dans #${channel.name}.`,
        channelId: channel.id,
      });
      return send(c, { ok: true });
    } catch (err) {
      logger.error('ConfessionsAPI', 'Error posting confession panel:', err);
      return fail(c, err, 'Erreur lors de la publication du message', 'ConfessionsAPI');
    }
  });

  return router;
}
