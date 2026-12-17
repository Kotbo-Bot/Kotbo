/**
 * Routes dashboard du module Anniversaires.
 *
 * - GET   /birthdays         réglages, 30 prochains jours, statistiques
 * - PATCH /birthdays/config  annonce, rôle, cadeau, rappel, calendrier
 * - POST  /birthdays/role    crée le rôle d'anniversaire et l'enregistre
 * - POST  /birthdays/panel   publie le message permanent d'inscription
 * - POST  /birthdays/test    envoie une annonce d'essai au nom de l'admin
 * - GET   /birthdays/calendar.png  aperçu de l'image du calendrier du mois
 *
 * Aucune route n'écrit la date d'un membre : chacun saisit la sienne depuis
 * Discord. L'activation passe par la page Modules, et la garde des segments
 * ferme ces routes quand le module est éteint.
 */
import { Hono, type Context } from 'hono';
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
import { checkSharedRateLimit, getGuildName, pushAudit } from '../../shared.js';
import {
  buildAnnouncement,
  BIRTHDAY_PATCH_REFUSALS,
  checkBirthdayPatch,
  countBirthdays,
  type BirthdayPatchRefusal,
  listGiftItems,
  getBirthdayConfig,
  getBirthdayStats,
  listUpcomingBirthdays,
  renderCalendarPreview,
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

type Refusal = { code: string; message: string };

/**
 * Refus de la route : un `code` que le dashboard traduit (`messageForApiCode`),
 * le texte français ne servant que de repli à un dashboard plus ancien.
 */
const SETTINGS_ERRORS: Record<BirthdaySettingsError, Refusal> = {
  EMPTY: { code: 'bday_empty', message: 'Aucun champ à mettre à jour' },
  BAD_CHANNEL: { code: 'bday_bad_channel', message: 'Un des salons choisis est invalide' },
  BAD_ROLE: { code: 'bday_bad_role', message: 'Le rôle d\'anniversaire est invalide' },
  BAD_MESSAGE: { code: 'bday_bad_message', message: 'Le message d\'annonce est invalide' },
  MESSAGE_TOO_LONG: { code: 'bday_message_too_long', message: `Un message ne peut pas dépasser ${BIRTHDAY_MESSAGE_MAX} caractères` },
  TOO_MANY_MESSAGES: { code: 'bday_too_many_messages', message: `Pas plus de ${BIRTHDAY_EXTRA_MESSAGES_MAX} messages de rechange` },
  BAD_HOUR: { code: 'bday_bad_hour', message: 'L\'heure d\'annonce doit être comprise entre 0 et 23' },
  BAD_COLOR: { code: 'bday_bad_color', message: 'La couleur doit s\'écrire #RRGGBB' },
  BAD_IMAGE: { code: 'bday_bad_image', message: 'L\'image doit être une adresse https' },
  BAD_TOGGLE: { code: 'bday_bad_toggle', message: 'Réglage invalide' },
  BAD_GIFT: { code: 'bday_bad_gift', message: `Le cadeau doit être compris entre 0 et ${BIRTHDAY_GIFT_MAX}` },
  BAD_ITEM: { code: 'bday_bad_item', message: 'L\'objet offert est invalide' },
};

const PATCH_REFUSAL_CODES: Record<BirthdayPatchRefusal, string> = {
  ROLE_MISSING: 'bday_role_missing',
  GIFT_ROLE_REFUSED: 'bday_gift_role_refused',
  ITEM_MISSING: 'bday_item_missing',
  CHANNEL_MISSING: 'bday_channel_missing',
};

const REFUSALS = {
  forbidden: { code: 'bday_forbidden', message: 'Permissions insuffisantes' },
  rateLimited: { code: 'bday_rate_limited', message: 'Trop d\'essais. Réessayez dans une minute.' },
  guildNotFound: { code: 'bday_guild_not_found', message: 'Serveur Discord introuvable.' },
  channelRequired: { code: 'bday_channel_required', message: 'Choisissez d\'abord un salon d\'annonce.' },
  channelUnavailable: { code: 'bday_channel_unavailable', message: 'Salon introuvable ou fermé au bot.' },
  notMember: { code: 'bday_not_member', message: 'Vous n\'êtes pas membre de ce serveur.' },
  roleBusy: { code: 'bday_role_busy', message: 'Une création de rôle est déjà en cours sur ce serveur.' },
} satisfies Record<string, Refusal>;

function refuse(c: Context, status: number, refusal: Refusal, params?: Record<string, string | number>): Response {
  return send(c, { error: refusal.message, code: refusal.code, ...(params ? { params } : {}) }, status);
}

const refusePatch = (c: Context, refusal: BirthdayPatchRefusal): Response =>
  refuse(c, 400, { code: PATCH_REFUSAL_CODES[refusal], message: BIRTHDAY_PATCH_REFUSALS[refusal] });

const PANEL_TEXT_MAX = 1000;

/**
 * Deux essais par minute et par serveur, comptés pour toutes les instances : le
 * bouton ne doit pas servir à inonder un salon. Mémoire locale sans Redis.
 */
const testRateLimiter = new Map<string, number[]>();
const panelRateLimiter = new Map<string, number[]>();
/** L'image se dessine à chaque demande : quelques aperçus par minute suffisent. */
const calendarRateLimiter = new Map<string, number[]>();

function describeConfig(config: BirthdaySettings): string {
  return [
    `Salon : ${config.channelId ?? 'aucun'}`,
    `heure : ${config.announceHour} h`,
    `rôle : ${config.roleId ?? 'aucun'}`,
    `messages : ${config.message ? 1 + config.extraMessages.length : 'par défaut'}`,
    `embed : ${config.embedEnabled ? 'oui' : 'non'}`,
    `vœux : ${config.wishButton ? 'oui' : 'non'}`,
    `message privé : ${config.dmEnabled ? 'oui' : 'non'}`,
    `rappel : ${config.reminderChannelId ?? 'aucun'}`,
    `calendrier : ${config.calendarChannelId ?? 'aucun'}`,
    `cadeau : ${config.giftCoins} pièces, ${config.giftXp} XP`,
    `boost d'XP offert : ${config.giftXpBoost > 0 ? `x${config.giftXpBoost}` : 'aucun'}`,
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
      return refuse(c, 403, REFUSALS.forbidden);
    }

    try {
      const parsed = parseBirthdaySettingsPatch(await readBody<unknown>(c), guildId);
      if ('error' in parsed) return refuse(c, 400, SETTINGS_ERRORS[parsed.error]);

      const { patch } = parsed;
      const refusal = await checkBirthdayPatch(client, guildId, patch);
      if (refusal) return refusePatch(c, refusal);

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
      return refuse(c, 403, REFUSALS.forbidden);
    }
    if (!(await checkSharedRateLimit(`bday-test:${guildId}`, 2, 60_000, testRateLimiter))) {
      return refuse(c, 429, REFUSALS.rateLimited);
    }

    try {
      const body = await readBody<unknown>(c);
      const parsed = body && typeof body === 'object' && Object.keys(body).length > 0
        ? parseBirthdaySettingsPatch(body, guildId)
        : { patch: {} };
      if ('error' in parsed) return refuse(c, 400, SETTINGS_ERRORS[parsed.error]);
      const config = { ...(await getBirthdayConfig(guildId)), ...parsed.patch };

      const guild = client.guilds.cache.get(guildId);
      if (!guild) return refuse(c, 404, REFUSALS.guildNotFound);
      if (!config.channelId) return refuse(c, 400, REFUSALS.channelRequired);
      const channel = await guild.channels.fetch(config.channelId).catch(() => null);
      if (!channel?.isSendable()) return refuse(c, 400, REFUSALS.channelUnavailable);
      const member = await guild.members.fetch(user.userId).catch(() => null);
      if (!member) return refuse(c, 400, REFUSALS.notMember);

      const locale = await resolveGuildLocale(guildId, guild.preferredLocale);
      await channel.send(buildAnnouncement({ guild, members: [member], config, locale, test: true }));
      return send(c, { ok: true });
    } catch (err) {
      logger.error('BirthdaysAPI', 'Error sending birthday test:', err);
      return fail(c, err, 'Erreur lors de l\'envoi du test', 'BirthdaysAPI');
    }
  });

  // Aperçu du calendrier : la même image que le salon, membres qui l'acceptent seulement.
  router.get(`${base}/birthdays/calendar.png`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    if (!(await checkSharedRateLimit(`bday-calendar:${guildId}`, 6, 60_000, calendarRateLimiter))) {
      return refuse(c, 429, REFUSALS.rateLimited);
    }
    try {
      const image = await renderCalendarPreview(client, guildId);
      return c.body(new Uint8Array(image), 200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
    } catch (err) {
      logger.error('BirthdaysAPI', 'Error rendering birthday calendar preview:', err);
      return fail(c, err, 'Erreur lors du rendu du calendrier', 'BirthdaysAPI');
    }
  });

  // Message permanent : les membres s'inscrivent d'un clic, sans connaître la commande.
  router.post(`${base}/birthdays/panel`, ...gate, async (c) => {
    const guildId = c.req.param('guildId');
    const user = c.var.dashboardUser;
    if (!c.var.effectiveAccess.canManageSettings) {
      return refuse(c, 403, REFUSALS.forbidden);
    }
    if (!(await checkSharedRateLimit(`bday-panel:${guildId}`, 3, 60_000, panelRateLimiter))) {
      return refuse(c, 429, REFUSALS.rateLimited);
    }

    try {
      const body = await readBody<{ channelId?: unknown; text?: unknown }>(c);
      const channelId = typeof body?.channelId === 'string' ? body.channelId : '';
      const text = typeof body?.text === 'string' ? body.text.trim().slice(0, PANEL_TEXT_MAX) : '';
      const guild = client.guilds.cache.get(guildId);
      const channel = /^\d{17,20}$/.test(channelId) ? guild?.channels.cache.get(channelId) : undefined;
      if (!guild || !channel?.isSendable()) return refuse(c, 400, REFUSALS.channelUnavailable);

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
      return refuse(c, 403, REFUSALS.forbidden);
    }

    const discordGuild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    if (!discordGuild) {
      return refuse(c, 404, REFUSALS.guildNotFound);
    }

    const lockKey = `birthday-role:${guildId}`;
    if (!acquireProvisionLock(lockKey)) {
      return refuse(c, 409, REFUSALS.roleBusy);
    }

    try {
      const cooldown = await provisionCooldown(lockKey);
      if (cooldown) {
        return refuse(c, 429, { code: 'bday_role_cooldown', message: provisionCooldownMessage(cooldown, 'Le rôle a déjà été créé') }, {
          minutes: Math.max(1, Math.ceil(cooldown.seconds / 60)),
          by: cooldown.by,
        });
      }

      const missing = await missingProvisionPermissions(discordGuild, [PermissionFlagsBits.ManageRoles]);
      if (missing.length > 0) {
        return refuse(c, 400, { code: 'bday_bot_missing_permissions', message: `Le bot n'a pas les permissions nécessaires : ${missing.join(', ')}.` }, {
          permissions: missing.join(', '),
        });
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
