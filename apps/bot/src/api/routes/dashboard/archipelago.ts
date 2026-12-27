/**
 * Routes dashboard de L'Archipel.
 *
 * - GET   /archipelago         réglages, mer en cours et classement
 * - PATCH /archipelago/config  taille des mers, salon d'annonces
 * - GET   /archipelago/chart           bateaux, krakens, rôdeurs, noms : ce qui se pose sur le fond
 * - GET   /archipelago/chart.webp      fond de la carte ; `?area=x,y,zoom` en détaille une part
 *   Pour les deux, `?fog=off` lève le brouillard
 * - POST  /archipelago/close           referme la mer en cours
 * - GET   /archipelago/purses/:userId  doublons d'un membre
 * - POST  /archipelago/purses/:userId  en donner ou en retirer
 */
import { Hono, type Context } from 'hono';
import type { Client } from 'discord.js';
import { parseArchipelagoSettingsPatch, parseChartArea, parseDoubloonGrant } from '@kotbo/shared';
import { logger } from '../../../utils/logger.js';
import { resolveGuildLocale } from '../../../utils/i18n.js';
import { checkSharedRateLimit, getGuildName, pushAudit } from '../../shared.js';
import { announceSea } from '../../../services/features/archipelago/archipelagoAnnounce.js';
import { chartLife, renderChartImage } from '../../../services/features/archipelago/archipelagoChart.js';
import { krakens } from '../../../services/features/archipelago/archipelagoEngine.js';
import { foesOf } from '../../../services/features/archipelago/archipelagoFoes.js';
import { whaleCell } from '../../../services/features/archipelago/archipelagoMap.js';
import { sceneOf } from '../../../services/features/archipelago/archipelagoTown.js';
import { getArchipelagoSettings, updateArchipelagoSettings } from '../../../services/features/archipelago/archipelagoSettings.js';
import { archipelagoLeaderboard, closeSea, getDoubloons, getSeaChart, getSeaOverview, grantDoubloons, sailorNames } from '../../../services/features/archipelago/archipelagoService.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

/** Dessiner la mer entière prend une à deux secondes au bot. */
const chartRateLimiter = new Map<string, number[]>();
const CHARTS_PER_MINUTE = 12;
const DETAILS_PER_MINUTE = 40;
const USER_ID_RE = /^\d{17,20}$/;
const FORBIDDEN = { error: 'Permissions insuffisantes', code: 'arc_forbidden' } as const;
const NO_SEA = { error: 'Aucune mer ouverte', code: 'arc_no_sea' } as const;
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
      // Serveur absent du cache : le salon n'est pas vérifiable, il pourrait appartenir à un autre serveur.
      const channels = client.guilds.cache.get(guildId)?.channels.cache;
      if (patch.announceChannelId && !channels?.has(patch.announceChannelId)) {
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

  // Toute la carte d'un coup gâche le jeu : lever le brouillard est réservé à qui règle le module.
  const wantsReveal = (c: Context) => c.req.query('fog') === 'off';
  const chartInput = ({ sea, progress, dayKey }: NonNullable<Awaited<ReturnType<typeof getSeaChart>>>, revealed: boolean) => ({
    sea,
    discovered: revealed ? new Set(sea.cells.keys()) : progress.discovered,
    lit: progress.lit,
    looted: progress.looted,
    krakens: krakens(sea, progress),
    scene: sceneOf(sea, progress, dayKey),
  });

  router.get(`${base}/chart`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const revealed = wantsReveal(c);
    if (revealed && !c.var.effectiveAccess.canManageSettings) return send(c, FORBIDDEN, 403);
    try {
      const chart = await getSeaChart(guildId);
      if (!chart) return send(c, NO_SEA, 404);
      const names = await sailorNames(guildId, chart.crew.map((mate) => mate.userId));
      const crew = chart.crew.map((mate) => ({ ...mate, name: names.get(mate.userId) || mate.userId }));
      return send(c, chartLife(chartInput(chart, revealed), crew, whaleCell(chart.sea, chart.dayKey), foesOf(chart.sea, chart.dayKey, Date.now())));
    } catch (err) {
      logger.error('ArchipelagoAPI', 'Error reading archipelago chart:', err);
      return fail(c, err, 'Erreur lors du dessin de la carte', 'ArchipelagoAPI');
    }
  });

  router.get(`${base}/chart.webp`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const revealed = wantsReveal(c);
    if (revealed && !c.var.effectiveAccess.canManageSettings) return send(c, FORBIDDEN, 403);
    const area = parseChartArea(c.req.query('area'));
    const [kind, max] = area ? ['detail', DETAILS_PER_MINUTE] as const : ['chart', CHARTS_PER_MINUTE] as const;
    if (!(await checkSharedRateLimit(`archipelago-${kind}:${guildId}`, max, 60_000, chartRateLimiter))) {
      return send(c, { error: 'Trop de requêtes, réessaie dans une minute', code: 'arc_rate_limited' }, 429);
    }
    try {
      const chart = await getSeaChart(guildId);
      if (!chart) return send(c, NO_SEA, 404);
      const image = await renderChartImage(chartInput(chart, revealed), area ?? undefined);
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
