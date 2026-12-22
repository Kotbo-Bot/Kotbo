/**
 * Routes dashboard de L'Archipel.
 *
 * - GET   /archipelago         réglages, mer en cours et classement
 * - PATCH /archipelago/config  taille des mers, salon d'annonces
 */
import { Hono } from 'hono';
import type { Client } from 'discord.js';
import { parseArchipelagoSettingsPatch } from '@kotbo/shared';
import { logger } from '../../../utils/logger.js';
import { getGuildName, pushAudit } from '../../shared.js';
import { getArchipelagoSettings, updateArchipelagoSettings } from '../../../services/features/archipelago/archipelagoSettings.js';
import { archipelagoLeaderboard, getSeaOverview } from '../../../services/features/archipelago/archipelagoService.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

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
      return send(c, { error: 'Permissions insuffisantes', code: 'arc_forbidden' }, 403);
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

  return router;
}
