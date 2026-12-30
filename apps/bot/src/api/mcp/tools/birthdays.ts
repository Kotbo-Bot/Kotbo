/**
 * Outils MCP du module Anniversaires.
 *
 * Aucun outil ne lit ni n'écrit la date d'un membre en particulier : chacun
 * saisit la sienne depuis Discord. L'agent voit les réglages, le nombre
 * d'inscrits et les anniversaires des prochains jours des seuls membres qui
 * acceptent d'être montrés : une clé MCP peut servir un outil hors du staff.
 */
import {
  BIRTHDAY_EXTRA_MESSAGES_MAX,
  BIRTHDAY_GIFT_MAX,
  XP_BOOST_MAX_MULTIPLIER,
  BIRTHDAY_MESSAGE_MAX,
  parseBirthdaySettingsPatch,
} from '@kotbo/shared';
import { z } from 'zod';
import {
  countBirthdays,
  getBirthdayConfig,
  getBirthdayStats,
  listUpcomingBirthdays,
  updateBirthdayConfig,
  checkBirthdayPatch,
  BIRTHDAY_PATCH_REFUSALS,
} from '../../../services/features/birthdayService.js';
import { getMemberIdentities } from '../../../services/moderation/memberIdentityService.js';
import { isAutoGrantableRole } from '../../../utils/adminLockPermissions.js';
import { type McpToolContext, err, ok, toolError } from '../toolkit.js';

const CHANNEL = z.string().nullable().optional();

export function registerBirthdayTools(ctx: McpToolContext) {
  const { server, guildId, client, shouldRegister, guard, audit, toolMeta } = ctx;

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_birthdays',
      {
        description:
          "Lit le module Anniversaires : réglages (salon, heure, messages, rôle, cadeau, rappel, calendrier), nombre d'inscrits, courbe des inscriptions et anniversaires des 30 prochains jours des membres qui acceptent d'apparaître dans le calendrier. Requiert READ_COMMUNITY.",
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', async () => {
        try {
          const [config, upcoming, total, stats] = await Promise.all([
            getBirthdayConfig(guildId),
            listUpcomingBirthdays(guildId, undefined, { onlyVisible: true }),
            countBirthdays(guildId),
            getBirthdayStats(guildId),
          ]);
          const identities = await getMemberIdentities(client, guildId, upcoming.map((entry) => entry.userId));
          return ok({
            config,
            total,
            stats,
            upcoming: upcoming.map((entry) => ({
              userId: entry.userId,
              name: identities.get(entry.userId)?.displayName ?? null,
              day: entry.day,
              month: entry.month,
              inDays: entry.inDays,
            })),
          });
        } catch (e) {
          return toolError(e);
        }
      })
    );
  }

  if (!shouldRegister('WRITE_COMMUNITY')) return;

  server.registerTool(
    'update_birthday_config',
    {
      description:
        "Modifie les réglages du module Anniversaires. Seuls les champs fournis changent ; null retire un salon, un rôle ou un texte. Ne touche jamais à la date d'un membre. Requiert WRITE_COMMUNITY.",
      inputSchema: {
        channel_id: CHANNEL.describe("Salon d'annonce (ID)"),
        role_id: z.string().nullable().optional().describe("Rôle porté 24 h le jour de l'anniversaire (ID)"),
        message: z.string().max(BIRTHDAY_MESSAGE_MAX).nullable().optional().describe('Message principal, avec {user}, {nom}, {serveur}'),
        extra_messages: z.array(z.string().max(BIRTHDAY_MESSAGE_MAX)).max(BIRTHDAY_EXTRA_MESSAGES_MAX).optional().describe('Messages tirés au sort avec le principal'),
        group_message: z.string().max(BIRTHDAY_MESSAGE_MAX).nullable().optional().describe('Message quand plusieurs membres sont fêtés le même jour, avec {users}'),
        announce_hour: z.number().int().min(0).max(23).optional().describe("Heure locale de l'annonce"),
        embed_enabled: z.boolean().optional(),
        embed_color: z.string().nullable().optional().describe('Couleur #RRGGBB'),
        image_url: z.string().nullable().optional().describe('Image ou GIF en https'),
        wish_button: z.boolean().optional().describe('Bouton « Souhaiter un bon anniversaire »'),
        dm_enabled: z.boolean().optional().describe('Message privé au membre le jour J'),
        dm_message: z.string().max(BIRTHDAY_MESSAGE_MAX).nullable().optional().describe('Texte du message privé, avec {user}, {nom}, {serveur} ; vide : texte par défaut'),
        reminder_channel_id: CHANNEL.describe('Salon du staff prévenu la veille (ID)'),
        calendar_channel_id: CHANNEL.describe('Salon du calendrier du mois (ID)'),
        gift_coins: z.number().int().min(0).max(BIRTHDAY_GIFT_MAX).optional(),
        gift_xp: z.number().int().min(0).max(BIRTHDAY_GIFT_MAX).optional(),
        gift_xp_boost: z.number().min(0).max(XP_BOOST_MAX_MULTIPLIER).optional().describe(`Boost d'XP personnel de 24 h le jour J (1,1 à ${XP_BOOST_MAX_MULTIPLIER}) ; 0 : aucun`),
        gift_role_id: z.string().nullable().optional().describe("Rôle gardé, offert le jour de l'anniversaire (ID)"),
        gift_item_id: z.string().nullable().optional().describe('Objet de boutique offert le jour de l\'anniversaire (ID)'),
        member_gifts: z.boolean().optional().describe('Les membres offrent de leurs pièces depuis l\'annonce'),
        key_name: z.string().optional().describe("Nom de la clé MCP (pour l'audit)"),
      },
      _meta: toolMeta,
    },
    guard('WRITE_COMMUNITY', async (input) => {
      const names: Record<string, string> = {
        channel_id: 'channelId',
        role_id: 'roleId',
        message: 'message',
        extra_messages: 'extraMessages',
        group_message: 'groupMessage',
        announce_hour: 'announceHour',
        embed_enabled: 'embedEnabled',
        embed_color: 'embedColor',
        image_url: 'imageUrl',
        wish_button: 'wishButton',
        dm_enabled: 'dmEnabled',
        dm_message: 'dmMessage',
        reminder_channel_id: 'reminderChannelId',
        calendar_channel_id: 'calendarChannelId',
        gift_coins: 'giftCoins',
        gift_xp: 'giftXp',
        gift_xp_boost: 'giftXpBoost',
        gift_role_id: 'giftRoleId',
        gift_item_id: 'giftItemId',
        member_gifts: 'memberGifts',
      };
      const body = Object.fromEntries(
        Object.entries(input as Record<string, unknown>)
          .filter(([key, value]) => key in names && value !== undefined)
          .map(([key, value]) => [names[key], value]),
      );

      const parsed = parseBirthdaySettingsPatch(body, guildId);
      if ('error' in parsed) return err(`Réglage refusé : ${parsed.error}.`);

      const { patch } = parsed;
      const refusal = await checkBirthdayPatch(client, guildId, patch);
      if (refusal) return err(`${BIRTHDAY_PATCH_REFUSALS[refusal]}.`);
      // Le dashboard enregistre ce rôle avec un avertissement à l'écran ; ici, personne ne le verrait.
      const role = patch.roleId ? client.guilds.cache.get(guildId)?.roles.cache.get(patch.roleId) : undefined;
      if (role && (!isAutoGrantableRole(role) || !role.editable)) return err('Le bot ne peut pas donner ce rôle.');

      try {
        const config = await updateBirthdayConfig(client, guildId, patch);
        await audit((input as { key_name?: string }).key_name, 'Configuration Anniversaires (MCP)', 'Anniversaires', `Champs : ${Object.keys(patch).join(', ')}`);
        return ok({ ok: true, config });
      } catch (e) {
        return toolError(e);
      }
    })
  );
}
