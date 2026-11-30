/**
 * Routes dashboard du module Anniversaires.
 *
 * - GET   /birthdays         réglages et anniversaires des 30 prochains jours
 * - PATCH /birthdays/config  salon, rôle et message d'annonce
 * - POST  /birthdays/role    crée le rôle d'anniversaire et l'enregistre
 *
 * Aucune route n'écrit la date d'un membre : chacun saisit la sienne depuis
 * Discord. L'activation passe par la page Modules, et la garde des segments
 * ferme ces routes quand le module est éteint.
 */
import { Hono } from 'hono';
import { PermissionFlagsBits, type Client } from 'discord.js';
import { BIRTHDAY_MESSAGE_MAX, parseBirthdaySettingsPatch, type BirthdaySettingsError } from '@kotbo/shared';
import { logger } from '../../../utils/logger.js';
import { isAutoGrantableRole } from '../../../utils/adminLockPermissions.js';
import { getGuildName, pushAudit } from '../../shared.js';
import {
  countBirthdays,
  getBirthdayConfig,
  listUpcomingBirthdays,
  saveBirthdayConfig,
} from '../../../services/features/birthdayService.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import {
  acquireProvisionLock,
  ensureRole,
  missingProvisionPermissions,
  provisionCooldown,
  provisionCooldownMessage,
  releaseProvisionLock,
  startProvisionCooldown,
} from '../../../services/core/channelProvisioningService.js';
import { resolveGuildLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';
import { fail, guildRoute, readBody, send } from '../../hono/dashboard/kit.js';

const SETTINGS_ERRORS: Record<BirthdaySettingsError, string> = {
  EMPTY: 'Aucun champ à mettre à jour',
  BAD_CHANNEL: 'Le salon d\'annonce est invalide',
  BAD_ROLE: 'Le rôle d\'anniversaire est invalide',
  BAD_MESSAGE: 'Le message d\'annonce est invalide',
  MESSAGE_TOO_LONG: `Le message d'annonce ne peut pas dépasser ${BIRTHDAY_MESSAGE_MAX} caractères`,
};

export function createBirthdaysRouter(client: Client) {
  const router = new Hono();
  const base = '/api/dashboard/guilds/:guildId';
  const gate = guildRoute(client);

  /**
   * Le rôle peut-il être donné par le bot ? `null` hors du cache de ce shard,
   * où l'on ne peut pas le vérifier.
   */
  function roleManageable(guildId: string, roleId: string | null): boolean | null {
    if (!roleId) return null;
    const guild = client.guilds.cache.get(guildId);
    if (!guild) return null;
    const role = guild.roles.cache.get(roleId);
    return !!role && isAutoGrantableRole(role) && role.editable;
  }

  router.get(`${base}/birthdays`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    try {
      const [config, upcoming, total] = await Promise.all([
        getBirthdayConfig(guildId),
        listUpcomingBirthdays(guildId),
        // Seul le nombre est donné : la liste complète des dates n'a pas à quitter le bot.
        countBirthdays(guildId),
      ]);
      const identities = await getMemberIdentities(client, guildId, upcoming.map((entry) => entry.userId));
      return send(c, {
        config,
        roleManageable: roleManageable(guildId, config.roleId),
        total,
        upcoming: upcoming.map((entry) => ({
          ...entry,
          displayName: identities.get(entry.userId)?.displayName ?? null,
          avatarUrl: identities.get(entry.userId)?.avatarUrl || null,
        })),
      });
    } catch (err) {
      logger.error('BirthdaysAPI', 'Error fetching birthdays:', err);
      return fail(c, err, 'Erreur lors de la récupération des anniversaires', 'BirthdaysAPI');
    }
  });

  router.patch(`${base}/birthdays/config`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) {
      return send(c, { error: 'Permissions insuffisantes' }, 403);
    }

    try {
      const parsed = parseBirthdaySettingsPatch(await readBody<unknown>(c), guildId);
      if ('error' in parsed) return send(c, { error: SETTINGS_ERRORS[parsed.error] }, 400);

      const { patch } = parsed;
      const guild = client.guilds.cache.get(guildId);
      if (guild && patch.roleId && !guild.roles.cache.has(patch.roleId)) {
        return send(c, { error: 'Ce rôle n\'existe pas sur le serveur' }, 400);
      }
      if (guild && patch.channelId && !guild.channels.cache.has(patch.channelId)) {
        return send(c, { error: 'Ce salon n\'existe pas sur le serveur' }, 400);
      }

      const config = await saveBirthdayConfig(guildId, patch);
      await pushAudit(guildId, {
        user: `${user.username} (${user.userId})`,
        action: 'Mise à jour configuration Anniversaires',
        context: getGuildName(client, guildId),
        module: 'Anniversaires',
        eventType: 'Manuel',
        details: `Salon : ${config.channelId ?? 'aucun'}, rôle : ${config.roleId ?? 'aucun'}, message : ${config.message ? 'personnalisé' : 'par défaut'}.`,
        channelId: null,
      });
      return send(c, { config, roleManageable: roleManageable(guildId, config.roleId) });
    } catch (err) {
      logger.error('BirthdaysAPI', 'Error saving birthday config:', err);
      return fail(c, err, 'Erreur lors de la mise à jour', 'BirthdaysAPI');
    }
  });

  router.post(`${base}/birthdays/role`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    const auditUser = `${user.username ?? 'Utilisateur'} (${user.userId})`;
    if (!c.var.effectiveAccess.canManageSettings) {
      return send(c, { error: 'Permissions insuffisantes' }, 403);
    }

    const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    if (!discordGuild) {
      return send(c, { error: 'Serveur Discord introuvable.' }, 404);
    }

    const lockKey = `birthday-role:${guildId}`;
    if (!acquireProvisionLock(lockKey)) {
      return send(c, { error: 'Une création de rôle est déjà en cours sur ce serveur.' }, 409);
    }

    try {
      const cooldown = await provisionCooldown(lockKey);
      if (cooldown) {
        return send(c, { error: provisionCooldownMessage(cooldown, 'Le rôle a déjà été créé') }, 429);
      }

      const missing = await missingProvisionPermissions(discordGuild, [PermissionFlagsBits.ManageRoles]);
      if (missing.length > 0) {
        return send(c, { error: `Le bot n'a pas les permissions nécessaires : ${missing.join(', ')}.` }, 400);
      }

      // Nom dans la langue du serveur : le rôle est vu par ses membres, pas
      // par l'admin qui clique depuis le dashboard.
      const locale = await resolveGuildLocale(guildId, discordGuild.preferredLocale);
      const current = await getBirthdayConfig(guildId);

      // Un rôle neuf se range sous celui du bot et ne porte aucune permission :
      // le bot peut donc toujours le donner, contrairement à un rôle choisi.
      const { role, entry } = await ensureRole(discordGuild, {
        key: 'birthdayRole',
        existingId: current.roleId,
        name: m.bday_role_name({}, { locale }),
        color: 0xF47FFF,
        permissions: [],
        reason: m.bday_role_reason({ user: auditUser }, { locale }),
      });

      // Enregistré aussitôt : un rôle créé que la page n'enregistrerait pas
      // resterait sur le serveur sans que rien n'y renvoie.
      const config = entry.created ? await saveBirthdayConfig(guildId, { roleId: role.id }) : current;
      if (entry.created) {
        await startProvisionCooldown(lockKey, user.username ?? 'Utilisateur');
        await pushAudit(guildId, {
          user: auditUser,
          action: 'Création du rôle d\'anniversaire',
          context: getGuildName(client, guildId),
          module: 'Anniversaires',
          eventType: 'Manuel',
          details: `Rôle créé : @${role.name}`,
          channelId: null,
        });
      }

      return send(c, { config, roleManageable: roleManageable(guildId, config.roleId), created: entry.created });
    } catch (err) {
      logger.error('BirthdaysAPI', 'Error creating birthday role:', err);
      return fail(c, err, 'Erreur lors de la création du rôle d\'anniversaire', 'BirthdaysAPI');
    } finally {
      releaseProvisionLock(lockKey);
    }
  });

  return router;
}
