/** Outils MCP - write community new (permission WRITE_COMMUNITY). */
import { createCustomForm, deleteCustomForm } from '../../../services/features/customFormService.js';
import { assertGuildForm, createCustomEvent, deleteEvent } from '../../../services/features/eventService.js';
import { followCustomEventUpdate, publishCustomEventAnnouncement } from '../../../services/features/customEventDiscord.js';
import { buildEventUpdate } from '../../../services/features/customEventUpdate.js';
import { deleteGuildQuest, saveGuildQuest } from '../../../services/features/rpg/rpgQuestService.js';
import { RPG_QUEST_OBJECTIVES, type RpgQuestInput } from '../../../services/features/rpg/rpgQuestPolicy.js';
import { QUEST_REWARD_TYPES, readQuestRewards } from '../../../services/features/rpg/rpgQuestRules.js';
import { createGiveaway, deleteGiveaway, endGiveaway, refreshActiveGiveaways, rerollGiveaway } from '../../../services/features/giveawayService.js';
import { normalizeConditions, type GiveawayCondition } from '../../../services/features/giveawayConditions.js';
import { AUTO_RESPONSE_MAX_COOLDOWN_SECONDS, invalidateAutoResponseCacheAcrossShards } from '../../../services/features/autoResponseService.js';
import prisma from '../../../utils/db.js';
import { sanitizeCustomCss, sanitizeFormTheme } from '../../../utils/formCustomization.js';
import { Prisma } from '@prisma/client';
import { ChannelType, EmbedBuilder } from 'discord.js';
import { z } from 'zod';
import { CUSTOM_EVENT_MAX_ENTRIES, CUSTOM_EVENT_REMINDER_MINUTES, XP_BOOST_TASK_MAX_HOURS, isScheduledTaskType, scheduledXpBoostFields } from '@kotbo/shared';
import { type McpToolContext, err, ok, resolveChannel, toolError } from '../toolkit.js';

import { assertFirstKillRole } from '../../../services/features/rpg/rpgFirstKillService.js';
import { regexProblem } from '../../../utils/safeRegex.js';
import { reloadScheduleAcrossShards, scheduledTaskTargetError } from '../../../services/system/scheduleService.js';
import nodeCron from 'node-cron';

/**
 * Types de tâches planifiées ouverts au MCP : tous, sauf l'envoi de message,
 * dont les outils ne portent ni le texte ni l'embed.
 */
const MCP_SCHEDULED_TASK_TYPES = ['CHANNEL_RESET', 'SERVER_BACKUP', 'DATA_EXPORT', 'LAUNCH_GIVEAWAY', 'CHANNEL_LOCK', 'CHANNEL_UNLOCK', 'LAUNCH_XP_BOOST'] as const;
/** Types dont le message (`notice`) est posté après l'action, dans le salon visé. */
const isChannelNoticeType = (type: string) => type === 'CHANNEL_LOCK' || type === 'CHANNEL_UNLOCK';
const scheduledTaskTypeDescription = 'LAUNCH_GIVEAWAY lance un modèle de giveaway (giveaway_template_id), dans target_id ou à défaut le salon du modèle ; CHANNEL_LOCK et CHANNEL_UNLOCK ferment et rouvrent le salon target_id (l\'ouverture ne lève que les fermetures planifiées, notice est posté après) ; LAUNCH_XP_BOOST lance un boost d\'XP nommé comme la tâche (xp_boost_multiplier, xp_boost_hours), annoncé dans target_id s\'il est donné';
const questObjective = z.enum(RPG_QUEST_OBJECTIVES);
const questConditionsSchema = z.record(z.string(), z.unknown()).optional().describe(
  'Filtres : channelIds, excludeChannelIds, categoryIds, roleIds, excludeRoleIds, minLength, keywords[], requireAttachment, requireLink, requireMention, weekdays[0-6], hourFrom, hourTo',
);
const questRewardsSchema = z.array(z.record(z.string(), z.unknown())).optional().describe(
  `Récompenses libres, types ${QUEST_REWARD_TYPES.join('/')} : {type:"LEVEL_XP",amount} {type:"ROLE",roleId,durationHours?} {type:"ITEM",itemId,quantity} {type:"GIVEAWAY_ENTRY",giveawayId} {type:"MESSAGE",content,channelId?} (variables {user} {quest} {target})`,
);


/** Délai d'une réponse automatique, commun à la création et à la mise à jour. */
const autoResponseCooldownSchema = {
  cooldown_seconds: z.number().int().min(0).max(AUTO_RESPONSE_MAX_COOLDOWN_SECONDS).optional()
    .describe('Délai minimum entre deux déclenchements sur un message, en secondes (0 = aucun). Conseillé pour un mot courant.'),
  cooldown_scope: z.enum(['CHANNEL', 'MEMBER']).optional().describe('Délai compté par salon (CHANNEL, par défaut) ou par membre (MEMBER)'),
};

/** Places et rappel d'un événement personnalisé, communs à la création et à la mise à jour. */
const customEventSettingsSchema = {
  max_entries: z.number().int().min(0).max(CUSTOM_EVENT_MAX_ENTRIES).optional().describe('Nombre de places (0 = pas de limite)'),
  reminder_minutes: z.number().int()
    .refine((minutes) => minutes === 0 || (CUSTOM_EVENT_REMINDER_MINUTES as readonly number[]).includes(minutes), 'Délai de rappel non proposé')
    .optional()
    .describe(`Rappel aux inscrits dans le salon d'annonce, en minutes avant le début : ${CUSTOM_EVENT_REMINDER_MINUTES.join(', ')}, ou 0 pour aucun`),
};

type QuestionInput = { id?: string; label: string; type: string; required?: boolean; placeholder?: string; options?: string[] };

export function registerWriteCommunityNewTools(ctx: McpToolContext) {
  const { server, guildId, client, shouldRegister, guard, audit, toolMeta, ownerId } = ctx;

  // ── WRITE_COMMUNITY (NEW) ──────────────────────────────────────────────────
  if (shouldRegister('WRITE_COMMUNITY')) {
    // 1. create_custom_event
    server.registerTool(
      'create_custom_event',
      {
        description: 'Crée un événement personnalisé (base de données et optionnellement sur Discord avec annonce).',
        inputSchema: {
          title: z.string().describe("Titre de l'événement"),
          description: z.string().optional().describe("Description de l'événement"),
          start_time: z.string().describe("Date/heure de début (format ISO, ex: 2026-06-30T18:00:00Z)"),
          end_time: z.string().optional().describe("Date/heure de fin (format ISO)"),
          location: z.string().default('Discord').describe("Lieu de l'événement"),
          announcement_channel: z.string().optional().describe("Nom ou ID du salon d'annonce"),
          form_id: z.string().optional().describe("ID du formulaire d'inscription lié"),
          create_discord_event: z.boolean().default(true).describe("Créer un événement Discord officiel natif"),
          ...customEventSettingsSchema,
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ title, description, start_time, end_time, location, announcement_channel, form_id, create_discord_event, max_entries, reminder_minutes, key_name }) => {
        let announceChId: string | undefined;
        if (announcement_channel) {
          const resolved = resolveChannel(guildId, client, announcement_channel);
          if (resolved.ok) announceChId = resolved.channel.id;
        }

        try {
          const event = await createCustomEvent(client, guildId, {
            title,
            description,
            announcementChannelId: announceChId,
            formId: form_id,
            startTime: start_time,
            endTime: end_time,
            createDiscordEvent: create_discord_event,
            location,
            maxEntries: max_entries,
            reminderMinutes: reminder_minutes,
          });

          // Publier l'annonce s'il y a un salon
          if (event && announceChId) {
            await publishCustomEventAnnouncement(client, event.id).catch(() => null);
          }

          await audit(key_name, 'Création événement MCP', title, `Type: CUSTOM | Début: ${start_time}`);
          return ok({ ok: true, eventId: event?.id ?? null, title });
        } catch (e) {
          return toolError(e, "Erreur lors de la création de l'événement");
        }
      })
    );

    // 2. create_custom_form
    server.registerTool(
      'create_custom_form',
      {
        description: 'Crée un formulaire de A à Z avec questions structurées.',
        inputSchema: {
          name: z.string().describe('Nom du formulaire'),
          description: z.string().optional().describe('Description du formulaire'),
          is_recruitment: z.boolean().default(false).describe("Indique s'il s'agit d'un formulaire de recrutement"),
          requires_discord_auth: z.boolean().default(false).describe('Exiger une connexion Discord pour soumettre'),
          theme: z.record(z.unknown()).optional().describe('Thème visuel (couleurs, bannière, police…)'),
          custom_css: z.string().nullable().optional().describe('CSS personnalisé (sanitisé côté serveur)'),
          hierarchy_id: z.string().optional().describe("ID de la hiérarchie staff (ex: Modération, Animation) à associer si formulaire de recrutement : détermine le rôle attribué à l'embauche"),
          questions: z.array(z.object({
            id: z.string().optional().describe('Identifiant unique de la question (généré automatiquement si omis)'),
            label: z.string().describe('Intitulé de la question'),
            type: z.enum(['text', 'paragraph', 'select', 'checkbox', 'discord_connect']).default('text'),
            required: z.boolean().default(true),
            placeholder: z.string().optional(),
            options: z.array(z.string()).optional().describe("Options (obligatoire si type == 'select')"),
          })).default([]).describe('Liste des questions'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ name, description, is_recruitment, requires_discord_auth, theme, custom_css, hierarchy_id, questions, key_name }) => {
        try {
          if (hierarchy_id) {
            const hierarchy = await prisma.staffHierarchy.findFirst({ where: { id: hierarchy_id, guildId } });
            if (!hierarchy) return err('Hiérarchie introuvable pour ce serveur');
          }

          const mappedFields = questions.map((q: QuestionInput, i: number) => ({
            id: q.id || q.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30) || `field_${i}`,
            label: q.label,
            type: q.type === 'text' ? 'short_text'
                : q.type === 'select' ? 'dropdown'
                : q.type === 'checkbox' ? 'checkboxes'
                : q.type === 'discord_connect' ? 'discord_connect'
                : 'paragraph',
            required: q.required ?? true,
            description: q.placeholder || undefined,
            options: q.options || undefined,
            sectionIndex: 0,
          }));

          const form = await createCustomForm(guildId, {
            name,
            description,
            isRecruitment: is_recruitment,
            requiresDiscordAuth: requires_discord_auth,
            theme: sanitizeFormTheme(theme),
            customCss: sanitizeCustomCss(custom_css),
            hierarchyId: hierarchy_id,
            structure: {
              title: name,
              description: description || undefined,
              fields: mappedFields,
            },
          });

          await audit(key_name, 'Création formulaire MCP', name, `Questions: ${questions.length}`);
          return ok({ ok: true, formId: form.id, name, fieldsCreated: mappedFields.length });
        } catch (e) {
          return toolError(e, 'Erreur lors de la création du formulaire');
        }
      })
    );

    // 3. create_announcement
    server.registerTool(
      'create_announcement',
      {
        description: 'Envoie une annonce structurée sous forme d\'Embed Discord dans un salon.',
        inputSchema: {
          channel: z.string().describe('Salon cible (nom, mention ou ID)'),
          title: z.string().describe('Titre de l\'annonce'),
          description: z.string().describe('Contenu de l\'annonce (markdown autorisé)'),
          color: z.string().default('#5865F2').describe('Couleur hexadécimale de l\'embed (ex: #ff0000)'),
          mention: z.enum(['none', 'everyone', 'here', 'role']).default('none').describe('Mention à inclure'),
          role_mention: z.string().optional().describe('Nom ou ID du rôle à mentionner (si mention == "role")'),
          image_url: z.string().optional().describe('URL d\'une image à intégrer dans l\'embed'),
          thumbnail_url: z.string().optional().describe('URL d\'une miniature à intégrer dans l\'embed'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ channel, title, description, color, mention, role_mention, image_url, thumbnail_url, key_name }) => {
        const resolved = resolveChannel(guildId, client, channel);
        if (!resolved.ok) return resolved.response;

        const embed = new EmbedBuilder()
          .setTitle(title)
          .setDescription(description)
          .setColor(color.startsWith('#') ? (color as `#${string}`) : `#${color}`)
          .setTimestamp();

        if (image_url) embed.setImage(image_url);
        if (thumbnail_url) embed.setThumbnail(thumbnail_url);

        let content = '';
        if (mention === 'everyone') content = '@everyone';
        else if (mention === 'here') content = '@here';
        else if (mention === 'role' && role_mention) {
          const guild = client.guilds.cache.get(guildId);
          const role = guild?.roles.cache.find(r => r.id === role_mention || r.name.toLowerCase() === role_mention.toLowerCase());
          if (role) content = `<@&${role.id}>`;
        }

        try {
          const sent = await resolved.channel.send({ content, embeds: [embed] });
          if (resolved.channel.type === ChannelType.GuildAnnouncement) {
            await sent.crosspost().catch(() => null);
          }

          await audit(key_name, 'Annonce MCP', title, `Salon: #${resolved.channel.name}`);
          return ok({ ok: true, messageId: sent.id, channelId: resolved.channel.id });
        } catch (e) {
          return toolError(e, "Erreur lors de l'envoi de l'annonce");
        }
      })
    );

    // 4. create_giveaway / create_giveway
    // Un seul objet à plat plutôt qu'une union : l'IA lit mieux un schéma simple.
    // `normalizeConditions` valide le détail et écarte ce qui est invalide.
    const conditionSchema = z.object({
      type: z.enum([
        'roles_all', 'roles_any', 'roles_none', 'account_age', 'member_age', 'booster', 'avatar', 'banner',
        'server_tag', 'topgg_vote', 'nickname_contains', 'status_contains', 'messages', 'voice_minutes',
        'invites', 'level', 'xp', 'coins', 'reputation', 'in_guild',
      ]),
      roleIds: z.array(z.string()).optional().describe('roles_all / roles_any / roles_none : IDs de rôles'),
      days: z.number().int().optional().describe('account_age / member_age : ancienneté minimale en jours'),
      min: z.number().int().optional().describe('messages, voice_minutes (minutes), invites (encore présents), level, xp, coins, reputation : seuil minimum'),
      period: z.enum(['total', '7d', '30d', 'since_start']).optional().describe('messages / voice_minutes : période comptée'),
      mode: z.enum(['required', 'excluded']).optional().describe('booster : réservé aux boosters ou exclus'),
      text: z.string().optional().describe('nickname_contains / status_contains : texte exigé'),
      guildId: z.string().optional().describe('in_guild : ID de l\'autre serveur (le bot doit y être)'),
      group: z.string().optional().describe('Même valeur = groupe « au moins une de ces conditions » (OU). Sans groupe, la condition est obligatoire.'),
    });
    const conditionsField = z.array(conditionSchema).max(15).optional().describe(
      'Conditions de participation. Absent à la création = reprend le filtre du serveur ; [] = ouvert à tous. Toutes obligatoires, sauf celles qui partagent un `group`.',
    );

    const giveawayInputSchema = {
      channel: z.string().describe('Salon cible'),
      prize: z.string().describe('Lot à gagner'),
      winner_count: z.number().int().min(1).default(1).describe('Nombre de gagnants'),
      duration_minutes: z.number().int().min(1).describe('Durée en minutes avant le tirage'),
      description: z.string().optional().describe('Description ou règles'),
      rpg_xp: z.number().int().default(0).describe('XP RPG offerte aux gagnants'),
      rpg_coins: z.number().int().default(0).describe('Pièces RPG offertes aux gagnants'),
      rpg_item_id: z.string().optional().describe('ID de l\'objet RPG offert aux gagnants, refuse s\'il n\'existe pas sur ce serveur'),
      need_validation: z.boolean().default(false).describe('Exiger la validation du staff avant de remettre le lot'),
      ignore_bonuses: z.boolean().default(false).describe('Tirage strictement egalitaire : ignore les roles avantages et le bonus de clan'),
      conditions: conditionsField,
      create_discord_event: z.boolean().default(false).describe('Créer aussi un événement planifié Discord qui démarre à l\'heure du tirage (le bot doit avoir « Créer des événements »)'),
      key_name: z.string().optional(),
    };

    const giveawayHandler = guard('WRITE_COMMUNITY', async ({ channel, prize, winner_count, duration_minutes, description, rpg_xp, rpg_coins, rpg_item_id, need_validation, ignore_bonuses, conditions, create_discord_event, key_name }) => {
      const resolved = resolveChannel(guildId, client, channel);
      if (!resolved.ok) return resolved.response;

      let cleanConditions: GiveawayCondition[] | undefined;
      if (conditions) {
        const normalized = normalizeConditions(conditions);
        // Une condition écartée en silence ouvrirait le concours plus grand que voulu.
        if (normalized.rejected > 0) return err(`${normalized.rejected} condition(s) invalide(s) : vérifie les champs requis de chaque type.`);
        cleanConditions = normalized.conditions;
      }

      try {
        const giveaway = await createGiveaway(
          client,
          guildId,
          resolved.channel.id,
          prize,
          winner_count,
          duration_minutes,
          description,
          rpg_xp,
          rpg_coins,
          rpg_item_id || null,
          need_validation,
          // Le compte au nom duquel la cle agit, quand elle en declare un :
          // sans lui la variable {host} de l'annonce reste vide.
          ownerId,
          {},
          ignore_bonuses,
          create_discord_event,
          cleanConditions
        );

        await audit(key_name, 'Création giveaway MCP', prize, `Salon: #${resolved.channel.name}`);
        return ok({ ok: true, giveawayId: giveaway.id, prize, discordEventId: giveaway.discordEventId ?? null });
      } catch (e) {
        return toolError(e, 'Erreur lors du lancement du giveaway');
      }
    });

    server.registerTool(
      'create_giveaway',
      {
        description: 'Lance un tirage au sort (giveaway) sur Discord.',
        inputSchema: giveawayInputSchema,
        _meta: toolMeta,
      },
      giveawayHandler
    );

    server.registerTool(
      'create_giveway',
      {
        description: 'Lance un tirage au sort (giveaway) sur Discord (alias).',
        inputSchema: giveawayInputSchema,
        _meta: toolMeta,
      },
      giveawayHandler
    );

    // 5. cancel_giveaway / reroll_giveaway
    server.registerTool(
      'cancel_giveaway',
      {
        description: 'Annule/Met fin à un giveaway actif sans tirer de gagnants ou en forçant le tirage immédiat.',
        inputSchema: {
          giveaway_id: z.string().describe('ID du giveaway'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ giveaway_id, key_name }) => {
        try {
          await endGiveaway(client, giveaway_id, guildId);
          await audit(key_name, 'Annulation giveaway MCP', giveaway_id, '');
          return ok({ ok: true, giveawayId: giveaway_id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'reroll_giveaway',
      {
        description: 'Tire un nouveau gagnant pour un giveaway déjà terminé.',
        inputSchema: {
          giveaway_id: z.string().describe('ID du giveaway'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ giveaway_id, key_name }) => {
        try {
          if (!(await rerollGiveaway(client, giveaway_id, guildId))) {
            return err('Aucun participant à tirer pour ce giveaway');
          }
          await audit(key_name, 'Reroll giveaway MCP', giveaway_id, '');
          return ok({ ok: true, giveawayId: giveaway_id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 6. create_quest_definition
    server.registerTool(
      'create_quest_definition',
      {
        description: 'Crée une quête (moteur unique, communautaire ou RPG) : objectif, fenêtre, conditions et récompenses libres.',
        inputSchema: {
          name: z.string().describe('Nom de la quête'),
          description: z.string().describe('Description des objectifs'),
          objective: questObjective.describe('Ce qui compte (SEND_MESSAGES, GIVEAWAYS_JOINED, LEVEL_REACHED, ACTIVE_STREAK, QUESTS_COMPLETED...)'),
          frequency: z.enum(['DAILY', 'WEEKLY']).optional().describe('Raccourci de window_hours : 24 h ou 168 h'),
          window_hours: z.number().int().min(1).max(720).optional(),
          target: z.number().int().min(1).describe('Valeur à atteindre'),
          reward_coins: z.number().int().min(0).default(0),
          reward_xp: z.number().int().min(0).default(0).describe("XP de niveau (leveling), pas l'XP RPG"),
          conditions: questConditionsSchema,
          rewards: questRewardsSchema,
          prerequisite_quest_id: z.string().optional(),
          active_from: z.string().optional().describe('Date ISO de début'),
          active_until: z.string().optional().describe('Date ISO de fin'),
          repeatable: z.boolean().optional(),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async (a) => {
        try {
          const rewards = [
            ...(a.reward_xp > 0 ? [{ type: 'LEVEL_XP', amount: a.reward_xp }] : []),
            ...(a.rewards ?? []),
          ];
          const { quest } = await saveGuildQuest(guildId, {
            name: a.name,
            description: a.description,
            objective: a.objective,
            target: a.target,
            windowHours: a.window_hours ?? (a.frequency === 'WEEKLY' ? 168 : 24),
            rewardCoins: a.reward_coins,
            conditions: a.conditions,
            rewards,
            prerequisiteQuestId: a.prerequisite_quest_id,
            activeFrom: a.active_from,
            activeUntil: a.active_until,
            repeatable: a.repeatable,
          });

          await audit(a.key_name, 'Création quête MCP', a.name, `Target: ${a.target} | XP: ${a.reward_xp}`);
          return ok({ ok: true, questId: quest.id, name: a.name });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 7. create_auto_response
    server.registerTool(
      'create_auto_response',
      {
        description: 'Configure un déclencheur de réponse automatique (Auto-Response).',
        inputSchema: {
          trigger: z.string().describe('Le mot-clé ou la phrase déclencheuse'),
          response: z.string().describe('La réponse textuelle ou JSON embed à envoyer'),
          trigger_type: z.enum(['MESSAGE', 'FORM', 'TICKET']).default('MESSAGE'),
          match_type: z.enum(['EXACT', 'CONTAINS', 'REGEX']).default('CONTAINS'),
          role_to_add: z.string().optional().describe('ID du rôle à attribuer au déclenchement'),
          role_to_remove: z.string().optional().describe('ID du rôle à retirer au déclenchement'),
          delete_trigger: z.boolean().default(false).describe('Supprimer le message déclencheur (si MESSAGE)'),
          allowed_channels: z.array(z.string()).optional().describe('Liste des IDs de salons autorisés (vide = tous)'),
          banned_channels: z.array(z.string()).optional().describe('Liste des IDs de salons interdits'),
          allowed_roles: z.array(z.string()).optional().describe('Liste des IDs de rôles autorisés (vide = tous)'),
          banned_roles: z.array(z.string()).optional().describe('Liste des IDs de rôles interdits'),
          reactions: z.array(z.string()).optional().describe('Liste des émojis à ajouter en réaction'),
          actions: z.string().optional().describe('Actions complexes au format JSON (ex: { "sendDm": "...", "timeoutSeconds": 300 })'),
          close_ticket: z.boolean().default(false).describe('Fermer le ticket (si TICKET)'),
          reject_form: z.boolean().default(false).describe('Rejeter le formulaire (si FORM)'),
          form_id: z.string().optional().describe('ID du formulaire (si FORM)'),
          form_question_label: z.string().optional().describe('Label ou question du formulaire (si FORM)'),
          ticket_type_id: z.string().optional().describe('ID du type de ticket (si TICKET)'),
          ticket_question_label: z.string().optional().describe('Label ou question du ticket (si TICKET)'),
          ...autoResponseCooldownSchema,
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ trigger, response, trigger_type, match_type, role_to_add, role_to_remove, delete_trigger, allowed_channels, banned_channels, allowed_roles, banned_roles, reactions, actions, close_ticket, reject_form, form_id, form_question_label, ticket_type_id, ticket_question_label, cooldown_seconds, cooldown_scope, key_name }) => {
        try {
          if (match_type === 'REGEX') {
            const problem = regexProblem(trigger);
            if (problem) return err(problem);
          }

          // Même contrôle que la prime RPG : jamais de rôle Administrateur, @everyone ou géré.
          try {
            await assertFirstKillRole(client, guildId, role_to_add);
          } catch (roleError) {
            return err(roleError instanceof Error ? roleError.message : 'Rôle invalide.');
          }

          let parsedActions: Prisma.InputJsonValue | null = null;
          if (actions) {
            try {
              parsedActions = JSON.parse(actions);
            } catch {
              return err('Le paramètre "actions" doit être une chaîne JSON valide.');
            }
          }

          const autoRes = await prisma.autoResponse.create({
            data: {
              guildId,
              trigger,
              response,
              triggerType: trigger_type,
              matchType: match_type,
              roleIdToAdd: role_to_add || null,
              roleIdToRemove: role_to_remove || null,
              deleteTrigger: delete_trigger,
              allowedChannelIds: allowed_channels || [],
              bannedChannelIds: banned_channels || [],
              allowedRoleIds: allowed_roles || [],
              bannedRoleIds: banned_roles || [],
              reactions: reactions || [],
              actions: parsedActions as Prisma.InputJsonValue,
              closeTicket: close_ticket,
              rejectForm: reject_form,
              formId: form_id || null,
              formQuestionLabel: form_question_label || null,
              ticketTypeId: ticket_type_id || null,
              ticketQuestionLabel: ticket_question_label || null,
              cooldownSeconds: cooldown_seconds,
              cooldownScope: cooldown_scope,
              enabled: true,
            }
          });

          await invalidateAutoResponseCacheAcrossShards(client, guildId);
          await audit(key_name, 'Création AutoResponse MCP', trigger, `Type: ${trigger_type}`);
          return ok({ ok: true, autoResponseId: autoRes.id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    // 8. create_scheduled_task
    server.registerTool(
      'create_scheduled_task',
      {
        description: 'Crée une tâche planifiée automatique récurrente.',
        inputSchema: {
          name: z.string().describe('Nom de la tâche'),
          type: z.enum(MCP_SCHEDULED_TASK_TYPES).describe(scheduledTaskTypeDescription),
          cron: z.string().describe('Expression Cron standard (ex: "0 0 * * *" pour tous les minuits)'),
          target_id: z.string().optional().describe('ID Discord cible (ex: salon)'),
          giveaway_template_id: z.string().optional().describe('ID du modèle de giveaway, pour LAUNCH_GIVEAWAY'),
          xp_boost_multiplier: z.number().optional().describe('Multiplicateur du boost (1,1 à 5), pour LAUNCH_XP_BOOST'),
          xp_boost_hours: z.number().int().optional().describe(`Durée du boost en heures (1 à ${XP_BOOST_TASK_MAX_HOURS}), pour LAUNCH_XP_BOOST`),
          notice: z.string().max(2000).optional().describe('Message posté dans le salon après la fermeture ou la réouverture (CHANNEL_LOCK, CHANNEL_UNLOCK) ; vide pour aucun'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ name, type, cron, target_id, giveaway_template_id, xp_boost_multiplier, xp_boost_hours, notice, key_name }) => {
        try {
          if (!nodeCron.validate(cron)) return err('Expression Cron invalide');

          const giveawayTemplateId = type === 'LAUNCH_GIVEAWAY' ? giveaway_template_id || null : null;
          const xpBoost = scheduledXpBoostFields(type, xp_boost_multiplier, xp_boost_hours);
          const targetError = await scheduledTaskTargetError(guildId, { type, targetId: target_id || null, giveawayTemplateId, ...xpBoost });
          if (targetError) return err(targetError);

          const task = await prisma.scheduledTask.create({
            data: {
              guildId,
              name,
              type,
              cron,
              targetId: target_id || null,
              giveawayTemplateId,
              ...xpBoost,
              message: isChannelNoticeType(type) ? notice?.trim() || null : null,
              enabled: true,
            }
          });

          await reloadScheduleAcrossShards(client, task.id);

          await audit(key_name, 'Création tâche planifiée MCP', name, `Cron: ${cron}`);
          return ok({ ok: true, taskId: task.id, name });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'update_custom_form',
      {
        description: 'Met à jour un formulaire personnalisé existant. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          form_id: z.string().describe('ID du formulaire à modifier'),
          name: z.string().optional().describe('Nouveau nom du formulaire'),
          description: z.string().optional().describe('Nouvelle description'),
          is_recruitment: z.boolean().optional().describe("Indique s'il s'agit d'un formulaire de recrutement"),
          is_active: z.boolean().optional().describe("Activer ou désactiver le formulaire"),
          requires_discord_auth: z.boolean().optional().describe('Exiger une connexion Discord pour soumettre'),
          theme: z.record(z.unknown()).nullable().optional().describe('Thème visuel (null pour effacer)'),
          custom_css: z.string().nullable().optional().describe('CSS personnalisé (null pour effacer)'),
          hierarchy_id: z.string().nullable().optional().describe("ID de la hiérarchie staff à associer (null pour dissocier) : détermine le rôle attribué à l'embauche pour ce formulaire de recrutement"),
          questions: z.array(z.object({
            id: z.string().optional().describe('Identifiant unique de la question (généré automatiquement si omis)'),
            label: z.string().describe('Intitulé de la question'),
            type: z.enum(['text', 'paragraph', 'select', 'checkbox', 'discord_connect']).default('text'),
            required: z.boolean().default(true),
            placeholder: z.string().optional(),
            options: z.array(z.string()).optional(),
          })).optional().describe('Nouvelle liste complète des questions (si fournie, remplace l\'ancienne)'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ form_id, name, description, is_recruitment, is_active, requires_discord_auth, theme, custom_css, hierarchy_id, questions, key_name }) => {
        try {
          const existing = await prisma.customForm.findFirst({ where: { id: form_id, guildId } });
          if (!existing) return err('Formulaire introuvable');

          if (hierarchy_id) {
            const hierarchy = await prisma.staffHierarchy.findFirst({ where: { id: hierarchy_id, guildId } });
            if (!hierarchy) return err('Hiérarchie introuvable pour ce serveur');
          }

          const updateData: Prisma.CustomFormUncheckedUpdateManyInput = {};
          if (name !== undefined) updateData.name = name;
          if (description !== undefined) updateData.description = description;
          if (is_recruitment !== undefined) updateData.isRecruitment = is_recruitment;
          if (is_active !== undefined) updateData.isActive = is_active;
          if (requires_discord_auth !== undefined) updateData.requiresDiscordAuth = requires_discord_auth;
          if (hierarchy_id !== undefined) updateData.hierarchyId = hierarchy_id;
          if (theme !== undefined) {
            updateData.theme = theme === null
              ? Prisma.JsonNull
              : ((sanitizeFormTheme(theme) ?? Prisma.JsonNull) as Prisma.InputJsonValue);
          }
          if (custom_css !== undefined) updateData.customCss = sanitizeCustomCss(custom_css);

          if (questions !== undefined) {
            const mappedFields = questions.map((q: QuestionInput, i: number) => ({
              id: q.id || q.label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30) || `field_${i}`,
              label: q.label,
              type: q.type === 'text' ? 'short_text'
                  : q.type === 'select' ? 'dropdown'
                  : q.type === 'checkbox' ? 'checkboxes'
                  : q.type === 'discord_connect' ? 'discord_connect'
                  : 'paragraph',
              required: q.required ?? true,
              description: q.placeholder || undefined,
              options: q.options || undefined,
              sectionIndex: 0,
            }));
            updateData.structure = {
              title: name || existing.name,
              description: description || existing.description || undefined,
              fields: mappedFields,
            };
          }

          const prismaData: Record<string, unknown> = { ...updateData };
          if (updateData.structure) {
            prismaData.structure = updateData.structure as Prisma.InputJsonValue;
          }
          await prisma.customForm.updateMany({
            where: { id: form_id, guildId },
            data: prismaData,
          });
          await audit(key_name, 'Mise à jour formulaire MCP', name || existing.name, `ID: ${form_id}`);
          return ok({ ok: true, formId: form_id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'delete_custom_form',
      {
        description: 'Supprime un formulaire personnalisé. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          form_id: z.string().describe('ID du formulaire à supprimer'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ form_id, key_name }) => {
        try {
          const existing = await prisma.customForm.findFirst({ where: { id: form_id, guildId } });
          if (!existing) return err('Formulaire introuvable');

          await deleteCustomForm(form_id, guildId);
          await audit(key_name, 'Suppression formulaire MCP', existing.name, `ID: ${form_id}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'update_custom_event',
      {
        description: "Met à jour un événement existant. L'annonce et l'événement Discord déjà publiés sont mis à jour. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          event_id: z.string().describe('ID de l\'événement à modifier'),
          title: z.string().optional().describe('Nouveau titre'),
          description: z.string().optional().describe('Nouvelle description'),
          start_time: z.string().optional().describe('Nouvelle date/heure de début (format ISO)'),
          end_time: z.string().optional().describe('Nouvelle date/heure de fin (format ISO)'),
          location: z.string().optional().describe('Nouveau lieu ou lien de l\'événement'),
          announcement_channel: z.string().optional().describe('Nouveau salon d\'annonce'),
          form_id: z.string().optional().describe('Nouveau formulaire lié'),
          ...customEventSettingsSchema,
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ event_id, title, description, start_time, end_time, location, announcement_channel, form_id, max_entries, reminder_minutes, key_name }) => {
        try {
          const existing = await prisma.event.findFirst({ where: { id: event_id, guildId } });
          if (!existing) return err('Événement introuvable');

          const updateData = buildEventUpdate(existing, {
            startTime: start_time,
            endTime: end_time,
            location,
            maxEntries: max_entries,
            reminderMinutes: reminder_minutes,
          });
          if (title !== undefined) updateData.title = title;
          if (description !== undefined) updateData.description = description;
          if (announcement_channel !== undefined) {
            const resolvedAnn = resolveChannel(guildId, client, announcement_channel);
            if (!resolvedAnn.ok) return resolvedAnn.response;
            updateData.announcementChannelId = resolvedAnn.channel.id;
          }
          if (form_id !== undefined) {
            await assertGuildForm(guildId, form_id);
            updateData.formId = form_id || null;
          }

          const updated = await prisma.event.update({
            where: { id: event_id },
            data: updateData,
          });
          await followCustomEventUpdate(client, existing, updated);

          await audit(key_name, 'Mise à jour événement MCP', title || existing.title, `ID: ${event_id}`);
          return ok({ ok: true, eventId: event_id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'delete_event',
      {
        description: 'Supprime un événement du serveur, son annonce et son événement Discord. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          event_id: z.string().describe('ID de l\'événement à supprimer'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ event_id, key_name }) => {
        try {
          const existing = await prisma.event.findFirst({ where: { id: event_id, guildId } });
          if (!existing) return err('Événement introuvable');

          await deleteEvent(client, event_id);
          await audit(key_name, 'Suppression événement MCP', existing.title, `ID: ${event_id}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'update_giveaway',
      {
        description: 'Met à jour un giveaway actif. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          giveaway_id: z.string().describe('ID du giveaway à modifier'),
          prize: z.string().optional().describe('Nouveau lot'),
          description: z.string().optional().describe('Nouvelle description'),
          duration_minutes: z.number().int().min(1).optional().describe('Ajuster le temps restant en minutes à partir de maintenant'),
          // Meme plafond que `createGiveaway` : cette route ecrit en base sans
          // passer par lui, et un concours a cinquante gagnants n'aurait pu
          // naitre que par ici.
          winner_count: z.number().int().min(1).max(20).optional().describe('Nombre de gagnants, 20 au maximum'),
          conditions: conditionsField.describe('Remplace toutes les conditions du giveaway ([] = ouvert à tous). Les participants déjà inscrits restent inscrits.'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ giveaway_id, prize, description, duration_minutes, winner_count, conditions, key_name }) => {
        try {
          const existing = await prisma.giveaway.findFirst({ where: { id: giveaway_id, guildId } });
          if (!existing) return err('Giveaway introuvable');
          if (existing.ended) return err('Impossible de modifier un giveaway terminé');

          const updateData: Prisma.GiveawayUncheckedUpdateInput = {};
          if (conditions !== undefined) {
            const normalized = normalizeConditions(conditions);
            if (normalized.rejected > 0) return err(`${normalized.rejected} condition(s) invalide(s) : vérifie les champs requis de chaque type.`);
            updateData.conditions = normalized.conditions;
          }
          if (prize !== undefined) updateData.prize = prize;
          if (description !== undefined) updateData.description = description;
          if (duration_minutes !== undefined) {
            const endsAt = new Date();
            endsAt.setMinutes(endsAt.getMinutes() + duration_minutes);
            updateData.endsAt = endsAt;
          }
          if (winner_count !== undefined) updateData.winnerCount = winner_count;

          await prisma.giveaway.update({
            where: { id: giveaway_id },
            data: updateData,
          });

          // L'annonce n'etait redessinee qu'au clic d'un participant : changer
          // le lot ou la date laissait le message Discord mentir jusque-la.
          // Lancee sans attendre, comme apres un enregistrement de config.
          void refreshActiveGiveaways(client, guildId).catch(() => undefined);

          await audit(key_name, 'Mise à jour giveaway MCP', prize || existing.prize, `ID: ${giveaway_id}`);
          return ok({ ok: true, giveawayId: giveaway_id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'delete_giveaway',
      {
        description: 'Supprime un giveaway. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          giveaway_id: z.string().describe('ID du giveaway à supprimer'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ giveaway_id, key_name }) => {
        try {
          const existing = await prisma.giveaway.findFirst({ where: { id: giveaway_id, guildId } });
          if (!existing) return err('Giveaway introuvable');

          // Passe par le service : l'annonce Discord part avec la ligne, sans
          // quoi le salon gardait un concours que plus rien ne cloturerait.
          await deleteGiveaway(client, giveaway_id, guildId);
          await audit(key_name, 'Suppression giveaway MCP', existing.prize, `ID: ${giveaway_id}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'update_quest_definition',
      {
        description: 'Met à jour une quête existante. Requiert WRITE_COMMUNITY. Seuls les champs fournis changent.',
        inputSchema: {
          quest_id: z.string().describe('ID de la quête à modifier'),
          name: z.string().optional(),
          description: z.string().optional(),
          objective: questObjective.optional(),
          window_hours: z.number().int().min(1).max(720).optional(),
          target: z.number().int().min(1).optional().describe('Objectif quantitatif'),
          reward_coins: z.number().int().min(0).optional(),
          reward_xp: z.number().int().min(0).optional().describe("XP de niveau ; 0 la retire"),
          conditions: questConditionsSchema.describe('Remplace toutes les conditions ; {} les efface'),
          rewards: questRewardsSchema.describe('Remplace les récompenses libres ; [] les efface'),
          prerequisite_quest_id: z.string().nullable().optional(),
          active_from: z.string().nullable().optional(),
          active_until: z.string().nullable().optional(),
          repeatable: z.boolean().optional(),
          enabled: z.boolean().optional(),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async (a) => {
        try {
          const existing = await prisma.rpgQuest.findFirst({ where: { id: a.quest_id, guildId } });
          if (!existing) return err('Quête introuvable');

          // L'XP de niveau vit dans `rewards` : on la remplace sans toucher aux autres.
          let rewards: unknown = a.rewards ?? readQuestRewards(existing.rewards);
          if (a.reward_xp !== undefined) {
            rewards = [
              ...(rewards as Array<{ type: string }>).filter((r) => r.type !== 'LEVEL_XP'),
              ...(a.reward_xp > 0 ? [{ type: 'LEVEL_XP', amount: a.reward_xp }] : []),
            ];
          }

          const input: RpgQuestInput = {
            name: a.name ?? existing.name,
            description: a.description ?? existing.description,
            emoji: existing.emoji,
            objective: a.objective ?? existing.objective,
            target: a.target ?? existing.target,
            scope: existing.scope,
            teamMode: existing.teamMode,
            windowHours: a.window_hours ?? existing.windowHours,
            rewardCoins: a.reward_coins ?? existing.rewardCoins,
            rewardXp: existing.rewardXp,
            rewardClanPoints: existing.rewardClanPoints,
            repeatable: a.repeatable ?? existing.repeatable,
            enabled: a.enabled ?? existing.enabled,
            conditions: a.conditions ?? existing.conditions,
            rewards,
            prerequisiteQuestId: a.prerequisite_quest_id === undefined ? existing.prerequisiteQuestId : a.prerequisite_quest_id,
            activeFrom: a.active_from === undefined ? existing.activeFrom?.toISOString() : a.active_from,
            activeUntil: a.active_until === undefined ? existing.activeUntil?.toISOString() : a.active_until,
          };
          await saveGuildQuest(guildId, input, a.quest_id);

          await audit(a.key_name, 'Mise à jour quête MCP', a.name || existing.name, `ID: ${a.quest_id}`);
          return ok({ ok: true, questId: a.quest_id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'delete_quest_definition',
      {
        description: 'Supprime une quête. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          quest_id: z.string().describe('ID de la quête à supprimer'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ quest_id, key_name }) => {
        try {
          const { name } = await deleteGuildQuest(guildId, quest_id);
          await audit(key_name, 'Suppression quête MCP', name, `ID: ${quest_id}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'update_auto_response',
      {
        description: 'Met à jour un déclencheur de réponse automatique existant. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          auto_response_id: z.string().describe('ID de la réponse automatique à modifier'),
          trigger: z.string().optional(),
          response: z.string().optional(),
          trigger_type: z.enum(['MESSAGE', 'FORM', 'TICKET']).optional(),
          match_type: z.enum(['EXACT', 'CONTAINS', 'REGEX']).optional(),
          role_to_add: z.string().optional(),
          role_to_remove: z.string().optional(),
          delete_trigger: z.boolean().optional(),
          enabled: z.boolean().optional(),
          allowed_channels: z.array(z.string()).optional(),
          banned_channels: z.array(z.string()).optional(),
          allowed_roles: z.array(z.string()).optional(),
          banned_roles: z.array(z.string()).optional(),
          reactions: z.array(z.string()).optional().describe('Liste des émojis à ajouter en réaction'),
          actions: z.string().optional().describe('Actions complexes au format JSON'),
          close_ticket: z.boolean().optional().describe('Fermer le ticket (si TICKET)'),
          reject_form: z.boolean().optional().describe('Rejeter le formulaire (si FORM)'),
          form_id: z.string().optional().describe('ID du formulaire (si FORM)'),
          form_question_label: z.string().optional().describe('Label ou question du formulaire (si FORM)'),
          ticket_type_id: z.string().optional().describe('ID du type de ticket (si TICKET)'),
          ticket_question_label: z.string().optional().describe('Label ou question du ticket (si TICKET)'),
          ...autoResponseCooldownSchema,
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ auto_response_id, trigger, response, trigger_type, match_type, role_to_add, role_to_remove, delete_trigger, enabled, allowed_channels, banned_channels, allowed_roles, banned_roles, reactions, actions, close_ticket, reject_form, form_id, form_question_label, ticket_type_id, ticket_question_label, cooldown_seconds, cooldown_scope, key_name }) => {
        try {
          const existing = await prisma.autoResponse.findFirst({ where: { id: auto_response_id, guildId } });
          if (!existing) return err('Réponse automatique introuvable');

          if ((match_type ?? existing.matchType) === 'REGEX' && (trigger !== undefined || match_type !== undefined)) {
            const problem = regexProblem(trigger ?? existing.trigger);
            if (problem) return err(problem);
          }

          if (role_to_add) {
            try {
              await assertFirstKillRole(client, guildId, role_to_add);
            } catch (roleError) {
              return err(roleError instanceof Error ? roleError.message : 'Rôle invalide.');
            }
          }

          const updateData: Prisma.AutoResponseUncheckedUpdateInput = {};
          if (trigger !== undefined) updateData.trigger = trigger;
          if (response !== undefined) updateData.response = response;
          if (trigger_type !== undefined) updateData.triggerType = trigger_type;
          if (match_type !== undefined) updateData.matchType = match_type;
          if (role_to_add !== undefined) updateData.roleIdToAdd = role_to_add || null;
          if (role_to_remove !== undefined) updateData.roleIdToRemove = role_to_remove || null;
          if (delete_trigger !== undefined) updateData.deleteTrigger = delete_trigger;
          if (enabled !== undefined) updateData.enabled = enabled;
          if (allowed_channels !== undefined) updateData.allowedChannelIds = allowed_channels;
          if (banned_channels !== undefined) updateData.bannedChannelIds = banned_channels;
          if (allowed_roles !== undefined) updateData.allowedRoleIds = allowed_roles;
          if (banned_roles !== undefined) updateData.bannedRoleIds = banned_roles;
          if (reactions !== undefined) updateData.reactions = reactions;
          if (close_ticket !== undefined) updateData.closeTicket = close_ticket;
          if (reject_form !== undefined) updateData.rejectForm = reject_form;
          if (form_id !== undefined) updateData.formId = form_id || null;
          if (form_question_label !== undefined) updateData.formQuestionLabel = form_question_label || null;
          if (ticket_type_id !== undefined) updateData.ticketTypeId = ticket_type_id || null;
          if (ticket_question_label !== undefined) updateData.ticketQuestionLabel = ticket_question_label || null;
          if (cooldown_seconds !== undefined) updateData.cooldownSeconds = cooldown_seconds;
          if (cooldown_scope !== undefined) updateData.cooldownScope = cooldown_scope;
          if (actions !== undefined) {
            if (actions === '') {
              updateData.actions = Prisma.DbNull;
            } else {
              try {
                updateData.actions = JSON.parse(actions);
              } catch {
                return err('Le paramètre "actions" doit être une chaîne JSON valide.');
              }
            }
          }

          await prisma.autoResponse.update({
            where: { id: auto_response_id },
            data: updateData,
          });

          await invalidateAutoResponseCacheAcrossShards(client, guildId);
          await audit(key_name, 'Mise à jour AutoResponse MCP', trigger || existing.trigger, `ID: ${auto_response_id}`);
          return ok({ ok: true, autoResponseId: auto_response_id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'delete_auto_response',
      {
        description: 'Supprime un déclencheur de réponse automatique. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          auto_response_id: z.string().describe('ID de la réponse automatique à supprimer'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ auto_response_id, key_name }) => {
        try {
          const existing = await prisma.autoResponse.findFirst({ where: { id: auto_response_id, guildId } });
          if (!existing) return err('Réponse automatique introuvable');

          await prisma.autoResponse.delete({ where: { id: auto_response_id } });
          await invalidateAutoResponseCacheAcrossShards(client, guildId);
          await audit(key_name, 'Suppression AutoResponse MCP', existing.trigger, `ID: ${auto_response_id}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'update_scheduled_task',
      {
        description: 'Met à jour une tâche planifiée existante. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          task_id: z.string().describe('ID de la tâche à modifier'),
          name: z.string().optional(),
          type: z.enum(MCP_SCHEDULED_TASK_TYPES).optional().describe(scheduledTaskTypeDescription),
          cron: z.string().optional().describe('Expression Cron standard'),
          target_id: z.string().optional().describe('ID Discord cible (ex: salon)'),
          giveaway_template_id: z.string().optional().describe('ID du modèle de giveaway, pour LAUNCH_GIVEAWAY'),
          xp_boost_multiplier: z.number().optional().describe('Multiplicateur du boost (1,1 à 5), pour LAUNCH_XP_BOOST'),
          xp_boost_hours: z.number().int().optional().describe(`Durée du boost en heures (1 à ${XP_BOOST_TASK_MAX_HOURS}), pour LAUNCH_XP_BOOST`),
          notice: z.string().max(2000).optional().describe('Message posté dans le salon après la fermeture ou la réouverture (CHANNEL_LOCK, CHANNEL_UNLOCK) ; vide pour aucun'),
          enabled: z.boolean().optional(),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ task_id, name, type, cron, target_id, giveaway_template_id, xp_boost_multiplier, xp_boost_hours, notice, enabled, key_name }) => {
        try {
          const existing = await prisma.scheduledTask.findFirst({ where: { id: task_id, guildId } });
          if (!existing) return err('Tâche planifiée introuvable');

          if (cron !== undefined && !nodeCron.validate(cron)) return err('Expression Cron invalide');

          // Jugée sur la tâche telle qu'elle sera ; une tâche éteinte peut rester incomplète.
          const nextType = type ?? existing.type;
          const nextTemplateId = nextType === 'LAUNCH_GIVEAWAY'
            ? (giveaway_template_id !== undefined ? giveaway_template_id || null : existing.giveawayTemplateId)
            : null;
          const nextXpBoost = isScheduledTaskType(nextType)
            ? scheduledXpBoostFields(
              nextType,
              xp_boost_multiplier !== undefined ? xp_boost_multiplier : existing.xpBoostMultiplier,
              xp_boost_hours !== undefined ? xp_boost_hours : existing.xpBoostHours,
            )
            : { xpBoostMultiplier: null, xpBoostHours: null };
          if (isScheduledTaskType(nextType) && (enabled ?? existing.enabled)) {
            const targetError = await scheduledTaskTargetError(guildId, {
              type: nextType,
              targetId: target_id !== undefined ? target_id || null : existing.targetId,
              giveawayTemplateId: nextTemplateId,
              ...nextXpBoost,
            });
            if (targetError) return err(targetError);
          }

          const updateData: Prisma.ScheduledTaskUncheckedUpdateInput = { giveawayTemplateId: nextTemplateId, ...nextXpBoost };
          if (notice !== undefined && isChannelNoticeType(nextType)) updateData.message = notice.trim() || null;
          if (name !== undefined) updateData.name = name;
          if (type !== undefined) updateData.type = type;
          if (cron !== undefined) updateData.cron = cron;
          if (target_id !== undefined) updateData.targetId = target_id || null;
          if (enabled !== undefined) updateData.enabled = enabled;

          await prisma.scheduledTask.update({
            where: { id: task_id },
            data: updateData,
          });

          await reloadScheduleAcrossShards(client, task_id);

          await audit(key_name, 'Mise à jour tâche planifiée MCP', name || existing.name, `ID: ${task_id}`);
          return ok({ ok: true, taskId: task_id });
        } catch (e) {
          return toolError(e);
        }
      })
    );

    server.registerTool(
      'delete_scheduled_task',
      {
        description: 'Supprime une tâche planifiée. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          task_id: z.string().describe('ID de la tâche à supprimer'),
          key_name: z.string().optional(),
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', async ({ task_id, key_name }) => {
        try {
          const existing = await prisma.scheduledTask.findFirst({ where: { id: task_id, guildId } });
          if (!existing) return err('Tâche planifiée introuvable');

          await prisma.scheduledTask.delete({ where: { id: task_id } });
          // Sans ligne en base, le rechargement arrête la tâche dans chaque shard.
          await reloadScheduleAcrossShards(client, task_id);
          await audit(key_name, 'Suppression tâche planifiée MCP', existing.name, `ID: ${task_id}`);
          return ok({ ok: true });
        } catch (e) {
          return toolError(e);
        }
      })
    );
  }
}
