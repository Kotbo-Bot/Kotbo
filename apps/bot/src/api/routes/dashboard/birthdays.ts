/**
 * Routes dashboard du module Anniversaires.
 *
 * - GET   /birthdays         réglages, 30 prochains jours, statistiques
 * - PATCH /birthdays/config  annonce, rôle, cadeau, rappel, calendrier
 * - POST  /birthdays/role    crée le rôle d'anniversaire et l'enregistre
 * - POST  /birthdays/panel   publie le message permanent d'inscription
 * - POST  /birthdays/test    envoie une annonce d'essai au nom de l'admin
 *
 * Aucune route n'écrit la date d'un membre : chacun saisit la sienne depuis
 * Discord. L'activation passe par la page Modules, et la garde des segments
 * ferme ces routes quand le module est éteint.
 */
import { Hono } from 'hono';
import { PermissionFlagsBits, type Client } from 'discord.js';
import {
  BIRTHDAY_EXTRA_MESSAGES_MAX,
  BIRTHDAY_GIFT_MAX,
  BIRTHDAY_MESSAGE_MAX,
  parseBirthdaySettingsPatch,
  type BirthdaySettings,
  type BirthdaySettingsError,
} from '@kotbo/shared';
import { logger } from '../../../utils/logger.js';
import { isAutoGrantableRole } from '../../../utils/adminLockPermissions.js';
import { checkRateLimit, getGuildName, pushAudit } from '../../shared.js';
import {
  buildAnnouncement,
  countBirthdays,
  findGiftItem,
  listGiftItems,
  getBirthdayConfig,
  getBirthdayStats,
  listUpcomingBirthdays,
  saveBirthdayConfig,
  updateBirthdayConfig,
} from '../../../services/features/birthdayService.js';
import { birthdayPanelMessage } from '../../../services/features/birthdayInteractions.js';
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
  BAD_CHANNEL: 'Un des salons choisis est invalide',
  BAD_ROLE: 'Le rôle d\'anniversaire est invalide',
  BAD_MESSAGE: 'Le message d\'annonce est invalide',
  MESSAGE_TOO_LONG: `Un message ne peut pas dépasser ${BIRTHDAY_MESSAGE_MAX} caractères`,
  TOO_MANY_MESSAGES: `Pas plus de ${BIRTHDAY_EXTRA_MESSAGES_MAX} messages de rechange`,
  BAD_HOUR: 'L\'heure d\'annonce doit être comprise entre 0 et 23',
  BAD_COLOR: 'La couleur doit s\'écrire #RRGGBB',
  BAD_IMAGE: 'L\'image doit être une adresse https',
  BAD_TOGGLE: 'Réglage invalide',
  BAD_GIFT: `Le cadeau doit être compris entre 0 et ${BIRTHDAY_GIFT_MAX}`,
  BAD_ITEM: 'L\'objet offert est invalide',
};

const CHANNEL_FIELDS = ['channelId', 'reminderChannelId', 'calendarChannelId'] as const;

const PANEL_TEXT_MAX = 1000;

/** Deux essais par minute et par serveur : le bouton ne doit pas servir à inonder un salon. */
const testRateLimiter = new Map<string, number[]>();
const panelRateLimiter = new Map<string, number[]>();

function describeConfig(config: BirthdaySettings): string {
  return [
    `Salon : ${config.channelId ?? 'aucun'}`,
    `heure : ${config.announceHour} h`,
    `rôle : ${config.roleId ?? 'aucun'}`,
    `messages : ${config.message ? 1 + config.extraMessages.length : 'par défaut'}`,
    `embed : ${config.embedEnabled ? 'oui' : 'non'}`,
    `vœux : ${config.wishButton ? 'oui' : 'non'}`,
    `rappel : ${config.reminderChannelId ?? 'aucun'}`,
    `calendrier : ${config.calendarChannelId ?? 'aucun'}`,
    `cadeau : ${config.giftCoins} pièces, ${config.giftXp} XP`,
    `rôle offert : ${config.giftRoleId ?? 'aucun'}`,
    `objet offert : ${config.giftItemId ?? 'aucun'}`,
    `dons entre membres : ${config.memberGifts ? 'oui' : 'non'}`,
  ].join(', ') + '.';
}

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
      const [config, upcoming, total, stats, giftItems] = await Promise.all([
        getBirthdayConfig(guildId),
        listUpcomingBirthdays(guildId),
        // Seul le nombre est donné : la liste complète des dates n'a pas à quitter le bot.
        countBirthdays(guildId),
        getBirthdayStats(guildId),
        listGiftItems(guildId),
      ]);
      const identities = await getMemberIdentities(client, guildId, upcoming.map((entry) => entry.userId));
      return send(c, {
        config,
        roleManageable: roleManageable(guildId, config.roleId),
        total,
        giftItems,
        memberCount: client.guilds.cache.get(guildId)?.memberCount ?? null,
        stats,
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
      const giftRole = patch.giftRoleId ? guild?.roles.cache.get(patch.giftRoleId) : undefined;
      // Un rôle offert reste acquis : jamais un rôle que le bot ne donnerait pas de lui-même.
      if (guild && patch.giftRoleId && (!giftRole || !isAutoGrantableRole(giftRole) || !giftRole.editable)) {
        return send(c, { error: 'Le bot ne peut pas offrir ce rôle' }, 400);
      }
      if (patch.giftItemId && !(await findGiftItem(guildId, patch.giftItemId))) {
        return send(c, { error: 'Cet objet n\'existe pas sur le serveur' }, 400);
      }
      if (guild && CHANNEL_FIELDS.some((field) => patch[field] && !guild.channels.cache.has(patch[field]!))) {
        return send(c, { error: 'Ce salon n\'existe pas sur le serveur' }, 400);
      }

      const config = await updateBirthdayConfig(client, guildId, patch);
      await pushAudit(guildId, {
        user: `${user.username} (${user.userId})`,
        action: 'Mise à jour configuration Anniversaires',
        context: getGuildName(client, guildId),
        module: 'Anniversaires',
        eventType: 'Manuel',
        details: describeConfig(config),
        channelId: null,
      });
      return send(c, { config, roleManageable: roleManageable(guildId, config.roleId) });
    } catch (err) {
      logger.error('BirthdaysAPI', 'Error saving birthday config:', err);
      return fail(c, err, 'Erreur lors de la mise à jour', 'BirthdaysAPI');
    }
  });

  // Annonce d'essai : les réglages du formulaire, même non enregistrés, fêtent l'admin qui clique.
  router.post(`${base}/birthdays/test`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) {
      return send(c, { error: 'Permissions insuffisantes' }, 403);
    }
    if (!checkRateLimit(testRateLimiter, guildId, 2, 60_000)) {
      return send(c, { error: 'Trop d\'essais. Réessayez dans une minute.' }, 429);
    }

    try {
      const body = await readBody<unknown>(c);
      const parsed = body && typeof body === 'object' && Object.keys(body).length > 0
        ? parseBirthdaySettingsPatch(body, guildId)
        : { patch: {} };
      if ('error' in parsed) return send(c, { error: SETTINGS_ERRORS[parsed.error] }, 400);
      const config = { ...(await getBirthdayConfig(guildId)), ...parsed.patch };

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return send(c, { error: 'Serveur Discord introuvable.' }, 404);
      if (!config.channelId) return send(c, { error: 'Choisissez d\'abord un salon d\'annonce.' }, 400);
      const channel = await guild.channels.fetch(config.channelId).catch(() => null);
      if (!channel?.isSendable()) return send(c, { error: 'Salon introuvable ou fermé au bot.' }, 400);
      const member = await guild.members.fetch(user.userId).catch(() => null);
      if (!member) return send(c, { error: 'Vous n\'êtes pas membre de ce serveur.' }, 400);

      const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
      await channel.send(buildAnnouncement({ guild, members: [member], config, locale, test: true }));
      return send(c, { ok: true });
    } catch (err) {
      logger.error('BirthdaysAPI', 'Error sending birthday test:', err);
      return fail(c, err, 'Erreur lors de l\'envoi du test', 'BirthdaysAPI');
    }
  });

  // Message permanent : les membres s'inscrivent d'un clic, sans connaître la commande.
  router.post(`${base}/birthdays/panel`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) {
      return send(c, { error: 'Permissions insuffisantes' }, 403);
    }
    if (!checkRateLimit(panelRateLimiter, guildId, 3, 60_000)) {
      return send(c, { error: 'Trop de publications. Réessayez dans une minute.' }, 429);
    }

    try {
      const body = await readBody<{ channelId?: unknown; text?: unknown }>(c);
      const channelId = typeof body?.channelId === 'string' ? body.channelId : '';
      const text = typeof body?.text === 'string' ? body.text.trim().slice(0, PANEL_TEXT_MAX) : '';
      const guild = client.guilds.cache.get(guildId);
      const channel = /^\d{17,20}$/.test(channelId) ? guild?.channels.cache.get(channelId) : undefined;
      if (!guild || !channel?.isSendable()) return send(c, { error: 'Salon introuvable ou fermé au bot.' }, 400);

      const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
      await channel.send(birthdayPanelMessage(locale, text || null));
      await pushAudit(guildId, {
        user: `${user.username} (${user.userId})`,
        action: 'Message d\'inscription Anniversaires',
        context: getGuildName(client, guildId),
        module: 'Anniversaires',
        eventType: 'Manuel',
        details: `Message permanent publié dans #${channel.name}${text ? ' (texte personnalisé)' : ''}.`,
        channelId: channel.id,
      });
      return send(c, { ok: true });
    } catch (err) {
      logger.error('BirthdaysAPI', 'Error posting birthday panel:', err);
      return fail(c, err, 'Erreur lors de la publication du message', 'BirthdaysAPI');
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
