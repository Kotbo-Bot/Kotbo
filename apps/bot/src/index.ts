import type { Prisma } from '@prisma/client';
import { trackGhostSignal } from './services/analytics/ghostActivityTracker.js';
import { recordModuleExecution, wasModuleExecutionTracked } from './services/analytics/moduleUsageBuffer.js';
import { commandLabel, recordCommandUsage } from './services/analytics/commandStatsService.js';
import { WELLBEING_COMMAND } from './services/staff/wellbeingAccessPolicy.js';
import { INSTANCE_BLOCKED_MESSAGE, isInstanceBlocked, shouldDeliverEvent } from './services/system/instanceBlock.js';
import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

import './utils/patchV2.js';
import './utils/branding.js';
import { getEffectiveLocale, resolveGuildLocale } from './utils/i18n.js';
import * as m from './lib/paraglide/messages.js';

import {
  Client,
  GatewayIntentBits,
  Partials,
  Collection,
  Events,
  Options,
  ApplicationCommandType,
  MessageFlags,
  PermissionFlagsBits,
  DiscordAPIError,
  type ChatInputCommandInteraction,
  type Guild,
  type Interaction,
} from 'discord.js';
import { supportRow } from './utils/supportButton.js';
import { goodbyeButton } from './services/system/feedbackService.js';
import { logger } from './utils/logger.js';
import { installErrorCapture, drainErrors, requeueErrors } from './utils/errorCapture.js';
import { announceRegressions } from './services/system/errorResolutionService.js';
import { explainLoginError } from './utils/discordLoginError.js';
import { ensureDashboardSchemaPatches } from './utils/schemaPatches.js';
import { parseInstanceIdFromArgs, setCurrentInstance, getCurrentInstance, isWhiteLabelInstance } from './utils/instanceContext.js';
import { loadAllInstances, getInstanceById, getDefaultInstance } from './utils/instanceResolver.js';
import { customBotOnlyGuild, refreshGuildOwnership, servesGuild, startGuildOwnershipSync } from './utils/guildOwnership.js';
import { adoptOrphanedCustomBotGuild, adoptOrphanedCustomBotGuilds } from './services/system/customBotInstance.js';
import { refreshCustomDomains } from './services/system/customDomain.js';
import { startGlobalFlagsSync } from './utils/globalFlags.js';
import { startBotPresence } from './services/system/botPresenceService.js';
import { startDiscordPlaceSync } from './services/integrations/botListStatsService.js';
import { startSupportServerSync } from './services/system/supportServerService.js';
import { queueAuditLog } from './utils/auditLogger.js';
import { notifyInteractionFailure, replyOrFollowUp } from './utils/interactionResponses.js';
import { interactionFailureMessage } from './utils/failureKind.js';
import { registerCrons } from './events/crons.js';
import {
  handleButton,
  handleSelectMenu,
  handleModalSubmit,
} from './handlers/interactionHandler.js';
import prisma from './utils/db.js';
import { consumeGuildAttribution, trackAcquisitionStep } from './services/analytics/acquisitionService.js';
import { successEmbed } from './utils/embeds.js';
import { loadApplicationEmojis } from './utils/emojis.js';
import { getCachedDashboardSettings, cache } from './utils/cache.js';
import {
  evaluateCommandRestriction,
  isPrivilegedCommandExecutor,
  normalizeCommandRestrictions,
} from './utils/commandAccess.js';
import { registerAdvancedLogsListener } from './events/advancedLogs.js';
import { registerCloseSourceWarningListener } from './events/closeSourceWarning.js';
import { registerNicknameModerationListener } from './events/nicknameModeration.js';
import { registerTagAutomodListener } from './events/tagAutomod.js';
import { registerTempVoiceListener } from './events/tempVoice.js';
import { registerThreadPanelListener } from './events/threadPanel.js';
import { bypassesMaintenance } from './utils/maintenance.js';
import { registerHoneypotListener } from './events/honeypot.js';
import { registerMessageLoggingListener } from './events/messageLogging.js';
import { registerMessageSnipeListener } from './events/messageSnipe.js';
import { registerAuditEventsListener } from './events/auditEvents.js';
import { registerAnalyticsTrackers } from './events/analyticsTrackers.js';
import { registerStatsChannelListener } from './events/stats.js';
import { registerActivityRoleScheduler } from './services/progression/activityRoleService.js';
import { registerFunEventsListener } from './events/funEvents.js';
import { registerGiveawayEventsListener } from './events/giveawayEvents.js';
import { registerMeetingEvents } from './events/meetingEvents.js';
import { checkTranslationProviderHealth } from './services/integrations/translationService.js';
import {
  cleanupExpiredExternalGuilds,
  handleUserTagUpdate,
  recordBotGuildSnapshot,
  warmGuildNameCache,
} from './services/core/serverTagService.js';
import { startDashboardApi } from './api/dashboardApi.js';
import { broadcastDashboardEventAcrossShards } from './api/shared/sharding.js';
import { initBotSentry, captureException } from './observability/sentry.js';
import { startEventLoopLagMonitor } from './observability/eventLoopLag.js';
import { initRedis, assertRedisConnection } from './infra/redis.js';
import { claimTick } from './infra/singleRun.js';
import { startBackgroundQueueWorker } from './infra/queues/backgroundQueue.js';
import botPackageJson from '../package.json';
import { registerLevelingListener } from './events/levelingEvents.js';
import { syncGuildChannels } from './services/analytics/channelRegistryService.js';
import { startVoiceCoPresenceSampling } from './services/analytics/voiceCoPresenceService.js';
import { registerSecurityVerificationListener } from './events/securityVerificationEvents.js';
import { registerAutoResponseListener } from './events/autoResponseEvents.js';
import { registerBumpReminderListener } from './events/bumpReminderEvents.js';
import { registerRichLinkListener } from './events/richLinkEvents.js';
import { registerSiteListeners } from './events/siteEvents.js';
import { registerChannelLinkListener } from './events/channelLinkEvents.js';
import { registerStarboardListener } from './events/starboardEvents.js';
import { registerReputationListener } from './events/reputationEvents.js';
import { registerReactionRoleListener } from './events/reactionRoleEvents.js';
import { registerSettingReferenceAlerts } from './services/core/settingReferenceAlerts.js';
import { registerConvocationListener } from './events/convocationEvents.js';
import { registerStaffServerListener } from './events/staffServerEvents.js';
import { registerAbsenceMentionListener } from './events/absenceMentionEvents.js';
import { registerRaidProtectionListener } from './events/raidProtection.js';
import { registerServerTagRoleListener } from './events/serverTagRole.js';
import { registerBoostTracker } from './events/boostTracker.js';
import { registerClanListener } from './events/clanEvents.js';
import { registerEventBusBridge } from './events/eventBusBridge.js';
import { registerAnalyticsBusSubscribers } from './modules/analytics.module.js';
import { registerWorkflowBusSubscribers } from './modules/workflow.module.js';
import { registerOutgoingWebhookSubscribers } from './services/integrations/outgoingWebhookService.js';
import { registerLevelingBusSubscribers } from './modules/leveling.module.js';
import { registerQuestsBusSubscribers } from './modules/quests.module.js';
import { registerRankedBusSubscribers } from './modules/ranked.module.js';
import { registerAutoModBusSubscribers } from './modules/autoMod.module.js';
import { registerAegisModule } from './modules/aegis.module.js';
import { registerAdminLockModule } from './modules/adminLock.module.js';
import { registerAutoThreadBusSubscribers } from './modules/autoThread.module.js';
import { registerStickyMessageBusSubscribers } from './modules/stickyMessage.module.js';
import { registerWelcomeGoodbyeBusSubscribers } from './modules/welcomeGoodbye.module.js';
import { registerBirthdayBusSubscribers } from './modules/birthdays.module.js';
import { registerDashboardAccessBusSubscribers } from './modules/dashboardAccess.module.js';
import { registerModerationBusSubscribers } from './modules/moderation.module.js';
import { registerLinkedAccountsBusSubscribers } from './modules/linkedAccounts.module.js';
import { registerModTransparencySubscribers } from './services/moderation/modTransparencyService.js';
import { registerWellbeingRoleWatch } from './events/wellbeingRoleWatch.js';
import { registerWellbeingWatch } from './events/wellbeingWatch.js';
import { registerTicketsBusSubscribers } from './modules/tickets.module.js';
import { ensureGuildRows, registerGuildArrival } from './utils/activation.js';
import { resolveEventGuildId } from './utils/eventGuild.js';
import { errorContext, resolveEventUserId } from './utils/errorContext.js';
import { initializeAutoBackupForAllGuilds, initializeAutoBackup, stopAutoBackup } from './services/system/autoBackupService.js';
import {
  commands as slashCommandDefinitions,
  contextCommands as contextCommandDefinitions,
  getCommandModuleKey,
  type SlashCommandDefinition,
  type UserContextCommandDefinition,
  type MessageContextCommandDefinition,
} from './commands.js';
import { getModuleDefinition, getModuleForCustomId } from '@kotbo/contracts';
import { isModuleEnabled } from './services/core/moduleGate.js';
import { isProgressionBlocked, PROGRESSION_MODULES } from './services/progression/progressionBlacklist.js';
import { scopeClientToModule } from './services/core/moduleScope.js';
import { reconcileGuildCommands } from './services/core/commandDeployment.js';

installErrorCapture();
initBotSentry();
startEventLoopLagMonitor();

// Resolve white-label instance from launcher args
const instanceId = parseInstanceIdFromArgs();
let resolvedInstance;

if (instanceId === '__default__') {
  resolvedInstance = getDefaultInstance();
  // Load white-label instances in the background to populate CORS origins and config cache
  loadAllInstances().catch((err) => {
    logger.warn('WhiteLabel', 'Failed to load white-label instances in background:', err);
  });
} else {
  await loadAllInstances();
  resolvedInstance = getInstanceById(instanceId);
}

if (!resolvedInstance) {
  logger.error('Bot', `Instance white-label introuvable: ${instanceId}`);
  process.exit(1);
}
setCurrentInstance(resolvedInstance);
if (!resolvedInstance.isDefault) {
  logger.info('WhiteLabel', `Worker démarré pour l'instance "${resolvedInstance.name}" (${resolvedInstance.slug})`);
}

import { setClient } from './utils/client.js';

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildMessageTyping,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages,
    GatewayIntentBits.GuildInvites,
    // Tient à jour les emojis et stickers du serveur : sans lui, un ajout récent passe pour externe.
    GatewayIntentBits.GuildExpressions,
    // Exécutions des règles AutoMod natives, pour republier les messages censurés.
    GatewayIntentBits.AutoModerationExecution,
  ],
  partials: [Partials.Message, Partials.Reaction],
  // Par defaut discord.js garde 200 messages par salon, sans jamais les purger :
  // c'est le premier poste de RAM d'un bot present sur beaucoup de serveurs.
  // Les messages sont relus a la demande (fetch) quand ils manquent du cache ;
  // les membres et leurs presences restent en cache, des fonctions en dependent.
  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 40,
    // Jamais lus depuis le cache (bans et stages : aucun `.cache` ; réactions : starboard refetch).
    GuildBanManager: 0,
    StageInstanceManager: 0,
    ReactionUserManager: 0,
  }),
  sweepers: {
    ...Options.DefaultSweeperSettings,
    // Toutes les 5 min, on retire les messages en cache depuis plus de 30 min.
    messages: { interval: 300, lifetime: 1800 },
    // Les fils archives n'ont plus besoin d'etre en memoire apres 1 h.
    threads: { interval: 3600, lifetime: 3600 },
    // Les autres bots ne servent a rien en cache (le notre est conserve).
    users: { interval: 3600, filter: () => (user) => user.bot && user.id !== user.client.user?.id },
  },
});

setClient(client);

// ==========================================================
// Intercepteur central des événements
// ==========================================================
const PASSTHROUGH_EVENTS = new Set<string | symbol>([
  Events.ClientReady,
  Events.ShardReady,
  Events.GuildCreate,
  Events.GuildDelete,
  // discord.js consomme lui-même cet événement pour résoudre
  // `guild.members.fetch()` : le filtrer ferait expirer les récupérations de
  // membres au lieu de bloquer un traitement métier.
  Events.GuildMembersChunk,
]);
// Avant la connexion : aucun événement ne doit passer avant de savoir qui sert quoi.
await startGuildOwnershipSync();

const originalEmit = client.emit;
client.emit = function (eventName: string | symbol, ...args: unknown[]) {
  if (PASSTHROUGH_EVENTS.has(eventName)) {
    return originalEmit.call(client, eventName, ...args);
  }

  // Instance bloquée : plus aucune fonction automatique (automod, logs,
  // accueil...). Les interactions passent pour recevoir le message de blocage.
  if (!shouldDeliverEvent(eventName, isInstanceBlocked())) return false;

  const arg = args[0];
  if (!arg || typeof arg !== 'object') {
    return originalEmit.call(client, eventName, ...args);
  }

  // Un serveur rattaché à une autre instance (bot perso, marque blanche) est servi par elle seule.
  const guildId = resolveEventGuildId(args);
  if (guildId && !servesGuild(guildId, getCurrentInstance())) return false;

  // Les erreurs levées pendant le traitement portent ce serveur et cette personne.
  return errorContext.run(
    { guildId, userId: resolveEventUserId(args) },
    () => originalEmit.call(client, eventName, ...args),
  );
};

if (!client.shard || client.shard.ids.includes(0)) {
  await startDashboardApi(client);
}

const slashCommands = new Collection<string, SlashCommandDefinition>();
slashCommandDefinitions.forEach((cmd) => {
  slashCommands.set(cmd.data.name, cmd);
});

// Discord autorise un menu User et un menu Message à porter le même nom : les
// deux types doivent donc être indexés séparément, sinon l'un écrase l'autre.
const userContextCommands = new Collection<string, UserContextCommandDefinition>();
const messageContextCommands = new Collection<string, MessageContextCommandDefinition>();
contextCommandDefinitions.forEach((cmd) => {
  const { type } = cmd.data.toJSON() as { type?: number };
  if (type === ApplicationCommandType.Message) messageContextCommands.set(cmd.data.name, cmd as MessageContextCommandDefinition);
  else userContextCommands.set(cmd.data.name, cmd as UserContextCommandDefinition);
});

async function enforceCommandAccess(interaction: ChatInputCommandInteraction): Promise<boolean> {
  if (!interaction.guildId) return true;

  const settings = await getCachedDashboardSettings(interaction.guildId);

  const commandRestrictions = normalizeCommandRestrictions(settings?.commandRestrictions);
  if (commandRestrictions.length === 0) return true;

  const isPrivileged = isPrivilegedCommandExecutor(interaction);
  let roleIds: string[] = [];
  if (!isPrivileged) {
    if (interaction.member) {
      if (Array.isArray(interaction.member.roles)) {
        roleIds = interaction.member.roles;
      } else if (interaction.member.roles && 'cache' in interaction.member.roles) {
        roleIds = interaction.member.roles.cache.map((role) => role.id);
      }
    }
    if (roleIds.length === 0) {
      roleIds = (await interaction.guild?.members.fetch(interaction.user.id).catch(() => null))?.roles.cache.map((role) => role.id) ?? [];
    }
  }

  const decision = evaluateCommandRestriction(
    commandRestrictions,
    interaction.commandName,
    interaction.channelId,
    roleIds,
    interaction.user.id,
    isPrivileged,
    interaction.channel?.isThread() ? interaction.channel.parentId : null,
  );

  if (decision.allowed) return true;

  await interaction.reply({
    content: `❌ ${decision.reason ?? m.y3_index_command_blocked({}, { locale: await getEffectiveLocale(interaction) })}`,
    flags: [MessageFlags.Ephemeral],
  });

  return false;
}

/**
 * Refuse les interactions qui appartiennent à un module éteint.
 *
 * Un point de passage unique plutôt qu'une garde par commande : c'est le seul
 * moyen d'être certain qu'aucun bouton ni modal ne franchisse la barrière parce
 * qu'on aurait oublié de l'y soumettre. Le module est déduit du nom de la
 * commande pour les commandes, du préfixe de `customId` pour les composants.
 *
 * Répond en éphémère plutôt que de rester muet : un membre qui tape une
 * commande attend un retour, et un silence se lit comme une panne du bot.
 */
function interactionModuleKey(interaction: Interaction): string | undefined {
  if (interaction.isChatInputCommand() || interaction.isContextMenuCommand() || interaction.isAutocomplete()) {
    return getCommandModuleKey(interaction.commandName);
  }
  if ('customId' in interaction && typeof interaction.customId === 'string') {
    return getModuleForCustomId(interaction.customId);
  }
  return undefined;
}

/**
 * Suivi d'usage et de performance par module (onglet Modules de
 * l'administration). Une commande sans module du registre compte sous `core` ;
 * un composant sans module, l'autocomplétion et les MP ne comptent pas.
 */
function startModuleTracking(interaction: Interaction): { moduleKey: string; actionType: 'command' | 'event'; startedAt: number } | null {
  if (!interaction.guildId || interaction.isAutocomplete()) return null;
  const isCommand = interaction.isChatInputCommand() || interaction.isContextMenuCommand();
  const moduleKey = interactionModuleKey(interaction) ?? (isCommand ? 'core' : undefined);
  if (!moduleKey) return null;
  return { moduleKey, actionType: isCommand ? 'command' : 'event', startedAt: Date.now() };
}

async function enforceModuleGate(interaction: Interaction): Promise<boolean> {
  if (!interaction.guildId) return true;

  const moduleKey = interactionModuleKey(interaction);
  if (!moduleKey) return true;
  if (await isModuleEnabled(interaction.guildId, moduleKey)) return true;

  // L'autocomplétion n'accepte pas de message : on renvoie une liste vide, ce
  // que Discord affiche comme « aucune option ».
  if (interaction.isAutocomplete()) {
    await interaction.respond([]).catch(() => null);
    return false;
  }

  const moduleName = getModuleDefinition(moduleKey)?.name ?? moduleKey;
  if (interaction.isRepliable()) {
    await replyOrFollowUp(interaction, {
      content: m.y3_index_module_disabled({ module: moduleName }, { locale: await getEffectiveLocale(interaction) }),
      flags: [MessageFlags.Ephemeral],
    }).catch(() => null);
  }

  return false;
}

/**
 * Blacklist de progression : un membre, un rôle ou un salon listé n'a plus
 * accès aux commandes et boutons des niveaux, du RPG, de l'économie... Les
 * administrateurs passent outre, pour pouvoir corriger un solde depuis
 * n'importe quel salon.
 */
async function enforceProgressionBlacklist(interaction: Interaction): Promise<boolean> {
  if (!interaction.guildId || !interaction.member) return true;
  const moduleKey = interactionModuleKey(interaction);
  if (!moduleKey || !PROGRESSION_MODULES.has(moduleKey)) return true;
  if (interaction.memberPermissions?.any([PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild])) return true;

  const roles = interaction.member.roles;
  const blocked = await isProgressionBlocked(interaction.guildId, {
    userId: interaction.user.id,
    roleIds: Array.isArray(roles) ? roles : roles.cache.keys(),
    channelIds: [interaction.channelId, interaction.channel && 'parentId' in interaction.channel ? interaction.channel.parentId : null, interaction.channel?.isThread() ? interaction.channel.parent?.parentId : null],
  });
  if (!blocked) return true;

  if (interaction.isAutocomplete()) {
    await interaction.respond([]).catch(() => null);
  } else if (interaction.isRepliable()) {
    await replyOrFollowUp(interaction, {
      content: m.y3_index_progression_blocked({}, { locale: await getEffectiveLocale(interaction) }),
      flags: [MessageFlags.Ephemeral],
    }).catch(() => null);
  }
  return false;
}


client.once(Events.ClientReady, async (c) => {
  logger.success('Bot', `Connecté en tant que ${c.user.tag}`);
  const currentInstance = getCurrentInstance();
  if (currentInstance.isDefault && (!client.shard || client.shard.ids.includes(0))) {
    void adoptOrphanedCustomBotGuilds(currentInstance.discordToken)
      .then((ids) => Promise.all(ids.map(onGuildHandedToCustomBot)))
      .catch((err) => logger.warn('CustomBot', 'Rattrapage des serveurs sans bot impossible :', err));
  }
  // Un bot perso ne reste que sur son serveur : il quitte tout autre où on l'aurait ajouté.
  const onlyGuild = customBotOnlyGuild(currentInstance);
  if (onlyGuild) {
    for (const foreign of c.guilds.cache.filter((g) => g.id !== onlyGuild).values()) {
      logger.warn('CustomBot', `Serveur étranger quitté au démarrage : ${foreign.name} (${foreign.id})`);
      await foreign.leave().catch((err) => logger.warn('CustomBot', `Départ de ${foreign.id} impossible :`, err));
    }
  }
  startBotPresence(c, {
    isDefault: !isWhiteLabelInstance(),
    slug: currentInstance.slug,
    brandName: currentInstance.brandName,
    version: botPackageJson.version,
  });
  if (!isWhiteLabelInstance()) startSupportServerSync(client);
  void startDiscordPlaceSync(c, botPackageJson.version)
    .catch((err) => logger.warn('BotLists', 'Démarrage du SDK discordplace impossible :', err));

  // S'assure que les colonnes/tables ajoutees recemment existent en base
  await ensureDashboardSchemaPatches();

  // Load application emojis before anything else
  await loadApplicationEmojis(client);

  // Serveurs rejoints pendant que le bot était arrêté.
  await ensureGuildRows(c.guilds.cache.map((guild) => guild.id)).catch((error) =>
    logger.error('System', 'Enregistrement des serveurs présents impossible :', error),
  );

  await initRedis();
  await assertRedisConnection().catch((err) => {
    logger.warn('Redis', String(err));
  });

  // Enable distributed Event Bus if configured (Phase 2: multi-process split)
  if (process.env.EVENTBUS_DISTRIBUTED === 'true') {
    try {
      const { createRedisForWorker } = await import('./infra/redis.js');
      const { kotboEventBus } = await import('@kotbo/core');
      const pub = createRedisForWorker();
      const sub = createRedisForWorker();
      if (pub && sub) {
        await pub.connect();
        await sub.connect();
        kotboEventBus.enableDistributed(pub, sub);
        logger.success('EventBus', 'Mode distribué (Redis Pub/Sub) activé.');
      }
    } catch (err) {
      logger.warn('EventBus', 'Impossible d\'activer le mode distribué:', err);
    }
  }

  // Non attendu : jusqu'à 5 s par URL candidate quand LibreTranslate est
  // absent, pendant lesquelles maintenance et blacklist ci-dessous n'étaient
  // pas encore chargées alors que les commandes étaient déjà acceptées.
  void checkTranslationProviderHealth();

  // Load global config & blacklist into memory
  await startGlobalFlagsSync();

  // Refreshed by chaque reponse de ping (voir statsService.ts) : null tant
  // que le premier ping de demarrage n'a pas repondu.
  global.KOTBO_INSTANCE_BANNED = null;

  // ── Event Bus Bridge (Phase 1: in-process) ──────────────────
  // The bridge captures raw Discord events and publishes normalized
  // payloads on the Kotbo Event Bus. Modules can subscribe to bus
  // events instead of client.on() directly, enabling future split
  // into independent processes (Phase 2).
  registerEventBusBridge(client);

  // Persiste les fiches des serveurs connus et ecoute les changements de tag
  // Un par un : lancés ensemble, ces upserts occupaient tout le pool Postgres au démarrage.
  void (async () => {
    for (const g of c.guilds.cache.values()) {
      await recordBotGuildSnapshot(g, true).catch((err) => logger.warn('ServerTag', `Fiche du serveur ${g.id} non enregistrée`, err));
    }
  })();
  void warmGuildNameCache();
  setInterval(() => {
    void claimTick('externalGuilds.cleanup', 23 * 60 * 60 * 1000).then((ok) => { if (ok) void cleanupExpiredExternalGuilds(); });
  }, 24 * 60 * 60 * 1000).unref();

  client.on(Events.GuildUpdate, (_oldGuild, newGuild) => {
    void recordBotGuildSnapshot(newGuild, true);
  });

  client.on(Events.UserUpdate, (oldUser, newUser) => {
    void handleUserTagUpdate(client, oldUser, newUser);
  });

  // ── Bus-based modules (decoupled, error-isolated) ─────────
  // Les abonnés au bus filtrent eux-mêmes via `subscribeForModule`. Ceux qui
  // sont restés sur `client.on()` reçoivent la vue filtrée du client.
  registerAnalyticsBusSubscribers();
  registerWorkflowBusSubscribers(client);
  registerOutgoingWebhookSubscribers();
  registerLevelingBusSubscribers(client);
  registerQuestsBusSubscribers(client);
  registerRankedBusSubscribers(client);
  registerAutoModBusSubscribers(scopeClientToModule(client, 'automod'));
  registerAdminLockModule(scopeClientToModule(client, 'automod'));
  // Kotbo × AegisAI : sous-module d'AutoMod, allumé par sa propre config.
  void registerAegisModule(client, scopeClientToModule(client, 'automod'))
    .catch((error) => logger.error('Modules', 'Module AegisAI non démarré :', error));
  registerAutoThreadBusSubscribers(client);
  registerStickyMessageBusSubscribers(client);
  registerWelcomeGoodbyeBusSubscribers(client);
  registerBirthdayBusSubscribers();
  registerDashboardAccessBusSubscribers();
  registerModerationBusSubscribers(scopeClientToModule(client, 'sanctions'));
  // Comptes liés : sécurité, jamais coupée par un module ni par l'offre.
  registerLinkedAccountsBusSubscribers(client);
  // Modlog public et fermeture des incidents de signalement : hors module, la modération n'est jamais coupée.
  registerModTransparencySubscribers(client);
  // Cellule de suivi : seul le propriétaire donne ses rôles, chaque changement est signalé.
  registerWellbeingRoleWatch(scopeClientToModule(client, 'wellbeing'));
  // Signal aux modérateurs et repérage des mots de détresse, si la cellule les active.
  registerWellbeingWatch(scopeClientToModule(client, 'wellbeing'));
  // Vue filtrée : le module garde quelques `client.on()` (fils supprimés ou
  // archivés, messages des fils) qui ne passent pas par le bus.
  registerTicketsBusSubscribers(scopeClientToModule(client, 'tickets'));

  // ── Direct listeners (not yet migrated to the bus) ────────
  //
  // Chaque écouteur rattaché à un module reçoit une vue du client filtrée par
  // `scopeClientToModule` : ses abonnements ne se déclenchent que sur les
  // serveurs où le module est allumé. Les écouteurs sans module (avertissement
  // code source, rôle de tag serveur) gardent le client brut.
  client.setMaxListeners(30);
  registerAdvancedLogsListener(scopeClientToModule(client, 'logs'));
  registerCloseSourceWarningListener(client);
  registerNicknameModerationListener(scopeClientToModule(client, 'nickname_moderation'));
  // Pas de module : l'automod des tags a son propre interrupteur.
  registerTagAutomodListener(client);
  registerTempVoiceListener(scopeClientToModule(client, 'auto_thread'));
  registerThreadPanelListener(scopeClientToModule(client, 'auto_thread'));
  registerStarboardListener(scopeClientToModule(client, 'starboard'));
  registerReputationListener(scopeClientToModule(client, 'reputation'));
  registerReactionRoleListener(scopeClientToModule(client, 'reaction_roles'));
  registerActivityRoleScheduler(client);
  // Pas de module : chaque réglage cassé suit déjà l'état du sien.
  registerSettingReferenceAlerts(client);
  registerConvocationListener(scopeClientToModule(client, 'sanctions'));
  registerHoneypotListener(scopeClientToModule(client, 'automod'));
  registerMessageLoggingListener(scopeClientToModule(client, 'logs'));
  registerMessageSnipeListener(scopeClientToModule(client, 'sanctions'));
  registerAuditEventsListener(scopeClientToModule(client, 'logs'));
  registerAnalyticsTrackers(scopeClientToModule(client, 'analytics'));
  registerStatsChannelListener(scopeClientToModule(client, 'analytics'));
  // Pas de scopeClientToModule : sa vérification asynchrone passe avant la file
  // par salon et peut inverser deux messages. Le module est testé dans la file.
  registerFunEventsListener(client);
  registerGiveawayEventsListener(scopeClientToModule(client, 'giveaways'));
  registerMeetingEvents(scopeClientToModule(client, 'meetings'));
  registerLevelingListener(scopeClientToModule(client, 'leveling')); // XP vocale uniquement (boucle de polling)
  startVoiceCoPresenceSampling(client);
  registerSecurityVerificationListener(scopeClientToModule(client, 'security_verification'));
  registerAutoResponseListener(scopeClientToModule(client, 'auto_responses'));
  registerBumpReminderListener(scopeClientToModule(client, 'bump_reminder'));
  registerRichLinkListener(scopeClientToModule(client, 'rich_links'));
  registerSiteListeners(scopeClientToModule(client, 'site'));
  registerChannelLinkListener(scopeClientToModule(client, 'channel_links'));
  registerStaffServerListener(scopeClientToModule(client, 'staff_server'));
  registerAbsenceMentionListener(scopeClientToModule(client, 'absences'));
  registerRaidProtectionListener(scopeClientToModule(client, 'raid_protection'));
  registerServerTagRoleListener(client);
  registerBoostTracker(client);
  registerClanListener(scopeClientToModule(client, 'clans'));

  // Un arrêt en plein tour de captcha vocal laisse des autorisations
  // individuelles sur le salon, qui l'ouvriraient pendant le tour d'un autre.
  void import('./services/moderation/voiceCaptchaService.js')
    .then(({ sweepStaleOverwrites }) => sweepStaleOverwrites(client))
    .catch((error) => logger.error('System', 'Nettoyage du captcha vocal impossible', error));

  // Les commandes sont publiées par serveur, en fonction des modules allumés.
  // Cette réconciliation rattrape ce qui a changé pendant que le bot était
  // arrêté : un module basculé depuis un autre shard ou une
  // republication tombée en échec. Chaque shard ne voit que ses propres
  // serveurs, le travail se répartit donc tout seul ; une empreinte évite de
  // republier les serveurs inchangés.
  void reconcileGuildCommands(client, c.guilds.cache.map((guild) => guild.id))
    .catch((error) => logger.error('Commandes', 'Réconciliation impossible :', error));

  // Enregistrer les cron jobs AVANT les opérations potentiellement bloquantes
  logger.info('System', 'Enregistrement des cron jobs...');
  await registerCrons(client);
  logger.info('System', 'Cron jobs enregistrés');

  // Les jobs conservés dans Redis peuvent être repris dès la création du
  // worker. Tous leurs handlers doivent donc être enregistrés auparavant.
  await startBackgroundQueueWorker();

  logger.info('System', 'Initialisation des backups automatiques...');
  await initializeAutoBackupForAllGuilds(c.guilds.cache.values()).catch((error) =>
    logger.error('AutoBackup', "Impossible d'initialiser les backups automatiques:", error)
  );
  logger.info('System', 'Backups automatiques initialisés');

  // Reprendre les synchronisations d'activation de manière séquentielle. Membres
  // et historique partagent statsConfig et ne doivent donc jamais tourner ensemble.
  try {
    const { scheduleGuildDataSync } = await import('./services/analytics/guildDataSyncService.js');
    const guildsForSync = await prisma.guild.findMany({
      where: { id: { in: c.guilds.cache.map((guild) => guild.id) } },
      select: { id: true, statsConfig: true }
    });

    interface StartupSyncConfig {
      historicalScrapeStatus?: string;
      historicalScrapeError?: string;
      memberScrapeStatus?: string;
      memberScrapeError?: string;
      fullSyncStatus?: string;
      fullSyncError?: string;
    }

    for (const g of guildsForSync) {
      const config = { ...((g.statsConfig as StartupSyncConfig | null) || {}) } as StartupSyncConfig;
      let configChanged = false;

      if (config.historicalScrapeStatus === 'IN_PROGRESS') {
        config.historicalScrapeStatus = 'FAILED';
        config.historicalScrapeError = 'Interrompu par le redémarrage du bot';
        configChanged = true;
      }
      if (config.memberScrapeStatus === 'IN_PROGRESS') {
        config.memberScrapeStatus = 'FAILED';
        config.memberScrapeError = 'Interrompu par le redémarrage du bot';
        configChanged = true;
      }
      if (config.fullSyncStatus === 'IN_PROGRESS') {
        config.fullSyncStatus = 'FAILED';
        config.fullSyncError = 'Interrompu par le redémarrage du bot';
        configChanged = true;
      }
      if (configChanged) {
        await prisma.guild.update({
          where: { id: g.id },
          data: { statsConfig: config as unknown as Prisma.InputJsonValue }
        });
      }

      const membersNeedSync = !config.memberScrapeStatus
        || config.memberScrapeStatus === 'NOT_STARTED'
        || config.memberScrapeStatus === 'FAILED';
      const historyNeedsSync = !config.historicalScrapeStatus
        || config.historicalScrapeStatus === 'NOT_STARTED'
        || config.historicalScrapeStatus === 'FAILED';

      if (membersNeedSync || historyNeedsSync) {
        logger.info('System', `Reprise de la synchronisation d'activation pour la guilde ${g.id}`);
        scheduleGuildDataSync(client, g.id);
      }
    }
  } catch (err) {
    logger.error('System', "Erreur lors de la reprise des synchronisations d'activation:", err);
  }

  logger.success('System', 'Bot opérationnel et synchronisé.');
});

client.on(Events.GuildCreate, async (guild) => {
  // Bot perso ajouté ailleurs que sur son serveur (lien d'invitation public, appli Discord « Public Bot ») : il repart aussitôt, sans rien enregistrer.
  const onlyGuild = customBotOnlyGuild(getCurrentInstance());
  if (onlyGuild && guild.id !== onlyGuild) {
    logger.warn('CustomBot', `Ajout refusé sur ${guild.name} (${guild.id}) : ce bot est réservé au serveur ${onlyGuild}`);
    await guild.leave().catch((err) => logger.warn('CustomBot', `Départ de ${guild.id} impossible :`, err));
    return;
  }
  logger.info('System', `Le bot a rejoint le serveur : ${guild.name} (${guild.id})`);
  void recordBotGuildSnapshot(guild, true);

  // Entree du tunnel cote serveur. `void` volontaire : l'arrivee ne doit pas
  // attendre une ecriture de statistiques, et le service n'echoue jamais.
  void recordBotArrival(guild);

  // « Mes serveurs » attendait cette arrivee en redemandant la liste toutes les
  // trois secondes, pendant deux minutes, apres quoi elle abandonnait : une
  // autorisation un peu lente laissait la personne devant un serveur toujours
  // annonce comme depourvu du bot. L'annoncer coute un message.
  void announceBotGuildChange(guild.id, 'joined');

  await initializeAutoBackup(guild).catch((err) =>
    logger.error('AutoBackup', `Impossible d'initialiser les backups pour le serveur ${guild.name}:`, err)
  );

  const firstArrival = await registerGuildArrival(guild.id).catch((err) => {
    logger.error('System', `Arrivée non enregistrée pour ${guild.id}:`, err);
    return false;
  });
  void syncGuildChannels(guild).catch((err) => logger.warn('ChannelRegistry', `Synchro de ${guild.id} impossible :`, err));

  const { syncGuildCommands } = await import('./services/core/commandDeployment.js');
  void syncGuildCommands(client, guild.id, { force: true }).catch((err) =>
    logger.warn('Commandes', `Commandes non publiées pour ${guild.id}:`, err)
  );
  const { syncLinkedStaffGuilds, syncStaffGuildPlan } = await import('./utils/activation.js');
  void syncStaffGuildPlan(guild.id)
    .then(() => syncLinkedStaffGuilds(guild.id))
    .catch((err) => logger.warn('Access', `Serveurs staff non synchronisés pour ${guild.id}:`, err));

  const { scheduleGuildDataSync } = await import('./services/analytics/guildDataSyncService.js');
  scheduleGuildDataSync(client, guild.id);

  void import('./services/system/broadcastService.js')
    .then(({ subscribeGuildIfBroadcastSourceConfigured }) => subscribeGuildIfBroadcastSourceConfigured(client, guild.id))
    .catch((err) => logger.warn('Broadcast', `Abonnement auto impossible pour ${guild.id}:`, err));

  // Le site communautaire existe des l'arrivee, hors ligne : le proprietaire le
  // decouvre en apercu prive depuis le dashboard et le met en ligne d'un clic.
  if (firstArrival) {
    const { ensureInstantSite } = await import('./services/site/siteInstantService.js');
    void ensureInstantSite(client, guild.id).catch((err) =>
      logger.warn('Site', `Site instantane non cree pour ${guild.id}:`, err)
    );
  }

  // Seulement a la premiere arrivee : un serveur deja connu qui reapparait
  // apres un redemarrage n'a pas a etre accueilli une seconde fois.
  if (firstArrival) {
    const channel = guild.systemChannel || guild.channels.cache.find(
      (c) => c.isTextBased() && c.permissionsFor(guild.members.me!)?.has('SendMessages')
    );

    {
      const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
      const embed = successEmbed(
        m.y3_index_welcome_title({}, { locale }),
        m.y3_index_welcome_desc({ guild: guild.name }, { locale })
      );
      const payload = { embeds: [embed], components: [supportRow(guild.preferredLocale)] };
      if (channel && channel.isTextBased()) await channel.send(payload).catch(() => null);
      // MP au propriétaire : il ne lit pas forcément le salon où Kotbo écrit. Échec silencieux (MP fermés).
      const owner = await guild.fetchOwner().catch(() => null);
      await owner?.send(payload).catch(() => null);
    }
  }
});

client.on(Events.GuildDelete, (guild) => {
  logger.info('System', `Le bot a quitté le serveur : ${guild.name} (${guild.id})`);
  void recordBotGuildSnapshot(guild, false);
  stopAutoBackup(guild.id);
  void announceBotGuildChange(guild.id, 'left');
  if (getCurrentInstance().isDefault) {
    void adoptOrphanedCustomBotGuild(guild.id)
      .catch((err) => {
        logger.warn('CustomBot', `Relais du serveur ${guild.id} impossible :`, err);
        return false;
      })
      .then((adopted) => (adopted ? onGuildHandedToCustomBot(guild.id) : sendGoodbyeDm(guild)));
  }

  // Jusqu'ici, un depart ne laissait que la ligne de journal ci-dessus : aucun
  // churn n'etait mesurable, et la seule question qui compte vraiment - qui
  // part, et quand - n'avait aucune reponse en base.
  trackAcquisitionStep({
    step: 'bot_removed',
    guildId: guild.id,
    metadata: { memberCount: guild.memberCount ?? null, name: guild.name },
  });
});

/**
 * MP au propriétaire après un retrait : pourquoi, et peut-on aider. Discord ne dit pas qui a retiré le bot,
 * et refuse le MP sans serveur en commun : l'envoi est au mieux.
 */
async function sendGoodbyeDm(guild: Guild): Promise<void> {
  // Départ décidé par un admin Kotbo : ne pas demander au propriétaire pourquoi il nous a retirés.
  if ((guild as Guild & { leftByKotbo?: boolean }).leftByKotbo) return;
  try {
    const locale = await resolveGuildLocale(guild.id, guild.preferredLocale);
    await client.users.send(guild.ownerId, {
      embeds: [successEmbed(
        m.y3_index_goodbye_title({}, { locale }),
        m.y3_index_goodbye_desc({ guild: guild.name }, { locale }),
      )],
      components: [supportRow(locale).addComponents(goodbyeButton(guild.id, locale))],
    });
  } catch (err) {
    logger.info('System', `MP de départ non envoyé pour ${guild.id} : ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Enregistre l'arrivee du bot, en distinguant une premiere fois d'un retour.
 *
 * La distinction n'est pas cosmetique : compter une reinstallation comme une
 * acquisition neuve gonflerait le haut du tunnel et ferait changer le serveur
 * de cohorte, ce qui deplacerait les courbes de retention sans que rien ne le
 * signale. `GuildLifecycle` sait deja si le serveur est connu.
 *
 * La provenance est relue depuis le serveur lui-meme quand elle a ete posee au
 * passage par le dashboard ; sinon l'arrivee reste sans provenance plutot que
 * de s'en inventer une.
 */
async function recordBotArrival(guild: Guild): Promise<void> {
  try {
    const known = await prisma.guildLifecycle.findUnique({
      where: { guildId: guild.id },
      select: { invitedAt: true, source: true, content: true, campaign: true },
    });

    const row = await prisma.guild.findUnique({
      where: { id: guild.id },
      select: { instanceId: true, language: true, timezone: true },
    });

    const pending = consumeGuildAttribution(guild.id);

    trackAcquisitionStep({
      step: known?.invitedAt ? 'bot_reinstalled' : 'bot_joined',
      guildId: guild.id,
      source: pending?.source ?? known?.source ?? null,
      content: pending?.content ?? known?.content ?? null,
      campaign: pending?.campaign ?? known?.campaign ?? null,
      metadata: {
        memberCount: guild.memberCount ?? null,
        locale: row?.language ?? guild.preferredLocale ?? null,
        timezone: row?.timezone ?? null,
        instanceId: row?.instanceId ?? null,
      },
    });
  } catch (error) {
    logger.warn('Acquisition', `Arrivee sur ${guild.id} non enregistree: ${String(error)}`);
  }
}

/**
 * Prevenir les dashboards ouverts que la liste des serveurs equipes a change.
 *
 * Le message ne porte que l'identifiant : il part vers tous les onglets
 * connectes, y compris ceux de personnes etrangeres a ce serveur. Ce sont les
 * clients qui redemandent ensuite leur propre liste a l'API, laquelle la
 * restreint a ce qu'ils administrent reellement.
 */
/** Le serveur vient de passer à son bot perso : droits et routage du domaine à relire tout de suite. */
async function onGuildHandedToCustomBot(guildId: string) {
  logger.info('CustomBot', `Serveur ${guildId} confié à son bot perso.`);
  await Promise.all([refreshGuildOwnership(), refreshCustomDomains(), cache.invalidateGuild(guildId)]);
}

async function announceBotGuildChange(guildId: string, change: 'joined' | 'left') {
  try {
    await broadcastDashboardEventAcrossShards(client, {
      type: 'bot_guilds_changed',
      guildId,
      change,
    });
  } catch (error) {
    // Une diffusion ratee ne fait perdre que l'instantaneite : les vues
    // concernees gardent un rafraichissement de secours.
    logger.warn('DashboardWS', `Diffusion de l'arrivee/depart du serveur ${guildId} impossible:`, error);
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  logger.info('Interactions', `Interaction reçue: ${interaction.type} - ${interaction.id}`);
  let moduleTracking: ReturnType<typeof startModuleTracking> = null;
  let interactionFailed = false;
  const interactionStartedAt = Date.now();
  try {
    // 1. Vérification de la blacklist globale
    const blacklist: Set<string> = global.KOTBO_BLACKLIST || new Set();
    if (blacklist.has(interaction.user.id)) {
      if (interaction.isRepliable()) {
        await interaction.reply({
          content: m.y3_index_global_ban({}, { locale: await getEffectiveLocale(interaction) }),
          flags: [MessageFlags.Ephemeral]
        });
      }
      return;
    }

    // 2. Vérification du mode maintenance (sauf pour créateur et admins globaux)
    if (global.KOTBO_MAINTENANCE_MODE && !(await bypassesMaintenance(interaction.user.id))) {
      if (interaction.isRepliable()) {
        await interaction.reply({
          content: m.y3_index_maintenance({}, { locale: await getEffectiveLocale(interaction) }),
          flags: [MessageFlags.Ephemeral]
        });
      }
      return;
    }

    // 2bis. Instance self-host desactivee a distance (voir statsService.ts /
    // applyBanDirective) : contrairement au mode maintenance, aucun bypass
    // proprietaire/admin ici - le but est de desactiver precisement cette
    // instance, quel que soit l'appelant.
    if (global.KOTBO_INSTANCE_BANNED) {
      if (interaction.isRepliable()) {
        await interaction.reply({
          content: `❌ ${INSTANCE_BLOCKED_MESSAGE}`,
          flags: [MessageFlags.Ephemeral]
        });
      }
      return;
    }

    // 3. Ghost Analyzer : toute interaction prouve qu'un compte est habité,
    //    même si son porteur n'écrit jamais dans les salons.
    if (interaction.guildId && !interaction.user.bot) {
      trackGhostSignal(interaction.guildId, interaction.user.id, 'interaction');
    }

    // 4. Garde des modules : une fonctionnalité éteinte ne doit répondre à
    //    aucune de ses entrées, commande comme bouton.
    if (!(await enforceModuleGate(interaction))) {
      return;
    }
    if (!(await enforceProgressionBlacklist(interaction))) {
      return;
    }
    moduleTracking = startModuleTracking(interaction);

    if (interaction.isChatInputCommand()) {
      if (!(await enforceCommandAccess(interaction))) {
        return;
      }

      const cmd = slashCommands.get(interaction.commandName);
      if (!cmd) {
        await interaction.reply({
          content: m.y3_index_command_unavailable({}, { locale: await getEffectiveLocale(interaction) }),
          flags: [MessageFlags.Ephemeral],
        });
        return;
      }

      // La cellule de suivi n'entre pas au journal : ses arguments (code de
      // suivi, message au signaleur) relieraient un signalement anonyme à son auteur.
      if (interaction.guildId && interaction.commandName !== WELLBEING_COMMAND) {
        const optionsString = interaction.options.data.map(opt => {
          if (opt.value !== undefined) {
            return `${opt.name}: ${opt.value}`;
          }
          if (opt.options) {
            return `${opt.name} (${opt.options.map(subOpt => `${subOpt.name}: ${subOpt.value}`).join(', ')})`;
          }
          return opt.name;
        }).join(' | ');

        queueAuditLog({
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          user: `${interaction.user.tag} (<@${interaction.user.id}>)`,
          action: `Commande /${interaction.commandName}`,
          context: interaction.guild?.name || 'Discord',
          module: 'Commandes',
          eventType: 'Discord',
          details: `Commande slash /${interaction.commandName} exécutée.${optionsString ? ` Arguments: ${optionsString}` : ''}`,
        });
      }

      await cmd.execute(interaction);
      if (interaction.guildId && (interaction.commandName === 'admin' || interaction.commandName === 'config' || interaction.commandName === 'setup')) {
        await cache.invalidateGuild(interaction.guildId);
      }

      // Track command usage for analytics (buffered), sauf la cellule de suivi (anonymat).
      if (interaction.commandName !== WELLBEING_COMMAND) {
        try {
          const usageKey = `${interaction.guildId || 'DM'}:${interaction.commandName}:${interaction.user.id}`;
          commandUsageBuffer.set(usageKey, (commandUsageBuffer.get(usageKey) || 0) + 1);
        } catch (e) {
          logger.error('Analytics', 'Erreur lors de la mise en buffer de commande', e);
        }
      }
    }

    else if (interaction.isAutocomplete()) {
      const cmd = slashCommands.get(interaction.commandName);
      if (cmd?.autocomplete) await cmd.autocomplete(interaction);
    }

    else if (interaction.isUserContextMenuCommand()) {
      const cmd = userContextCommands.get(interaction.commandName);
      if (cmd) {
        if (interaction.guildId) {
          queueAuditLog({
            guildId: interaction.guildId,
            channelId: interaction.channelId,
            user: `${interaction.user.tag} (<@${interaction.user.id}>)`,
            action: `Menu contextuel: ${interaction.commandName}`,
            context: interaction.guild?.name || 'Discord',
            module: 'Commandes',
            eventType: 'Discord',
            details: `Commande de menu contextuel "${interaction.commandName}" exécutée sur l'utilisateur <@${interaction.targetId}> (${interaction.targetId}).`,
          });
        }
        await cmd.execute(interaction);
      }
    }

    else if (interaction.isMessageContextMenuCommand()) {
      const cmd = messageContextCommands.get(interaction.commandName);
      if (cmd) {
        if (interaction.guildId) {
          queueAuditLog({
            guildId: interaction.guildId,
            channelId: interaction.channelId,
            user: `${interaction.user.tag} (<@${interaction.user.id}>)`,
            action: `Menu contextuel: ${interaction.commandName}`,
            context: interaction.guild?.name || 'Discord',
            module: 'Commandes',
            eventType: 'Discord',
            details: `Commande de menu contextuel de message "${interaction.commandName}" exécutée sur le message ${interaction.targetId}.`,
          });
        }
        await cmd.execute(interaction);
      }
    }

    else if (interaction.isButton() || interaction.isMenuActionItem()) {
      await handleButton(interaction, client);
      if (interaction.guildId) await cache.invalidateGuild(interaction.guildId);
    }

    else if (interaction.isAnySelectMenu()) {
      await handleSelectMenu(interaction, client);
      if (interaction.guildId) await cache.invalidateGuild(interaction.guildId);
    }

    else if (interaction.isModalSubmit()) {
      await handleModalSubmit(interaction, client);
      if (interaction.guildId) await cache.invalidateGuild(interaction.guildId);
    }
  } catch (err) {
    // Une interaction expiree n'est pas un incident : l'utilisateur a ferme la
    // fenetre, ou Discord a depasse ses trois secondes. La remontee Sentry
    // partait avant ce test, si bien que ces abandons ordinaires noyaient les
    // vraies pannes dans les alertes.
    if (err instanceof DiscordAPIError && err.code === 10062) {
      logger.warn('Event', 'InteractionCreate: DiscordAPIError 10062 (Unknown interaction) ignored.');
      return;
    }

    interactionFailed = true;
    captureException(err, 'interaction-create');
    // Sans l'origine, une erreur Discord ne dit pas quel écran a échoué. La cellule de
    // suivi reste anonyme : son nom accolé à l'utilisateur désignerait un signalement.
    const origin = 'commandName' in interaction ? `/${interaction.commandName}`
      : 'customId' in interaction ? interaction.customId.split(':').slice(0, 2).join(':')
      : 'inconnue';
    logger.error('Event', `InteractionCreate error (${/confidential|wellbeing/.test(origin) ? 'privé' : origin}):`, err);
    try {
      // « Une erreur est survenue » ne disait ni quoi faire, ni si cela
      // valait la peine de reessayer. Une base injoignable, une permission
      // Discord manquante et un bug de commande appellent trois reactions
      // differentes : on nomme la panne quand on sait la reconnaitre.
      if (!(await notifyInteractionFailure(interaction, `❌ ${interactionFailureMessage(err)}`))) {
        logger.warn('Event', "Interaction déjà acquittée au moment de la gestion d'erreur; aucun message supplémentaire envoyé.");
      }
    } catch (e) {
      captureException(e, 'interaction-create-error-handler');

      if (e instanceof DiscordAPIError && e.code === 40060) {
        logger.warn('Event', 'InteractionCreate follow-up: DiscordAPIError 40060 (already acknowledged) ignored.');
        return;
      }
      if (e instanceof DiscordAPIError && e.code === 10062) {
        logger.warn('Event', 'InteractionCreate follow-up: DiscordAPIError 10062 ignored.');
        return;
      }
      logger.error('Event', 'InteractionCreate error:', e);
    }
  } finally {
    // Analytics des commandes : une ligne par jour, commande et membre. La
    // cellule de suivi n'y figure pas : un signalement anonyme se retrouverait
    // à son auteur par le classement des commandes.
    if (interaction.isChatInputCommand() && interaction.guildId && !interaction.user.bot
      && interaction.commandName !== WELLBEING_COMMAND) {
      void recordCommandUsage({
        guildId: interaction.guildId,
        commandName: commandLabel(
          interaction.commandName,
          interaction.options.getSubcommandGroup(false),
          interaction.options.getSubcommand(false),
        ),
        userId: interaction.user.id,
        durationMs: Date.now() - interactionStartedAt,
        success: !interactionFailed,
      });
    }
    if (moduleTracking && interaction.guildId && !wasModuleExecutionTracked(interaction)) {
      void recordModuleExecution({
        guildId: interaction.guildId,
        moduleName: moduleTracking.moduleKey,
        actionType: moduleTracking.actionType,
        userId: interaction.user.bot || moduleTracking.moduleKey === 'wellbeing' ? undefined : interaction.user.id,
        durationMs: Date.now() - moduleTracking.startedAt,
        success: !interactionFailed,
      });
    }
  }
});

// ============================================================================
// IN-MEMORY BUFFERS FOR PERFORMANCE
// ============================================================================
const commandUsageBuffer = new Map<string, number>();

async function flushIndexBuffers() {
  // Flush Command Usage
  const usageEntries = [...commandUsageBuffer.entries()];
  commandUsageBuffer.clear();

  if (usageEntries.length > 0) {
    try {
      const ops = usageEntries.map(([key, count]) => {
        const [guildId, commandName, userId] = key.split(':');
        return prisma.dashboardCommandUsage.upsert({
          where: { guildId_commandName_userId: { guildId, commandName, userId } },
          update: { count: { increment: count }, lastUsedAt: new Date() },
          create: { guildId, commandName, userId, count }
        });
      });
      await Promise.all(ops);
    } catch (e) {
      // Re-queue entries so they can be retried on next flush
      for (const [key, count] of usageEntries) {
        commandUsageBuffer.set(key, (commandUsageBuffer.get(key) || 0) + count);
      }
      logger.error('Analytics', 'Erreur lors du flush des command usages', e);
    }
  }

  // Flush Error Logs
  const errorsToInsert = drainErrors();
  if (errorsToInsert.length > 0) {
    try {
      await prisma.botErrorLog.createMany({
        data: errorsToInsert
      });
      void announceRegressions(client, errorsToInsert);
    } catch (e) {
      // Re-queue entries so they can be retried on next flush
      requeueErrors(errorsToInsert);
      logger.error('System', 'Erreur lors du flush des bot error logs', e);
    }
  }
}

// Le journal reçoit toutes les erreurs : on ne garde que 30 jours.
setInterval(() => {
  prisma.botErrorLog
    .deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 24 * 3_600_000) } } })
    .catch((e) => logger.error('System', 'Erreur lors de la purge des bot error logs', e));
}, 3_600_000).unref();

setInterval(() => {
  import('./services/moderation/nicknameRenameService.js')
    .then(({ purgeNicknameRenames }) => purgeNicknameRenames())
    .catch((e) => logger.error('NicknameAutomod', "Erreur lors de la purge de l'historique des pseudos", e));
}, 3_600_000).unref();

const FLUSH_INTERVAL_MS = Number.parseInt(process.env.FLUSH_INTERVAL_MS ?? '10000', 10) || 10000;
const flushInterval = setInterval(() => {
  void flushIndexBuffers();
}, FLUSH_INTERVAL_MS);

// Un shard peut recevoir deux signaux d'arret quasi simultanes (le SIGINT du
// terminal et le SIGTERM relaye par le launcher) : sans ce verrou, le second
// appel trouvait des tampons deja vides et sortait pendant que le premier
// ecrivait encore en base.
let stopping: Promise<void> | null = null;

function flushAndStop(exitCode = 0): Promise<void> {
  stopping ??= (async () => {
    clearInterval(flushInterval);
    try {
      // Plus de réalignement des salons vocaux « Hérité » pendant l'arrêt.
      (await import('./events/tempVoice.js')).arreterBalayageEcriture();
      await flushIndexBuffers();
      // Kotbo × AegisAI : compteurs de la dernière minute, et le worker de la
      // file rend ses jobs en cours à Redis plutôt que de les laisser bloqués.
      // Rôles-boutons : les clics de la dernière minute comptent dans Analytics.
      // Ponts : le trafic de la dernière minute.
      // Le reste : toutes les stats et journaux tenus en mémoire. `process.exit`
      // n'émet pas `beforeExit`, donc rien ne part si ce n'est pas cité ici.
      await Promise.allSettled([
        import('./services/moderation/aegis/aegisStats.js').then((s) => s.flushAegisStats()),
        import('./services/moderation/aegis/aegisQueue.js').then((s) => s.stopAegisQueue()),
        import('./services/analytics/reactionRoleStatsService.js').then((s) => s.flushReactionRoleStats()),
        import('./services/features/channelLinkStatsService.js').then((s) => s.flushChannelLinkStats()),
        import('./services/analytics/analyticsService.js').then((s) => s.flushAllAnalyticsStats()),
        import('./services/analytics/ghostActivityTracker.js').then((s) => s.flushGhostSignals()),
        import('./services/analytics/contentStatsService.js').then((s) => s.flushContentStats()),
        import('./services/analytics/wordStatsService.js').then((s) => s.flushWordStats()),
        import('./services/analytics/conversationStatsService.js').then((s) => s.flushConversationStats()),
        import('./services/analytics/openStatsState.js').then((s) => s.saveOpenStats(client)),
        import('./services/analytics/commandStatsService.js').then((s) => s.flushCommandStats()),
        import('./services/analytics/moduleUsageBuffer.js').then((s) => s.flushModuleUsage()),
        import('./services/analytics/dashboardTelemetryService.js').then((s) => s.flushDashboardTelemetry()),
        import('./services/site/siteAnalyticsService.js').then((s) => s.flushSiteAnalytics()),
        import('./services/moderation/memberCaseService.js').then((s) => s.flushProfileMessageCounts()),
        import('./events/messageLogging.js').then((s) => s.flushPendingMessageLogs()),
        import('./utils/auditLogger.js').then((s) => s.flushAuditLogs()),
      ]);
    } finally {
      process.exit(exitCode);
    }
  })();
  return stopping;
}

process.on('SIGINT', () => {
  void flushAndStop(0);
});

process.on('SIGTERM', () => {
  void flushAndStop(0);
});

process.on('beforeExit', () => {
  clearInterval(flushInterval);
  void flushIndexBuffers();
});
// ============================================================================

const token = getCurrentInstance().discordToken;
if (!token) {
  logger.error('Bot', `DISCORD_TOKEN non défini pour l'instance "${getCurrentInstance().slug}" !`);
  process.exit(1);
}

// Une exception isolée venant d'un écouteur Discord (souvent une requête qui
// échoue pour un seul serveur) ne justifie pas de tuer le shard : le faire
// coupait le bot sur tous les autres serveurs, et le redémarrage rejouait
// aussitôt la même erreur. On ne rend la main au superviseur que si les
// exceptions deviennent continues, signe d'un état réellement irrécupérable.
const UNCAUGHT_BURST_WINDOW_MS = 10_000;
const UNCAUGHT_BURST_THRESHOLD = 50;
let uncaughtWindowStart = 0;
let uncaughtWindowCount = 0;

process.on('uncaughtException', (error) => {
  logger.error('uncaughtException', error);

  const now = Date.now();
  if (now - uncaughtWindowStart > UNCAUGHT_BURST_WINDOW_MS) {
    uncaughtWindowStart = now;
    uncaughtWindowCount = 0;
  }
  uncaughtWindowCount++;

  if (uncaughtWindowCount >= UNCAUGHT_BURST_THRESHOLD) {
    logger.error('System', `${uncaughtWindowCount} exceptions non gérées en ${UNCAUGHT_BURST_WINDOW_MS / 1000}s : arrêt du processus.`);
    void flushAndStop(1);
  }
});

process.on('unhandledRejection', (reason) => {
  logger.error('unhandledRejection', reason);
});

client.login(token).catch((error) => {
  const reason = explainLoginError(error);
  if (!reason) {
    logger.error('Bot', 'Échec critique lors de la connexion Discord (client.login) :', error);
    process.exit(1);
  }
  // Cause connue (intents, token) : pas de trace d'erreur, on la remonte au lanceur
  // qui l'affiche sur la page Identité, puis on sort proprement.
  logger.warn('Bot', `Connexion Discord refusée : ${reason}`);
  const exit = () => process.exit(1);
  if (process.send && instanceId !== '__default__') {
    process.send({ type: 'custom-instance-error', instanceId, reason }, exit);
    setTimeout(exit, 1_000).unref();
  } else {
    exit();
  }
});
