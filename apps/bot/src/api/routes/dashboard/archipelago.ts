/**
 * Routes dashboard de L'Archipel.
 *
 * - GET   /archipelago         réglages, mer en cours et classement
 * - PATCH /archipelago/config  taille des mers, salon d'annonces
 * - GET   /archipelago/chart.webp      carte entière ; `?fog=off` lève le brouillard
 * - POST  /archipelago/close           referme la mer en cours
 * - GET   /archipelago/purses/:userId  doublons d'un membre
 * - POST  /archipelago/purses/:userId  en donner ou en retirer
 */
import { Hono } from 'hono';
import type { Client } from 'discord.js';
import { parseArchipelagoSettingsPatch, parseDoubloonGrant } from '@kotbo/shared';
import { logger } from '../../../utils/logger.js';
import { resolveGuildLocale } from '../../../utils/i18n.js';
import { checkSharedRateLimit, getGuildName, pushAudit } from '../../shared.js';
import { announceSea } from '../../../services/features/archipelago/archipelagoAnnounce.js';
import { renderChartImage } from '../../../services/features/archipelago/archipelagoChart.js';
import { krakenLives } from '../../../services/features/archipelago/archipelagoEngine.js';
import { getArchipelagoSettings, updateArchipelagoSettings } from '../../../services/features/archipelago/archipelagoSettings.js';
import { archipelagoLeaderboard, closeSea, getDoubloons, getSeaChart, getSeaOverview, grantDoubloons, sailorNames } from '../../../services/features/archipelago/archipelagoService.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

/** Dessiner la mer entière prend une à deux secondes au bot. */
const chartRateLimiter = new Map<string, number[]>();
const CHARTS_PER_MINUTE = 12;
const USER_ID_RE = /^\d{17,20}$/;
const FORBIDDEN = { error: 'Permissions insuffisantes', code: 'arc_forbidden' } as const;
const BAD_MEMBER = { error: 'Membre invalide', code: 'arc_bad_member' } as const;

export function createArchipelagoRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId/archipelago';
  const gate = guildRoute(client);

  router.get(base, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const [config, sea] = await Promise.all([
        getArchipelagoSettings(guildId),
        getSeaOverview(guildId),
      ]);
      const ranking = sea ? await archipelagoLeaderboard(guildId, sea.number) : [];
      const identities = await getMemberIdentities(client, guildId, ranking.map((entry) => entry.userId));
      return send(c, {
        config,
        sea,
        leaderboard: ranking.map((entry) => ({
          ...entry,
          displayName: identities.get(entry.userId)?.displayName ?? null,
          avatarUrl: identities.get(entry.userId)?.avatarUrl || null,
        })),
      });
    } catch (err) {
      logger.error('ArchipelagoAPI', 'Error fetching archipelago:', err);
      return fail(c, err, 'Erreur lors de la récupération de L\'Archipel', 'ArchipelagoAPI');
    }
  });

  router.patch(`${base}/config`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) {
      return send(c, FORBIDDEN, 403);
    }
    try {
      const patch = parseArchipelagoSettingsPatch(await readBody<unknown>(c));
      if (!patch) return send(c, { error: 'Réglages invalides', code: 'arc_bad_settings' }, 400);
      const guild = client.guilds.cache.get(guildId);
      if (guild && patch.announceChannelId && !guild.channels.cache.has(patch.announceChannelId)) {
        return send(c, { error: 'Ce salon n\'existe plus sur le serveur', code: 'arc_channel_missing' }, 400);
      }

      const config = await updateArchipelagoSettings(guildId, patch);
      await pushAudit(guildId, {
        user: `${user.username} (${user.userId})`,
        action: 'Mise à jour configuration L\'Archipel',
        context: getGuildName(client, guildId),
        module: 'L\'Archipel',
        eventType: 'Manuel',
        details: `Taille des mers : ${config.seaSize}, salon d'annonces : ${config.announceChannelId ?? 'salon de jeu'}.`,
        channelId: null,
      });
      return send(c, { config });
    } catch (err) {
      logger.error('ArchipelagoAPI', 'Error saving archipelago config:', err);
      return fail(c, err, 'Erreur lors de la mise à jour', 'ArchipelagoAPI');
    }
  });

  router.get(`${base}/chart.webp`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    // Toute la carte d'un coup gâche le jeu : réservé à qui le règle.
    const revealed = c.req.query('fog') === 'off';
    if (revealed && !c.var.effectiveAccess.canManageSettings) return send(c, FORBIDDEN, 403);
    if (!(await checkSharedRateLimit(`archipelago-chart:${guildId}`, CHARTS_PER_MINUTE, 60_000, chartRateLimiter))) {
      return send(c, { error: 'Trop de requêtes, réessaie dans une minute', code: 'arc_rate_limited' }, 429);
    }
    try {
      const chart = await getSeaChart(guildId);
      if (!chart) return send(c, { error: 'Aucune mer ouverte', code: 'arc_no_sea' }, 404);
      const { sea, progress, crew } = chart;
      const names = await sailorNames(guildId, crew.map((mate) => mate.userId));
      const image = await renderChartImage({
        sea,
        discovered: revealed ? new Set(sea.cells.keys()) : progress.discovered,
        lit: progress.lit,
        looted: progress.looted,
        krakenLives: krakenLives(sea, progress),
        others: crew.map(({ userId, position, sail }) => ({ position, sail, name: names.get(userId) || userId })),
      });
      return c.body(new Uint8Array(image), 200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store' });
    } catch (err) {
      logger.error('ArchipelagoAPI', 'Error rendering archipelago chart:', err);
      return fail(c, err, 'Erreur lors du dessin de la carte', 'ArchipelagoAPI');
    }
  });

  router.post(`${base}/close`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) return send(c, FORBIDDEN, 403);
    try {
      // Le numéro vu à l'écran : une mer ouverte entre-temps ne se referme pas par erreur.
      const body = await readBody<{ number?: unknown }>(c);
      const sea = await getSeaOverview(guildId);
      if (!sea || sea.number !== body?.number || !(await closeSea(guildId, sea.number))) {
        return send(c, { error: 'Cette mer est déjà terminée', code: 'arc_sea_ended' }, 409);
      }
      await pushAudit(guildId, {
        user: `${user.username} (${user.userId})`,
        action: 'Mer de L\'Archipel refermée',
        context: getGuildName(client, guildId),
        module: 'L\'Archipel',
        eventType: 'Manuel',
        details: `Mer de ${sea.name}, explorée à ${sea.percent} %.`,
        channelId: null,
      });
      const locale = await resolveGuildLocale(guildId, client.guilds.cache.get(guildId)?.preferredLocale);
      // Sans attendre : le dessin et Discord ne doivent pas retenir la réponse.
      void announceSea(client, { guildId, seaNumber: sea.number, seaName: sea.name, news: 'CLOSED', locale })
        .catch((err) => logger.error('ArchipelagoAPI', 'Error announcing closed sea:', err));
      return send(c, { ok: true });
    } catch (err) {
      logger.error('ArchipelagoAPI', 'Error closing archipelago sea:', err);
      return fail(c, err, 'Erreur lors de la fermeture de la mer', 'ArchipelagoAPI');
    }
  });

  router.get(`${base}/purses/:userId`, ...gate, async (c) => {
    const { guildId, userId } = c.req.param();
    if (!USER_ID_RE.test(userId)) return send(c, BAD_MEMBER, 400);
    try {
      return send(c, { doubloons: await getDoubloons(guildId, userId) });
    } catch (err) {
      logger.error('ArchipelagoAPI', 'Error fetching archipelago purse:', err);
      return fail(c, err, 'Erreur lors de la lecture des doublons', 'ArchipelagoAPI');
    }
  });

  router.post(`${base}/purses/:userId`, ...gate, async (c) => {
    const { guildId, userId } = c.req.param();
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) return send(c, FORBIDDEN, 403);
    if (!USER_ID_RE.test(userId)) return send(c, BAD_MEMBER, 400);
    try {
      const amount = parseDoubloonGrant(await readBody<unknown>(c));
      if (amount === null) return send(c, { error: 'Montant invalide', code: 'arc_bad_amount' }, 400);
      const doubloons = await grantDoubloons(guildId, userId, amount);
      await pushAudit(guildId, {
        user: `${user.username} (${user.userId})`,
        action: amount > 0 ? 'Doublons donnés' : 'Doublons retirés',
        context: getGuildName(client, guildId),
        module: 'L\'Archipel',
        eventType: 'Manuel',
        details: `${amount > 0 ? '+' : ''}${amount} pour ${userId}, nouveau solde : ${doubloons}.`,
        channelId: null,
      });
      return send(c, { doubloons });
    } catch (err) {
      logger.error('ArchipelagoAPI', 'Error changing archipelago purse:', err);
      return fail(c, err, 'Erreur lors de la modification des doublons', 'ArchipelagoAPI');
    }
  });

  return router;
}
