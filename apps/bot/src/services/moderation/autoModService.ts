import { toPublicUrl } from '../../utils/publicUrl.js';
import { staffOnly } from '../staff/staffScope.js';
import { joinFieldEntries } from '../../utils/embeds.js';
import { type AutoModerationActionExecution, type AutoModerationActionOptions, Message, PermissionFlagsBits, EmbedBuilder, Client, PartialMessage, User, Role, Collection, AuditLogEvent, AutoModerationRuleTriggerType, AutoModerationRuleEventType, AutoModerationActionType, AutoModerationRuleKeywordPresetType, GuildMember, type Guild, type TextChannel } from 'discord.js';
import { markDiscordAutoMod } from './discordAutoModMarks.js';
import type { AutoModConfig } from '@prisma/client';
import { kotboEventBus } from '@kotbo/core';
import { findHateSymbol } from '@kotbo/shared';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { isChannelExempt } from '../../utils/channelExemption.js';
import { cache } from '../../utils/cache.js';
import { withLock } from '../../utils/keyedLock.js';
import { getAutomodWarnWeight, registerWarnSanction, registerTimeoutSanction } from './sanctionService.js';
import { loadSelectedWords } from './bannedWordsService.js';
import { isReservedByNicknameModeration } from './nicknameModerationService.js';
import { mirrorModlogToStaffServer } from '../staff/staffServerService.js';
import { getUppercasePercentage } from './capsDetection.js';
import { classifyLink, findKeywordRanges, findLiteralRanges, INVITE_KEYWORDS, LINK_KEYWORDS, SAFE_LINK_ALLOW, type CensorKind, type CensorRange } from './censorship.js';
import { queueCensoredRepost, repostCensored } from './censorService.js';
import { handleGroupSpam, handlePreventiveSlowmode } from './groupSpamSlowmode.js';
import { setBounded } from '../../utils/boundedMap.js';
import { handleEmojiBan } from './emojiBanService.js';
import { resolveEventLogChannel, resolveEventLogChannelId } from '../../utils/logDispatch.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

// Cache for AutoMod configs: key is guildId, value is the config object
const autoModConfigsCache = new Map<string, AutoModConfig>();

// In-memory spam tracker: key is "guildId:userId", value is array of timestamps of messages sent
const userMessageTimestamps = new Map<string, number[]>();

/**
 * Invalide le cache de configuration AutoMod pour une guilde
 */
export function invalidateAutoModCache(guildId: string) {
  autoModConfigsCache.delete(guildId);
}

/**
 * Récupère ou initialise la configuration AutoMod d'une guilde
 */
export async function getOrCreateAutoModConfig(guildId: string): Promise<AutoModConfig> {
  let config: AutoModConfig | null | undefined = autoModConfigsCache.get(guildId);
  if (!config) {
    config = await prisma.autoModConfig.findUnique({
      where: { guildId },
    });

    if (!config) {
      config = await prisma.autoModConfig.create({
        data: {
          guildId,
          discordAutoModEnabled: true,
          spamEnabled: false,
          spamLimit: 5,
          spamIntervalSeconds: 5,
          spamAction: 'TIMEOUT',
          linksEnabled: false,
          linksAction: 'DELETE_AND_WARN',
          capsEnabled: false,
          capsThresholdPercent: 80,
          capsMinLength: 10,
          emojisEnabled: false,
          emojisLimit: 10,
          mentionsEnabled: false,
          mentionsLimit: 5,
          ghostPingEnabled: false,
          ghostPingAction: 'ALERT',
          antiEveryoneEnabled: false,
          antiEveryoneAction: 'DELETE_AND_WARN',
          customWordsEnabled: false,
          customWordsAction: 'BLOCK',
          customWords: [],
          customWordsAllowList: [],
          customWordsTimeoutSec: 60,
          profanityEnabled: false,
          profanityPresetProfanity: true,
          profanityPresetSexual: true,
          profanityPresetSlurs: true,
          profanityAction: 'BLOCK',
          profanityAllowList: [],
          profanityTimeoutSec: 60,
          inviteFilterEnabled: false,
          inviteFilterAction: 'BLOCK',
          inviteFilterAllowedGuilds: [],
          inviteFilterTimeoutSec: 60,
          antiBotEnabled: false,
          antiBotAction: 'KICK',
          antiBotBypassUsers: [],
        },
      });
    } else if (!config.discordAutoModEnabled) {
      config = await prisma.autoModConfig.update({
        where: { guildId },
        data: { discordAutoModEnabled: true },
      });
    }
    autoModConfigsCache.set(guildId, config);
  }
  return config;
}

/**
 * Noms des règles natives créées par Kotbo : ils servent aussi à retrouver,
 * lors d'une exécution, quelle option du dashboard l'a déclenchée.
 */
const NATIVE_RULE_NAMES = {
  spam: 'Kotbo AutoMod - Spam',
  mentions: 'Kotbo AutoMod - Mentions',
  links: 'Kotbo AutoMod - Liens',
  customWords: 'Kotbo AutoMod - Mots personnalisés',
  profanity: 'Kotbo AutoMod - Profanités',
  invites: 'Kotbo AutoMod - Invitations',
} as const;

/** Liste d'autorisation que la configuration tient pour cette règle, s'il y en a une. */
export function allowListForRule(ruleName: string): 'customWordsAllowList' | 'profanityAllowList' | null {
  if (ruleName === NATIVE_RULE_NAMES.customWords) return 'customWordsAllowList';
  return ruleName === NATIVE_RULE_NAMES.profanity ? 'profanityAllowList' : null;
}

/**
 * Le message est bloqué par Discord puis republié censuré par le bot : le
 * membre ne voit cet avis que le temps de voir apparaître la version masquée.
 */
const censorBlockMessage = (locale: BotLocale) => m.y2_am_censor_block({}, { locale });

/** Niveau 0 : invitations seulement ; 1 : liens externes ; 2 : tous les liens. */
function linksLevel(config: AutoModConfig): number {
  return config.linksLevel ?? 1;
}

/** Mots-clés de la règle « Liens » : invitations Discord, plus les URL dès le niveau 1. */
function linksRuleKeywords(config: AutoModConfig): string[] {
  return linksLevel(config) === 0 ? ['*discord.gg/*', '*discord.com/invite/*'] : ['*discord.gg/*', '*discord.com/invite/*', ...LINK_KEYWORDS];
}

function linksAllowList(config: AutoModConfig): string[] {
  const own = (config.linksWhitelist || []).map((domain: string) => `*${domain}*`);
  return [...(linksLevel(config) === 1 ? SAFE_LINK_ALLOW : []), ...own].slice(0, 100);
}

function inviteAllowList(config: AutoModConfig): string[] {
  return (config.inviteFilterAllowedGuilds || [])
    .map((g: string) => g.trim())
    .filter(Boolean)
    .map((g: string) => `*discord.gg/${g}*`)
    .slice(0, 100);
}

function buildNativeActions(action: string, timeoutSec: number, logChannelId: string | null, blockMessage: string, locale: BotLocale): AutoModerationActionOptions[] {
  const actions: AutoModerationActionOptions[] = [];

  if (action === 'BLOCK' || action === 'TIMEOUT' || action === 'CENSOR') {
    actions.push({
      type: AutoModerationActionType.BlockMessage,
      metadata: { customMessage: action === 'CENSOR' ? censorBlockMessage(locale) : blockMessage }
    });
  }

  if (action === 'TIMEOUT') {
    const duration = Math.max(5, Math.min(2419200, timeoutSec || 60));
    actions.push({
      type: AutoModerationActionType.Timeout,
      metadata: { durationSeconds: duration }
    });
  }

  if (logChannelId) {
    actions.push({
      type: AutoModerationActionType.SendAlertMessage,
      metadata: { channel: logChannelId }
    });
  }

  if (actions.length === 0) {
    if (logChannelId) {
      actions.push({
        type: AutoModerationActionType.SendAlertMessage,
        metadata: { channel: logChannelId }
      });
    } else {
      actions.push({
        type: AutoModerationActionType.BlockMessage,
        metadata: { customMessage: blockMessage }
      });
    }
  }

  return actions;
}

/** « 404: Not Found » ne dit rien sans la requête refusée. */
const requestOf = (err: unknown): string => {
  const { method, url } = err as { method?: string; url?: string };
  return method && url ? ` (${method} ${url})` : '';
};

/**
 * Règle à mettre à jour : la nôtre, sinon, pour les types que Discord limite à
 * une règle par serveur, celle déjà en place (on la reprend sous notre nom).
 * La suppression, elle, ne vise jamais que les règles portant notre nom.
 */
export function findNativeRule<T extends { name: string; triggerType: AutoModerationRuleTriggerType }>(
  rules: { find(fn: (rule: T) => boolean): T | undefined },
  name: string,
  triggerType: AutoModerationRuleTriggerType,
): T | undefined {
  const unique = triggerType !== AutoModerationRuleTriggerType.Keyword;
  return rules.find(r => r.name === name) ?? (unique ? rules.find(r => r.triggerType === triggerType) : undefined);
}

/**
 * Le salon des alertes natives, s'il est utilisable.
 *
 * Discord refuse la regle entiere - 50035
 * INVALID_AUTO_MODERATION_CHANNEL_FLAG_ACTION_ACCESS - quand le bot n'a pas
 * « Voir le salon » et « Envoyer des messages » sur le salon d'alerte. Le
 * salon de logs pose par la mise en place est reserve au staff : sur un
 * serveur qui vient d'etre monte, aucune regle native ne se creait, et
 * l'AutoMod entier restait muet a cause d'une action accessoire.
 *
 * On retombe donc sur les seules actions qui bloquent. L'alerte revient
 * d'elle-meme a la prochaine synchronisation, le jour ou le salon s'ouvre.
 */
async function usableNativeAlertChannelId(guild: Guild): Promise<string | null> {
  const channelId = await resolveEventLogChannelId(guild.id, 'automod_native_alert');
  const me = guild.members.me;
  if (!channelId || !me) return null;

  const channel = guild.channels.cache.get(channelId)
    ?? await guild.channels.fetch(channelId).catch(() => null);
  if (!channel || !channel.isTextBased()) return null;

  if (channel.permissionsFor(me)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages])) return channelId;
  logger.warn(
    'AutoModService',
    `Salon d'alerte AutoMod ${channelId} inaccessible au bot sur ${guild.name} (${guild.id}) : `
    + `les regles natives sont creees sans action d'alerte.`,
  );
  return null;
}

/**
 * Synchronise les configurations AutoMod avec les règles natives de Discord.
 * Une à la fois par serveur : deux passages simultanés créaient chaque règle en double.
 */
export function syncDiscordAutoModRules(client: Client, guildId: string, config: AutoModConfig): Promise<void> {
  return withLock(`automod-native:${guildId}`, async () => {
    // Relus à son tour : des réglages plus récents ont pu être enregistrés pendant l'attente.
    const latest = await prisma.autoModConfig.findUnique({ where: { guildId } });
    await applyDiscordAutoModRules(client, guildId, latest ?? config);
  });
}

async function applyDiscordAutoModRules(client: Client, guildId: string, config: AutoModConfig): Promise<void> {
  const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) {
    throw new Error(`Serveur ${guildId} introuvable ou inaccessible par le bot.`);
  }

  const botMember = guild.members.me;
  if (botMember && !botMember.permissions.has(PermissionFlagsBits.ManageGuild)) {
    throw new Error(`Le bot n'a pas la permission « Gérer le serveur » sur ${guild.name}. Cette permission est nécessaire pour synchroniser les règles AutoMod.`);
  }

  const existingRules = await guild.autoModerationRules.fetch().catch((err) => {
    logger.warn('AutoModService', `Impossible de récupérer les règles AutoMod pour ${guild.name} (${guildId}) :`, err);
    throw new Error(`Impossible de récupérer les règles AutoMod existantes pour ${guild.name}.`);
  });

  const locale = await resolveGuildLocale(guildId, guild.preferredLocale);

  try {

    // Salon où Discord poste ses alertes : routé comme les autres journaux,
    // pour que la page Journaux puisse les couper ou les envoyer ailleurs.
    const logChannelId = await usableNativeAlertChannelId(guild);

    // Définir les rôles et salons exemptés (limités par Discord : max 20 rôles, max 50 salons)
    // Un rôle ou salon supprimé depuis fait refuser toute la règle.
    const exemptRoles = (config.bypassRoles || []).filter(id => guild.roles.cache.has(id)).slice(0, 20);
    const exemptChannels = (config.bypassChannels || []).filter(id => guild.channels.cache.has(id)).slice(0, 50);

    const ruleNames = NATIVE_RULE_NAMES;

    const deleteRuleIfExists = async (ruleName: string) => {
      const existing = existingRules.find(r => r.name === ruleName);
      if (existing) {
        logger.info('AutoModService', `Suppression de la règle native Discord "${ruleName}" pour ${guild.name}`);
        await existing.delete(m.y2_am_audit_config_changed({}, { locale })).catch(async e => {
          // 200006 : sur un serveur communautaire, la règle de mentions ne peut qu'être désactivée.
          if (e.code === 200006) return existing.setEnabled(false, m.y2_am_audit_config_changed({}, { locale }));
          throw e;
        }).catch(e => {
          logger.error('AutoModService', `Erreur lors de la suppression de la règle "${ruleName}" :`, e);
        });
      }
    };

    if (!config.discordAutoModEnabled) {
      await deleteRuleIfExists(ruleNames.spam);
      await deleteRuleIfExists(ruleNames.mentions);
      await deleteRuleIfExists(ruleNames.links);
      await deleteRuleIfExists(ruleNames.customWords);
      await deleteRuleIfExists(ruleNames.profanity);
      await deleteRuleIfExists(ruleNames.invites);
      return;
    }

    // 1. Règle Anti-Spam
    if (config.spamEnabled) {
      const existingSpam = findNativeRule(existingRules, ruleNames.spam, AutoModerationRuleTriggerType.Spam);
      const actions: AutoModerationActionOptions[] = [
        {
          type: AutoModerationActionType.BlockMessage,
          metadata: {
            customMessage: m.y2_am_block_spam({}, { locale })
          }
        }
      ];
      if (logChannelId) {
        actions.push({
          type: AutoModerationActionType.SendAlertMessage,
          metadata: {
            channel: logChannelId
          }
        });
      }

      const ruleData = {
        name: ruleNames.spam,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: AutoModerationRuleTriggerType.Spam,
        triggerMetadata: {},
        actions,
        enabled: true,
        exemptRoles,
        exemptChannels
      };

      try {
        if (existingSpam) {
          logger.info('AutoModService', `Mise à jour de la règle native Discord "${ruleNames.spam}" pour ${guild.name}`);
          await existingSpam.edit(ruleData);
        } else {
          logger.info('AutoModService', `Création de la règle native Discord "${ruleNames.spam}" pour ${guild.name}`);
          await guild.autoModerationRules.create(ruleData);
        }
      } catch (err) {
        logger.error('AutoModService', `Erreur lors de la création/modification de la règle "${ruleNames.spam}"${requestOf(err)} :`, err);
      }
    } else {
      await deleteRuleIfExists(ruleNames.spam);
    }

    // 2. Règle Anti-Mentions
    if (config.mentionsEnabled) {
      const existingMentions = findNativeRule(existingRules, ruleNames.mentions, AutoModerationRuleTriggerType.MentionSpam);
      const actions: AutoModerationActionOptions[] = [
        {
          type: AutoModerationActionType.BlockMessage,
          metadata: {
            customMessage: m.y2_am_block_mentions({}, { locale })
          }
        }
      ];
      if (logChannelId) {
        actions.push({
          type: AutoModerationActionType.SendAlertMessage,
          metadata: {
            channel: logChannelId
          }
        });
      }

      // mentionTotalLimit doit être compris entre 1 et 50
      const limit = Math.max(1, Math.min(50, config.mentionsLimit || 5));

      const ruleData = {
        name: ruleNames.mentions,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: AutoModerationRuleTriggerType.MentionSpam,
        triggerMetadata: {
          mentionTotalLimit: limit
        },
        actions,
        enabled: true,
        exemptRoles,
        exemptChannels
      };

      try {
        if (existingMentions) {
          logger.info('AutoModService', `Mise à jour de la règle native Discord "${ruleNames.mentions}" pour ${guild.name}`);
          await existingMentions.edit(ruleData);
        } else {
          logger.info('AutoModService', `Création de la règle native Discord "${ruleNames.mentions}" pour ${guild.name}`);
          await guild.autoModerationRules.create(ruleData);
        }
      } catch (err) {
        logger.error('AutoModService', `Erreur lors de la création/modification de la règle "${ruleNames.mentions}"${requestOf(err)} :`, err);
      }
    } else {
      await deleteRuleIfExists(ruleNames.mentions);
    }

    // 3. Règle Anti-Liens & Invitations
    if (config.linksEnabled) {
      const existingLinks = existingRules.find(r => r.name === ruleNames.links);
      const actions: AutoModerationActionOptions[] = [
        {
          type: AutoModerationActionType.BlockMessage,
          metadata: {
            customMessage: config.linksAction === 'CENSOR'
              ? censorBlockMessage(locale)
              : m.y2_am_block_link({}, { locale })
          }
        }
      ];
      if (logChannelId) {
        actions.push({
          type: AutoModerationActionType.SendAlertMessage,
          metadata: {
            channel: logChannelId
          }
        });
      }

      // Préparer les filtres de mots-clés pour les liens et invitations
      const keywordFilter = linksRuleKeywords(config);
      
      // La whitelist des domaines autorisés
      const allowList = linksAllowList(config);

      const ruleData = {
        name: ruleNames.links,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: AutoModerationRuleTriggerType.Keyword,
        triggerMetadata: {
          keywordFilter,
          allowList: allowList.length > 0 ? allowList : undefined
        },
        actions,
        enabled: true,
        exemptRoles,
        exemptChannels
      };

      try {
        if (existingLinks) {
          logger.info('AutoModService', `Mise à jour de la règle native Discord "${ruleNames.links}" pour ${guild.name}`);
          await existingLinks.edit(ruleData);
        } else {
          logger.info('AutoModService', `Création de la règle native Discord "${ruleNames.links}" pour ${guild.name}`);
          await guild.autoModerationRules.create(ruleData);
        }
      } catch (err) {
        logger.error('AutoModService', `Erreur lors de la création/modification de la règle "${ruleNames.links}"${requestOf(err)} :`, err);
      }
    } else {
      await deleteRuleIfExists(ruleNames.links);
    }

    // 4. Règle Custom Words Filter
    if (config.customWordsEnabled && config.customWords?.length > 0) {
      const existingCustomWords = existingRules.find(r => r.name === ruleNames.customWords);
      const actions = buildNativeActions(config.customWordsAction, config.customWordsTimeoutSec, logChannelId, m.y2_am_block_word({}, { locale }), locale);

      const keywords = (config.customWords as string[])
        .map((w: string) => w.trim().toLowerCase())
        .filter((w: string) => w.length > 0 && w.length <= 60)
        .slice(0, 1000);

      if (keywords.length > 0) {
        const allowList = (config.customWordsAllowList || [])
          .map((w: string) => w.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, 100);

        const ruleData = {
          name: ruleNames.customWords,
          eventType: AutoModerationRuleEventType.MessageSend,
          triggerType: AutoModerationRuleTriggerType.Keyword,
          triggerMetadata: {
            keywordFilter: keywords,
            allowList: allowList.length > 0 ? allowList : undefined
          },
          actions,
          enabled: true,
          exemptRoles,
          exemptChannels
        };

        try {
          if (existingCustomWords) {
            logger.info('AutoModService', `Mise à jour de la règle native Discord "${ruleNames.customWords}" pour ${guild.name}`);
            await existingCustomWords.edit(ruleData);
          } else {
            logger.info('AutoModService', `Création de la règle native Discord "${ruleNames.customWords}" pour ${guild.name}`);
            await guild.autoModerationRules.create(ruleData);
          }
        } catch (err) {
          logger.error('AutoModService', `Erreur lors de la création/modification de la règle "${ruleNames.customWords}"${requestOf(err)} :`, err);
        }
      } else {
        await deleteRuleIfExists(ruleNames.customWords);
      }
    } else {
      await deleteRuleIfExists(ruleNames.customWords);
    }

    // 5. Règle Profanity Filter (KeywordPreset)
    if (config.profanityEnabled) {
      const existingProfanity = findNativeRule(existingRules, ruleNames.profanity, AutoModerationRuleTriggerType.KeywordPreset);
      const actions = buildNativeActions(config.profanityAction, config.profanityTimeoutSec, logChannelId, m.y2_am_block_profanity({}, { locale }), locale);

      const presets: AutoModerationRuleKeywordPresetType[] = [];
      if (config.profanityPresetProfanity) presets.push(AutoModerationRuleKeywordPresetType.Profanity);
      if (config.profanityPresetSexual) presets.push(AutoModerationRuleKeywordPresetType.SexualContent);
      if (config.profanityPresetSlurs) presets.push(AutoModerationRuleKeywordPresetType.Slurs);

      if (presets.length > 0) {
        const allowList = (config.profanityAllowList || [])
          .map((w: string) => w.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, 100);

        const ruleData = {
          name: ruleNames.profanity,
          eventType: AutoModerationRuleEventType.MessageSend,
          triggerType: AutoModerationRuleTriggerType.KeywordPreset,
          triggerMetadata: {
            presets,
            allowList: allowList.length > 0 ? allowList : undefined
          },
          actions,
          enabled: true,
          exemptRoles,
          exemptChannels
        };

        try {
          if (existingProfanity) {
            logger.info('AutoModService', `Mise à jour de la règle native Discord "${ruleNames.profanity}" pour ${guild.name}`);
            await existingProfanity.edit(ruleData);
          } else {
            logger.info('AutoModService', `Création de la règle native Discord "${ruleNames.profanity}" pour ${guild.name}`);
            await guild.autoModerationRules.create(ruleData);
          }
        } catch (err) {
          logger.error('AutoModService', `Erreur lors de la création/modification de la règle "${ruleNames.profanity}"${requestOf(err)} :`, err);
        }
      } else {
        await deleteRuleIfExists(ruleNames.profanity);
      }
    } else {
      await deleteRuleIfExists(ruleNames.profanity);
    }

    // 6. Règle Invite Filter
    if (config.inviteFilterEnabled) {
      const existingInvites = existingRules.find(r => r.name === ruleNames.invites);
      const actions = buildNativeActions(config.inviteFilterAction, config.inviteFilterTimeoutSec, logChannelId, m.y2_am_block_invite({}, { locale }), locale);

      const keywordFilter = INVITE_KEYWORDS;
      const allowList = inviteAllowList(config);

      const ruleData = {
        name: ruleNames.invites,
        eventType: AutoModerationRuleEventType.MessageSend,
        triggerType: AutoModerationRuleTriggerType.Keyword,
        triggerMetadata: {
          keywordFilter,
          allowList: allowList.length > 0 ? allowList : undefined
        },
        actions,
        enabled: true,
        exemptRoles,
        exemptChannels
      };

      try {
        if (existingInvites) {
          logger.info('AutoModService', `Mise à jour de la règle native Discord "${ruleNames.invites}" pour ${guild.name}`);
          await existingInvites.edit(ruleData);
        } else {
          logger.info('AutoModService', `Création de la règle native Discord "${ruleNames.invites}" pour ${guild.name}`);
          await guild.autoModerationRules.create(ruleData);
        }
      } catch (err) {
        logger.error('AutoModService', `Erreur lors de la création/modification de la règle "${ruleNames.invites}"${requestOf(err)} :`, err);
      }
    } else {
      await deleteRuleIfExists(ruleNames.invites);
    }

  } catch (err) {
    logger.error('AutoModService', 'Erreur globale lors de la synchronisation des règles AutoMod Discord Native :', err);
    throw err;
  }
}

/**
 * Synchronise la règle native d'AutoMod de Discord pour les pseudos de profil de membre (MEMBER_PROFILE)
 */
export function syncDiscordAutoModProfileRule(client: Client, guildId: string): Promise<void> {
  return withLock(`automod-native-profile:${guildId}`, () => applyDiscordAutoModProfileRule(client, guildId));
}

async function applyDiscordAutoModProfileRule(client: Client, guildId: string): Promise<void> {
  try {
    const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
    if (!guild) {
      logger.warn('AutoModService', `Impossible de synchroniser la règle AutoMod Pseudos : Serveur ${guildId} introuvable ou inaccessible par le bot.`);
      return;
    }

    const guildDb = await prisma.guild.findUnique({
      where: { id: guildId },
      select: {
        nickModDiscordAutoModSync: true,
        nicknameModerationWhitelist: true,
        nicknameModerationBypass: true,
        nickModCheckGlobal: true,
        nickModCheckCustom: true,
        nickModDisabledCategories: true,
      }
    });

    if (!guildDb) return;

    const existingRules = await guild.autoModerationRules.fetch().catch((err) => {
      logger.warn('AutoModService', `Impossible de récupérer les règles AutoMod pour ${guild.name} (${guildId}) :`, err);
      return null;
    });

    if (!existingRules) return;

    const ruleName = 'Kotbo AutoMod - Pseudos';
    const existingRule = existingRules.find(r => r.name === ruleName);

    const deleteRule = async () => {
      if (existingRule) {
        logger.info('AutoModService', `Suppression de la règle native Discord "${ruleName}" pour ${guild.name}`);
        await existingRule.delete(m.y2_am_audit_config_changed({}, { locale: await resolveGuildLocale(guildId, guild.preferredLocale) })).catch(e => {
          logger.error('AutoModService', `Erreur lors de la suppression de la règle "${ruleName}" :`, e);
        });
      }
    };

    if (!guildDb.nickModDiscordAutoModSync) {
      await deleteRule();
      return;
    }

    // Charger les mots bannis. Une lecture ratée lève : prise pour une liste vide, elle supprimerait la règle.
    const bannedWords = await loadSelectedWords(guildId, {
      checkGlobal: guildDb.nickModCheckGlobal,
      checkCustom: guildDb.nickModCheckCustom,
      disabledCategories: guildDb.nickModDisabledCategories,
    }, { throwOnError: true });

    // Limites de Discord: mots clés <= 60 caractères, max 1000 mots
    const keywords = bannedWords
      .map(w => w.trim().toLowerCase())
      .filter(w => w.length > 0 && w.length <= 60 && !isReservedByNicknameModeration(w))
      .slice(0, 1000);

    if (keywords.length === 0) {
      // Discord nécessite au moins 1 mot-clé dans les filtres personnalisés
      await deleteRule();
      return;
    }

    const exemptRoles = (guildDb.nicknameModerationBypass || []).filter(id => guild.roles.cache.has(id)).slice(0, 20);
    // Limite Discord pour l'allowList : max 100
    const allowList = (guildDb.nicknameModerationWhitelist || [])
      .map(w => w.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 100);

    const actions: AutoModerationActionOptions[] = [
      {
        type: 4 as AutoModerationActionType // BLOCK_MEMBER_INTERACTION
      }
    ];

    const alertChannelId = await usableNativeAlertChannelId(guild);
    if (alertChannelId) {
      actions.push({
        type: 2 as AutoModerationActionType, // SEND_ALERT_MESSAGE
        metadata: {
          channel: alertChannelId
        }
      });
    }

    const ruleData = {
      name: ruleName,
      eventType: 2 as AutoModerationRuleEventType, // MEMBER_UPDATE
      triggerType: 6 as AutoModerationRuleTriggerType, // MEMBER_PROFILE
      triggerMetadata: {
        keywordFilter: keywords,
        allowList: allowList.length > 0 ? allowList : undefined
      },
      actions,
      enabled: true,
      exemptRoles,
      exemptChannels: []
    };

    const target = findNativeRule(existingRules, ruleName, 6 as AutoModerationRuleTriggerType);
    if (target) {
      logger.info('AutoModService', `Mise à jour de la règle native Discord "${ruleName}" pour ${guild.name}`);
      await target.edit(ruleData).catch(err => {
        logger.error('AutoModService', `Erreur lors de la modification de la règle "${ruleName}" :`, err);
      });
    } else {
      logger.info('AutoModService', `Création de la règle native Discord "${ruleName}" pour ${guild.name}`);
      await guild.autoModerationRules.create(ruleData).catch(err => {
        logger.error('AutoModService', `Erreur lors de la création de la règle "${ruleName}" :`, err);
      });
    }
  } catch (err) {
    logger.error('AutoModService', 'Erreur globale lors de la synchronisation de la règle AutoMod Pseudos Discord Native :', err);
  }
}


/**
 * Analyse un message et applique des sanctions si nécessaire
 * @returns true si le message a été supprimé ou l'utilisateur sanctionné (interrompre le traitement)
 */
export async function handleAutoMod(message: Message, client: Client): Promise<boolean> {
  // Ignorer si message privé, envoyé par un bot, ou par un administrateur du serveur
  if (!message.guild || !message.member || message.author.bot) return false;
  if (message.member.permissions.has(PermissionFlagsBits.Administrator)) return false;

  try {
    const guildId = message.guild.id;
    const config = await getOrCreateAutoModConfig(guildId);

    // Vérifier si le rôle ou le salon est exempté
    if (isChannelExempt(message.channel, config.bypassChannels)) return false;
    const hasBypassRole = message.member.roles.cache.some(r => config.bypassRoles.includes(r.id));
    if (hasBypassRole) return false;

    const content = message.content;
    const userId = message.author.id;
    const locale = await resolveGuildLocale(guildId, message.guild.preferredLocale);

    // 0. Mode lent préventif (débit global du salon)
    if (config.preventiveSlowmodeEnabled) {
      await handlePreventiveSlowmode(message, {
        msgThreshold: config.preventiveSlowmodeMsgThreshold,
        minUsers: config.preventiveSlowmodeMinUsers,
        windowSec: config.preventiveSlowmodeWindowSec,
        slowmodeSec: config.preventiveSlowmodeSeconds,
        durationMin: config.preventiveSlowmodeMinutes,
      });
    }

    // 1. Anti-Spam
    if (config.spamEnabled) {
      const trackerKey = `${guildId}:${userId}`;
      const now = Date.now();
      const userTimes = userMessageTimestamps.get(trackerKey) || [];

      // Nettoyer les vieux messages hors de la fenêtre d'intervalle
      const thresholdTime = now - (config.spamIntervalSeconds * 1000);
      const recentTimes = userTimes.filter(t => t > thresholdTime);
      recentTimes.push(now);
      setBounded(userMessageTimestamps, trackerKey, recentTimes, 50_000);

      if (recentTimes.length > config.spamLimit) {
        // Déclencher sanction de Spam
        await deleteMessage(message);
        if (
          config.spamGroupSlowmodeEnabled
          && await handleGroupSpam(message, config.spamGroupSlowmodeSeconds, config.spamGroupSlowmodeMinutes)
        ) {
          return true;
        }
        await applySanction(
          message,
          config.spamAction,
          m.y2_am_spam({}, { locale }),
          client
        );
        return true;
      }
    }

    // 2. Anti-Liens / Invitations Discord
    if (config.linksEnabled) {
      const inviteRegex = /(discord\.(gg|io|me|li)\/.+|discord\.com\/invite\/.+)/gi;
      if (inviteRegex.test(content)) {
        // Vérifier si le lien appartient à la whitelist
        const domains = config.linksWhitelist || [];
        const isWhitelisted = domains.some((domain: string) => content.includes(domain));

        if (!isWhitelisted) {
          if (config.linksAction === 'CENSOR') {
            const ranges: CensorRange[] = [...content.matchAll(INVITE_LINK_REGEX)]
              .map(match => ({ start: match.index, end: match.index + match[0].length, kind: 'invite' as const }));
            await censorPostedMessage(message, ranges, m.y2_am_invite_share({}, { locale }));
            return true;
          }
          await deleteMessage(message);
          await applySanction(
            message,
            config.linksAction,
            m.y2_am_invite_share_reason({}, { locale }),
            client
          );
          return true;
        }
      }
    }

    // 3. Limite de majuscules (Caps Lock)
    if (config.capsEnabled) {
      const percent = getUppercasePercentage(content, config.capsMinLength);

      if (percent !== null && percent >= config.capsThresholdPercent) {
        await deleteMessage(message);
        await applySanction(
          message,
          'WARN',
          m.y2_am_caps({ percent: Math.round(percent) }, { locale }),
          client
        );
        return true;
      }
    }

    // 3a. Symboles haineux en Unicode (liste prédéfinie, symboles autorisés exclus)
    if (config.hateSymbolsEnabled) {
      const symbol = findHateSymbol(content, config.hateSymbolsAllowed);
      if (symbol) {
        await deleteMessage(message);
        await applySanction(message, config.hateSymbolsAction, m.y2_am_hate_symbol({ symbol: symbol.label }, { locale }), client);
        return true;
      }
    }

    // 3b. Emojis, stickers et serveurs d'origine interdits (sanction par règle)
    if (await handleEmojiBan(message, client)) return true;

    // 4. Limite d'émojis
    if (config.emojisEnabled) {
      const customEmojiRegex = /<a?:\w+:\d+>/g;
      const unicodeEmojiRegex = /[\u{1F300}-\u{1F9FF}]|[\u{2700}-\u{27BF}]|[\u{1F600}-\u{1F64F}]|[\u{1F680}-\u{1F6FF}]|[\u{2600}-\u{26FF}]|[\u{1F1E6}-\u{1F1FF}]/gu;
      
      const customCount = (content.match(customEmojiRegex) || []).length;
      const unicodeCount = (content.match(unicodeEmojiRegex) || []).length;
      const totalEmojis = customCount + unicodeCount;

      if (totalEmojis > config.emojisLimit) {
        await deleteMessage(message);
        await applySanction(
          message,
          'WARN',
          m.y2_am_emojis({ count: totalEmojis }, { locale }),
          client
        );
        return true;
      }
    }

    // 5. Limite de mentions
    if (config.mentionsEnabled) {
      const mentionCount = message.mentions.users.size + message.mentions.roles.size;
      if (mentionCount > config.mentionsLimit) {
        await deleteMessage(message);
        await applySanction(
          message,
          'TIMEOUT',
          m.y2_am_mentions({ count: mentionCount }, { locale }),
          client
        );
        return true;
      }
    }

    // 6. Anti-Troll Everyone / Here
    if (config.antiEveryoneEnabled) {
      const hasMentionEveryonePermission = message.member?.permissionsIn(message.channelId).has(PermissionFlagsBits.MentionEveryone);
      if (!hasMentionEveryonePermission) {
        const contentLower = content.toLowerCase();
        if (message.mentions.everyone || contentLower.includes('@everyone') || contentLower.includes('@here')) {
          await deleteMessage(message);
          await applySanction(
            message,
            config.antiEveryoneAction || 'DELETE_AND_WARN',
            m.y2_am_everyone({}, { locale }),
            client
          );
          return true;
        }
      }
    }
  } catch (err) {
    logger.error('AutoModService', "Erreur lors de l'exécution d'AutoMod :", err);
  }

  return false;
}

/**
 * Supprime proprement le message fautif
 */
async function deleteMessage(message: Message) {
  await message.delete().catch(e => logger.warn('AutoModService', 'Impossible de supprimer le message :', e));
}

/** Une invitation, protocole compris, sans déborder sur la suite de la phrase. */
const INVITE_LINK_REGEX = /\S*(?:discord\.(?:gg|io|me|li)\/|discord(?:app)?\.com\/invite\/)\S*/gi;

function publishCensorEvent(guildId: string, userId: string, channelId: string, rule: string, matchedContent: string | null) {
  kotboEventBus.publish('automod:triggered', {
    guildId,
    userId,
    channelId,
    rule,
    matchedContent: matchedContent ? matchedContent.slice(0, 1000) : null,
    action: 'CENSOR',
    timestamp: Date.now(),
  });
}

/**
 * Censure d'un message déjà publié (détection côté bot) : la version masquée
 * est republiée avant la suppression, pour recopier les pièces jointes tant
 * qu'elles existent. Si la republication échoue, le message est tout de même
 * supprimé : il enfreint la règle.
 */
async function censorPostedMessage(message: Message, ranges: CensorRange[], rule: string) {
  publishCensorEvent(message.guild!.id, message.author.id, message.channelId, rule, message.content);

  if (ranges.length > 0) {
    await repostCensored({
      guild: message.guild!,
      channelId: message.channelId,
      userId: message.author.id,
      content: message.content,
      ranges,
      files: message.attachments.map(a => a.url),
    }).catch(err => logger.warn('AutoModService', 'Republication censurée impossible :', err));
  }
  await deleteMessage(message);
}

/**
 * Plages à masquer pour une règle native réglée sur « Censurer », ou `null`
 * si la règle n'est pas une règle Kotbo en mode censure.
 *
 * Discord ne signale que la première correspondance d'une règle : on
 * recherche nous-mêmes toutes les occurrences pour que la version republiée
 * ne laisse rien passer (un webhook échappe à l'AutoMod).
 */
function censorRangesForRule(
  ruleName: string,
  config: AutoModConfig,
  content: string,
  locale: BotLocale,
): { ranges: CensorRange[]; matchedKind: (text: string) => CensorKind; rule: string } | null {
  const asWord = () => 'word' as const;

  switch (ruleName) {
    case NATIVE_RULE_NAMES.customWords:
      if (config.customWordsAction !== 'CENSOR') return null;
      return {
        ranges: findKeywordRanges(content, config.customWords ?? [], config.customWordsAllowList ?? [], 'word'),
        matchedKind: asWord,
        rule: m.y2_am_rule_word({}, { locale }),
      };

    case NATIVE_RULE_NAMES.profanity:
      if (config.profanityAction !== 'CENSOR') return null;
      // Les listes des préréglages Discord ne sont pas publiques : seul le
      // passage signalé par Discord est connu.
      return { ranges: [], matchedKind: asWord, rule: m.y2_am_rule_profanity({}, { locale }) };

    case NATIVE_RULE_NAMES.invites:
      if (config.inviteFilterAction !== 'CENSOR') return null;
      return {
        ranges: findKeywordRanges(content, INVITE_KEYWORDS, inviteAllowList(config), 'invite'),
        matchedKind: classifyLink,
        rule: m.y2_am_rule_invite({}, { locale }),
      };

    case NATIVE_RULE_NAMES.links: {
      if (config.linksAction !== 'CENSOR') return null;
      const allowList = linksAllowList(config);
      return {
        ranges: [
          ...(linksLevel(config) === 0 ? [] : findKeywordRanges(content, LINK_KEYWORDS, allowList, 'link')),
          ...findKeywordRanges(content, INVITE_KEYWORDS, allowList, 'invite'),
        ],
        matchedKind: classifyLink,
        rule: m.y2_am_rule_link({}, { locale }),
      };
    }

    default:
      return null;
  }
}

/**
 * Journalise un déclenchement de l'AutoMod Discord, et pose un warn si le
 * serveur l'a demandé pour les règles qui ne sont pas celles de Kotbo.
 * Une règle qui bloque ET alerte déclenche deux exécutions : seule l'action
 * principale est retenue, pour ne compter qu'un événement par message.
 */
/** Raison d'un avertissement AutoMod Discord : la règle déclenchée et le passage bloqué entre guillemets. */
export function discordAutoModReason(ruleName: string, matched: string | null | undefined): string {
  const passage = matched?.replace(/\s+/g, ' ').trim().slice(0, 80);
  return passage ? `[AutoMod Discord] ${ruleName} : « ${passage} »` : `[AutoMod Discord] ${ruleName}`;
}

async function recordDiscordAutoModEvent(
  execution: AutoModerationActionExecution,
  rule: { name: string; actions: Array<{ type: AutoModerationActionType }>; triggerType: number },
  config: AutoModConfig,
): Promise<void> {
  const type = execution.action.type;
  const blocks = rule.actions.some((a) => a.type === AutoModerationActionType.BlockMessage);
  if (blocks ? type !== AutoModerationActionType.BlockMessage : type === AutoModerationActionType.SendAlertMessage && rule.actions.length > 1) return;

  const managed = (Object.values(NATIVE_RULE_NAMES) as string[]).includes(rule.name);
  const action = type === AutoModerationActionType.BlockMessage ? 'BLOCK' : type === AutoModerationActionType.Timeout ? 'TIMEOUT' : 'ALERT';
  if (action !== 'ALERT') {
    const warned = action === 'BLOCK' && !managed && config.discordRulesWarn;
    markDiscordAutoMod({ guildId: execution.guild.id, userId: execution.userId, action: action === 'TIMEOUT' ? 'TIMEOUT' : warned ? 'WARN' : 'DELETE', blocked: action === 'BLOCK', channelId: execution.channelId, messageId: execution.messageId });
  }
  try {
    await prisma.discordAutoModEvent.create({
      data: {
        guildId: execution.guild.id,
        ruleId: execution.ruleId,
        ruleName: rule.name.slice(0, 200),
        triggerType: rule.triggerType,
        action,
        userId: execution.userId,
        channelId: execution.channelId,
        keyword: execution.matchedKeyword?.slice(0, 200) ?? null,
        content: execution.content ? execution.content.slice(0, 500) : null,
        matchedContent: execution.matchedContent?.slice(0, 200) || null,
        managed,
      },
    });
  } catch (err) {
    logger.warn('AutoModService', 'Journal AutoMod Discord impossible :', err);
  }

  if (managed || !config.discordRulesWarn) return;
  const client = execution.guild.client;
  await registerWarnSanction({
    guildId: execution.guild.id,
    target: { id: execution.userId, tag: execution.user?.tag ?? execution.userId },
    moderator: { id: client.user!.id, tag: client.user!.tag },
    reason: discordAutoModReason(rule.name, execution.matchedContent ?? execution.matchedKeyword),
    client,
    weight: await getAutomodWarnWeight(execution.guild.id),
  }).catch((err) => logger.warn('AutoModService', 'Warn AutoMod Discord impossible :', err));
}

/**
 * Exécution d'une règle native Discord. Seules les règles Kotbo réglées sur
 * « Censurer » sont traitées ici : Discord a déjà bloqué le message, le bot
 * le republie avec les passages interdits masqués.
 */
export async function handleAutoModExecution(execution: AutoModerationActionExecution): Promise<void> {
  const { guild, channelId, content, userId } = execution;

  const rule = execution.autoModerationRule
    ?? await guild.autoModerationRules.fetch(execution.ruleId).catch(() => null);
  if (!rule) return;

  const config = await getOrCreateAutoModConfig(guild.id);
  await recordDiscordAutoModEvent(execution, rule, config);

  if (execution.action.type !== AutoModerationActionType.BlockMessage) return;
  if (!channelId || !content) return;

  const censor = censorRangesForRule(rule.name, config, content, await resolveGuildLocale(guild.id, guild.preferredLocale));
  if (!censor) return;

  const ranges = [...censor.ranges];
  if (execution.matchedContent) {
    ranges.push(...findLiteralRanges(content, execution.matchedContent, censor.matchedKind(execution.matchedContent)));
  }
  // Sans plage, republier reviendrait à relayer le message tel quel.
  if (ranges.length === 0) return;

  publishCensorEvent(guild.id, userId, channelId, censor.rule, execution.matchedContent);
  queueCensoredRepost({ guild, channelId, userId, content, ranges });
}

/**
 * Applique une sanction (WARN, TIMEOUT, ou DELETE_AND_WARN)
 */
async function applySanction(message: Message, action: string, reason: string, client: Client) {
  const guildId = message.guild!.id;
  const target = {
    id: message.author.id,
    tag: message.author.tag,
  };
  const moderator = {
    id: client.user!.id,
    tag: client.user!.tag,
  };

  // Publié avant tout le reste : un salon de logs absent ou une sanction qui
  // échoue plus bas ne doivent pas priver les automatisations de l'événement.
  kotboEventBus.publish('automod:triggered', {
    guildId,
    userId: target.id,
    channelId: message.channelId,
    rule: reason.replace('[AutoMod] ', ''),
    matchedContent: message.content ? message.content.slice(0, 1000) : null,
    action: action === 'TIMEOUT' ? 'TIMEOUT' : action === 'DELETE_ONLY' ? 'DELETE' : 'WARN',
    timestamp: Date.now(),
  });

  // Informer l'utilisateur dans le salon d'origine de manière éphémère (ou message normal supprimé rapidement)
  const locale = await resolveGuildLocale(guildId, message.guild!.preferredLocale);
  if (action !== 'DELETE_ONLY') {
    const warnAlert = message.channel.isSendable() ? await message.channel.send(m.y2_am_removed_notice({ userId: message.author.id, reason: reason.replace('[AutoMod] ', '') }, { locale })).catch(() => null) : null;
    if (warnAlert) {
      setTimeout(() => {
        warnAlert.delete().catch(() => null);
      }, 6000);
    }
  }

  // Générer la transcription pour le message de preuve
  const evidenceLinks: string[] = [];
  if (action === 'WARN' || action === 'DELETE_AND_WARN' || action === 'TIMEOUT') {
    try {
      const { generateTranscriptFromMessages } = await import('../features/transcriptService.js');
      const transcript = await generateTranscriptFromMessages(message.channel as TextChannel, [message]);
      const { getDashboardUrl } = await import('../../api/shared.js');
      const dashboardUrl = getDashboardUrl();
      const transcriptUrl = `${toPublicUrl(dashboardUrl)}${transcript.url}`;
      evidenceLinks.push(transcriptUrl);
    } catch (err) {
      logger.warn('AutoModService', 'Impossible de générer la transcription pour le message de preuve :', err);
    }
  }

  // Notifier dans le salon de log si configuré
  try {
    const embed = new EmbedBuilder()
      .setTitle(m.y2_am_sanction_title({}, { locale }))
      .setDescription(m.y2_am_sanction_desc({ userId: target.id }, { locale }))
      .addFields(
        { name: m.y2_am_field_user({}, { locale }), value: `${target.tag} (<@${target.id}>)`, inline: true },
        { name: m.y2_am_field_action({}, { locale }), value: action, inline: true },
        { name: m.y2_am_field_reason({}, { locale }), value: reason, inline: false },
        { name: m.y2_am_field_channel({}, { locale }), value: `<#${message.channel.id}>`, inline: true }
      )
      .setColor('#ED4245')
      .setTimestamp();

    {
      const logChannel = await resolveEventLogChannel(message.guild!, 'automod_sanction', 'AutoModService');
      if (logChannel) {
        await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
      }
    }

    await mirrorModlogToStaffServer(client, guildId, embed);
  } catch (err) {
    logger.warn('AutoModService', "Impossible d'envoyer le log AutoMod :", err);
  }

  // Appliquer l'effet de sanction réel
  if (action === 'WARN' || action === 'DELETE_AND_WARN') {
    await registerWarnSanction({
      guildId,
      target,
      moderator,
      reason,
      client,
      evidenceLinks,
      weight: await getAutomodWarnWeight(guildId),
    });
  } else if (action === 'TIMEOUT') {
    // Timeout de 10 minutes par défaut pour l'AutoMod
    const tenMinutesMs = 10 * 60 * 1000;
    await registerTimeoutSanction({
      guildId,
      target,
      moderator,
      reason,
      durationMs: tenMinutesMs,
      member: message.member!,
      client,
      evidenceLinks,
    });
  }
}

/**
 * Gère la détection de ghost ping lors de la suppression d'un message
 */
export async function handleGhostPingDelete(message: Message | PartialMessage, client: Client) {
  if (message.partial) return;
  if (!message.guild || !message.member || message.author.bot) return;
  if (message.member.permissions.has(PermissionFlagsBits.Administrator)) return;

  try {
    const guildId = message.guild.id;
    const config = await getOrCreateAutoModConfig(guildId);

    if (!config.ghostPingEnabled) return;

    // Bypasser si l'auteur du message est membre du personnel (staff)
    const guildDb = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { baseStaffRoleId: true, moderatorRoleId: true, testStaffRoleId: true }
    });
    const isStaffRole = message.member.roles.cache.some(r => 
      (guildDb?.baseStaffRoleId && r.id === guildDb.baseStaffRoleId) ||
      (guildDb?.moderatorRoleId && r.id === guildDb.moderatorRoleId) ||
      (guildDb?.testStaffRoleId && r.id === guildDb.testStaffRoleId)
    );
    const isStaffDb = await prisma.staffMember.findUnique({
      where: { guildId_userId: { guildId, userId: message.author.id }, ...(await staffOnly(guildId)) }
    });
    if (isStaffRole || !!isStaffDb) return;

    // Vérifier si le rôle ou le salon est exempté
    if (isChannelExempt(message.channel, config.bypassChannels)) return;
    const hasBypassRole = message.member.roles.cache.some(r => config.bypassRoles.includes(r.id));
    if (hasBypassRole) return;

    // Vérifier via l'Audit Log si c'est un staff qui a supprimé le message
    // Si oui, ne pas déclencher le ghost ping (ce n'est pas l'auteur qui a supprimé)
    try {
      await new Promise(resolve => setTimeout(resolve, 500)); // Laisser le temps à l'audit log de se mettre à jour
      const auditLogs = await message.guild.fetchAuditLogs({
        type: AuditLogEvent.MessageDelete,
        limit: 5,
      });

      const deletionLog = auditLogs.entries.find(entry => {
        const isRecent = Date.now() - entry.createdTimestamp < 5000;
        const isTargetMessage =
          (entry.target as { id?: string } | null)?.id === message.author.id &&
          (entry.extra as { channel?: { id?: string } } | null)?.channel?.id === message.channel.id;
        return isRecent && isTargetMessage;
      });

      if (deletionLog && deletionLog.executor?.id !== message.author.id) {
        // Un autre membre (staff) a supprimé le message → pas de ghost ping
        return;
      }
    } catch {
      // Si on ne peut pas lire l'audit log (permissions manquantes), on continue normalement
    }

    // Récupérer les mentions cibles (exclure l'auteur et les bots)
    const targetUsers = message.mentions.users.filter(user => !user.bot && user.id !== message.author.id);
    const targetRoles = message.mentions.roles;
    const hasEveryone = message.mentions.everyone;

    if (targetUsers.size === 0 && targetRoles.size === 0 && !hasEveryone) return;

    await triggerGhostPingAlert(message as Message, targetUsers, targetRoles, hasEveryone, false, config, client);
  } catch (err) {
    logger.error('AutoModService', 'Erreur lors de la détection de ghost ping sur suppression :', err);
  }
}

/**
 * Gère la détection de ghost ping lors de la modification d'un message
 */
export async function handleGhostPingUpdate(
  oldMessage: Message | PartialMessage,
  newMessage: Message | PartialMessage,
  client: Client
) {
  if (oldMessage.partial || newMessage.partial) return;
  if (!oldMessage.guild || !oldMessage.member || oldMessage.author.bot) return;
  if (oldMessage.member.permissions.has(PermissionFlagsBits.Administrator)) return;

  try {
    const guildId = oldMessage.guild.id;
    const config = await getOrCreateAutoModConfig(guildId);

    if (!config.ghostPingEnabled) return;

    // Bypasser si l'auteur du message est membre du personnel (staff)
    const guildDb = await prisma.guild.findUnique({
      where: { id: guildId },
      select: { baseStaffRoleId: true, moderatorRoleId: true, testStaffRoleId: true }
    });
    const isStaffRole = oldMessage.member.roles.cache.some(r => 
      (guildDb?.baseStaffRoleId && r.id === guildDb.baseStaffRoleId) ||
      (guildDb?.moderatorRoleId && r.id === guildDb.moderatorRoleId) ||
      (guildDb?.testStaffRoleId && r.id === guildDb.testStaffRoleId)
    );
    const isStaffDb = await prisma.staffMember.findUnique({
      where: { guildId_userId: { guildId, userId: oldMessage.author.id }, ...(await staffOnly(guildId)) }
    });
    if (isStaffRole || !!isStaffDb) return;

    // Vérifier si le rôle ou le salon est exempté
    if (isChannelExempt(oldMessage.channel, config.bypassChannels)) return;
    const hasBypassRole = oldMessage.member.roles.cache.some(r => config.bypassRoles.includes(r.id));
    if (hasBypassRole) return;

    // Trouver les mentions supprimées lors de l'édition
    const deletedUsers = oldMessage.mentions.users.filter(user => 
      !user.bot && 
      user.id !== oldMessage.author.id && 
      !newMessage.mentions.users.has(user.id)
    );
    const deletedRoles = oldMessage.mentions.roles.filter(role => 
      !newMessage.mentions.roles.has(role.id)
    );
    const deletedEveryone = oldMessage.mentions.everyone && !newMessage.mentions.everyone;

    if (deletedUsers.size === 0 && deletedRoles.size === 0 && !deletedEveryone) return;

    await triggerGhostPingAlert(oldMessage as Message, deletedUsers, deletedRoles, deletedEveryone, true, config, client);
  } catch (err) {
    logger.error('AutoModService', 'Erreur lors de la détection de ghost ping sur modification :', err);
  }
}

// Passé ce délai, la mention a eu le temps d'être vue : retirer le message n'est plus un ghost ping
const GHOST_PING_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Déclenche l'alerte et la sanction de ghost ping
 */
async function triggerGhostPingAlert(
  message: Message,
  targetUsers: Collection<string, User>,
  targetRoles: Collection<string, Role>,
  hasEveryone: boolean,
  isEdit: boolean,
  config: AutoModConfig,
  client: Client
) {
  if (Date.now() - message.createdTimestamp > GHOST_PING_MAX_AGE_MS) return;

  // Une cible qui a écrit dans le salon après la mention l'a vue : on la retire
  if (targetUsers.size > 0) {
    const after = await message.channel.messages.fetch({ after: message.id, limit: 100 }).catch(() => null);
    if (after) targetUsers = targetUsers.filter(u => !after.some(m => m.author.id === u.id));
  }
  if (targetUsers.size === 0 && targetRoles.size === 0 && !hasEveryone) return;

  const guildId = message.guild!.id;
  const author = message.author;
  const action = config.ghostPingAction || 'ALERT';

  // 1. Préparer la liste des cibles sans les mentionner à nouveau pour éviter un double ping
  const targetsList: string[] = [];
  targetUsers.forEach(u => targetsList.push(`**${u.username}**`));
  targetRoles.forEach(r => targetsList.push(`**@${r.name}**`));
  if (hasEveryone) targetsList.push('**@everyone / @here**');

  const targetsString = joinFieldEntries(targetsList, { separator: ', ', more: (count) => `+${count}` });
  const locale = await resolveGuildLocale(guildId, message.guild!.preferredLocale);
  const reason = isEdit
    ? m.y2_am_ghost_reason_edit({}, { locale })
    : m.y2_am_ghost_reason_delete({}, { locale });

  // 2. Envoyer un message d'alerte publique dans le salon d'origine
  const alertText = isEdit
    ? m.y2_am_ghost_alert_edit({ userId: author.id, targets: targetsString }, { locale })
    : m.y2_am_ghost_alert_delete({ userId: author.id, targets: targetsString }, { locale });

  if (message.channel.isSendable()) {
    await message.channel.send({ content: alertText, allowedMentions: { parse: [], users: [author.id] } }).catch(() => null);
  }

  // 3. Notifier dans le salon de log si configuré
  try {
    const embed = new EmbedBuilder()
      .setTitle(m.y2_am_ghost_title({}, { locale }))
      .setDescription(m.y2_am_ghost_desc({ channelId: message.channel.id }, { locale }))
      .addFields(
        { name: m.y2_am_field_user({}, { locale }), value: `${author.tag} (<@${author.id}>)`, inline: true },
        { name: m.y2_am_field_targets({}, { locale }), value: targetsString || m.y2_am_unknown_plural({}, { locale }), inline: true },
        { name: m.y2_am_field_action({}, { locale }), value: action, inline: true },
        { name: m.y2_am_field_type({}, { locale }), value: isEdit ? m.y2_am_type_edit({}, { locale }) : m.y2_am_type_delete({}, { locale }), inline: true }
      )
      .setColor('#ED4245')
      .setTimestamp();

    // Si le contenu original du message est disponible, l'ajouter de manière sécurisée
    if (message.content) {
      const contentSnippet = message.content.substring(0, 1024);
      embed.addFields({ name: m.y2_am_field_original({}, { locale }), value: contentSnippet, inline: false });
    }

    {
      const logChannel = await resolveEventLogChannel(message.guild!, 'automod_ghost_ping', 'AutoModService');
      if (logChannel) {
        await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
      }
    }

    await mirrorModlogToStaffServer(client, guildId, embed);
  } catch (err) {
    logger.warn('AutoModService', "Impossible d'envoyer le log de Ghost Ping :", err);
  }

  // 4. Appliquer une sanction d'avertissement (WARN) si configurée
  if (action === 'WARN') {
    const target = {
      id: author.id,
      tag: author.tag,
    };
    const moderator = {
      id: client.user!.id,
      tag: client.user!.tag,
    };

    await registerWarnSanction({
      guildId,
      target,
      moderator,
      reason,
      client,
      weight: await getAutomodWarnWeight(guildId),
    });
  }
}

// ── Autorisation ponctuelle d'un bot (/bypass bot) ──────────────────────────
// Le propriétaire autorise un bot à rejoindre UNE fois, dans les 10 minutes.
// Rangée dans le cache partagé : le shard qui voit l'arrivée n'est pas
// forcément celui qui a reçu la commande.

const BOT_BYPASS_TTL_SEC = 10 * 60;
type BotBypasses = Record<string, { by: string; expiresAt: number }>;

async function readBotBypasses(guildId: string): Promise<BotBypasses> {
  const all = (await cache.get<BotBypasses>(`antibot:bypass:${guildId}`)) ?? {};
  const now = Date.now();
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v.expiresAt > now));
}

const withBypassLock = <T>(guildId: string, task: () => Promise<T>) => withLock(`antibot:bypass:${guildId}`, task);

export function grantBotBypass(guildId: string, botId: string, byUserId: string): Promise<Date> {
  return withBypassLock(guildId, async () => {
    const all = await readBotBypasses(guildId);
    const expiresAt = Date.now() + BOT_BYPASS_TTL_SEC * 1000;
    all[botId] = { by: byUserId, expiresAt };
    await cache.set(`antibot:bypass:${guildId}`, all, BOT_BYPASS_TTL_SEC);
    return new Date(expiresAt);
  });
}

export async function listBotBypasses(guildId: string): Promise<BotBypasses> {
  return readBotBypasses(guildId);
}

/** Consomme l'autorisation d'un bot : valable une seule arrivée. */
function consumeBotBypass(guildId: string, botId: string): Promise<{ by: string } | null> {
  return withBypassLock(guildId, async () => {
    const all = await readBotBypasses(guildId);
    const grant = all[botId];
    if (!grant) return null;
    delete all[botId];
    await cache.set(`antibot:bypass:${guildId}`, all, BOT_BYPASS_TTL_SEC);
    return { by: grant.by };
  });
}

/**
 * Gère l'ajout d'un bot sur le serveur en mode sécurisé.
 * Si antiBotEnabled est actif, seul le propriétaire du serveur peut ajouter un bot.
 * Sinon, le bot ajouté est expulsé ou banni automatiquement.
 * Retourne false seulement si le bot devait être retiré et ne l'a pas été.
 * `auditAddedBy` : auteur déjà lu dans le journal (rejeu, bien après l'arrivée).
 */
export async function handleAntiBotAdd(member: GuildMember, client: Client, auditAddedBy?: string | null): Promise<boolean> {
  if (!member.user.bot) return true;
  if (!member.guild) return true;

  // Ne jamais s'expulser soi-même
  if (member.id === client.user?.id) return true;

  try {
    const guildId = member.guild.id;
    const config = await getOrCreateAutoModConfig(guildId);

    if (!config.antiBotEnabled) return true;

    const admittedKey = `antibot:admitted:${guildId}:${member.id}`;
    if (await cache.get(admittedKey)) return true;

    const bypass = await consumeBotBypass(guildId, member.id);
    if (bypass) {
      // Le rejeu du journal d'audit ne doit pas expulser un bot déjà autorisé (45 j = sa rétention).
      await cache.set(admittedKey, true, 45 * 24 * 60 * 60);
      logger.info('AutoModService', `Bot ${member.user.tag} (${member.id}) admis sur ${guildId} : autorisé par ${bypass.by} (/bypass bot)`);
      return true;
    }

    // Chercher qui a ajouté le bot via l'audit log
    let addedById: string | null = auditAddedBy ?? null;
    // Discord écrit parfois l'entrée un peu après l'arrivée : seconde lecture avant de juger.
    for (let attempt = 0; !addedById && attempt < 2; attempt++) try {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500));
      const auditLogs = await member.guild.fetchAuditLogs({
        type: AuditLogEvent.BotAdd,
        limit: 5,
      });

      const entry = auditLogs.entries.find(e => {
        const isRecent = Date.now() - e.createdTimestamp < 10000;
        return isRecent && e.targetId === member.id;
      });

      addedById = entry?.executorId ?? null;
    } catch {
      logger.warn('AutoModService', `Impossible de lire l'audit log pour l'ajout du bot ${member.user.tag} sur ${guildId}`);
    }

    // Si c'est le propriétaire ou un utilisateur bypass qui a ajouté le bot, on autorise
    const ownerId = member.guild.ownerId;
    if (addedById === ownerId) return true;
    if (addedById && (config.antiBotBypassUsers || []).includes(addedById)) return true;

    const action = config.antiBotAction || 'KICK';
    const locale = await resolveGuildLocale(guildId, member.guild.preferredLocale);
    const reason = m.y2_am_bot_reason({}, { locale });

    // Appliquer l'action
    let failed = false;
    if (action === 'BAN') {
      await member.ban({ reason }).catch(err => {
        failed = true;
        logger.warn('AutoModService', `Impossible de bannir le bot ${member.user.tag} :`, err);
      });
    } else {
      await member.kick(reason).catch(err => {
        failed = true;
        logger.warn('AutoModService', `Impossible d'expulser le bot ${member.user.tag} :`, err);
      });
    }

    if (!failed) logger.info('AutoModService', `Bot ${member.user.tag} (${member.id}) ${action === 'BAN' ? 'banni' : 'expulsé'} du serveur ${guildId} - ajouté par ${addedById ?? 'inconnu'} (non propriétaire)`);

    // Notifier dans le salon de log
    try {
      const embed = new EmbedBuilder()
        .setTitle(m.y2_am_bot_title({}, { locale }))
        .setDescription(failed
          ? m.y2_am_bot_desc_failed({ bot: member.user.tag }, { locale })
          : action === 'BAN'
          ? m.y2_am_bot_desc_banned({ bot: member.user.tag }, { locale })
          : m.y2_am_bot_desc_kicked({ bot: member.user.tag }, { locale }))
        .addFields(
          { name: 'Bot', value: `${member.user.tag} (<@${member.id}>)`, inline: true },
          { name: m.y2_am_field_added_by({}, { locale }), value: addedById ? `<@${addedById}>` : m.y2_am_unknown({}, { locale }), inline: true },
          { name: m.y2_am_field_action({}, { locale }), value: action, inline: true },
          { name: m.y2_am_field_reason({}, { locale }), value: m.y2_am_bot_why({}, { locale }), inline: false },
        )
        .setColor('#ED4245')
        .setTimestamp();

      {
        const logChannel = await resolveEventLogChannel(member.guild, 'security_anti_bot', 'AutoModService');
        if (logChannel) {
          await logChannel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
        }
      }

      await mirrorModlogToStaffServer(client, guildId, embed);
    } catch (err) {
      logger.warn('AutoModService', "Impossible d'envoyer le log anti-bot :", err);
    }

    // Notifier la personne qui a ajouté le bot (si identifiable)
    if (addedById && !failed) {
      const { notify } = await import('../notifications/notifyService.js');
      await notify({
        guildId: member.guild.id,
        userId: addedById,
        kind: 'security.admin_lock',
        title: m.y2_am_bot_dm_title({}, { locale }),
        message: action === 'BAN'
          ? m.y2_am_bot_dm_banned({ bot: member.user.tag, guild: member.guild.name }, { locale })
          : m.y2_am_bot_dm_kicked({ bot: member.user.tag, guild: member.guild.name }, { locale }),
        severity: 'WARNING',
      }).catch(() => null);
    }

    return !failed;
  } catch (err) {
    logger.error('AutoModService', "Erreur lors du traitement anti-bot :", err);
    return false;
  }
}
