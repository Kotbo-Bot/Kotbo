import type { Client } from 'discord.js';
import { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { getGuildName } from '../../api/shared.js';
import {
  buildActionSources,
  maskingOtherActors,
  projectListMembership,
  projectLotteryWinner,
  projectMcpApiKey,
  projectMemberReport,
  projectProgressionBlacklist,
  projectVoiceCoPresence,
  type GdprSource,
} from './gdprProjections.js';
import { openNote, openProfileNote } from '../staff/wellbeingCrypto.js';

type StoredProfileNote = { profileId: string; content: string; sensitive: boolean; createdAt: Date; expiresAt: Date; extendedAt: Date | null };

/** Note de fiche remise à la personne qu'elle concerne : le texte et ses dates, sans qui l'a écrite ni prolongée. */
export const projectProfileNote = (record: Record<string, unknown>): unknown => {
  const { content, sensitive, expiresAt, createdAt, extendedAt } = openProfileNote(record as unknown as StoredProfileNote);
  return { content, sensitive, createdAt, expiresAt, extendedAt: extendedAt ?? null };
};

/**
 * Service d'export RGPD (droit d'accès / portabilité).
 *
 * Rassemble, pour un identifiant Discord donné, l'ensemble des données que Kotbo
 * conserve à son sujet en base, tous serveurs confondus. Chaque source est
 * interrogée de manière défensive : une table absente ou en erreur n'interrompt
 * pas la collecte, elle est simplement signalée dans les métadonnées.
 */

export interface GdprTable {
  key: string;
  label: string;
  count: number;
  records: unknown[];
}

export interface GdprCategory {
  key: string;
  label: string;
  description: string;
  tables: GdprTable[];
  count: number;
}

export interface GdprExport {
  meta: {
    userId: string;
    username: string | null;
    globalName: string | null;
    generatedAt: string;
    totalRecords: number;
    guildCount: number;
    errors: string[];
  };
  identity: {
    discordUser: Record<string, unknown> | null;
    guilds: { id: string; name: string }[];
    staffMemberIds: string[];
  };
  categories: GdprCategory[];
}

type PrismaModel = { findMany: (args: unknown) => Promise<unknown[]> };

const CATEGORY_META: Record<string, { label: string; description: string }> = {
  identity: {
    label: 'Identité & profil',
    description: "Profils membre, niveaux, statistiques d'activité, préférences dashboard et notifications, carte de rang et statut administrateur.",
  },
  verification: {
    label: 'Vérifications de sécurité',
    description: "Données collectées lors des vérifications d'accès (email, connexions, appareils, détection de doublons).",
  },
  moderation: {
    label: 'Modération & sécurité',
    description: 'Sanctions, rapports, signalements, convocations, comptes liés, appels de bannissement, listes noires et détections.',
  },
  messages: {
    label: 'Messages',
    description: 'Journaux de messages conservés par les modules de logs.',
  },
  content: {
    label: 'Contributions & contenus',
    description: 'Suggestions, votes de réputation, formulaires, candidatures, articles, confessions, fils, contenus du site et partenariats.',
  },
  economy: {
    label: 'Économie & marketplace',
    description: 'Profils RPG, combats, pêche, guildes, tour, drops, boutique, paris de clan, annonces, transactions et facturation.',
  },
  engagement: {
    label: 'Engagement',
    description: 'Événements, quêtes, concours, clans, classement, invitations, votes, abonnements aux widgets et flux.',
  },
  tickets: {
    label: 'Tickets & support',
    description: 'Tickets ouverts et retours de satisfaction.',
  },
  staff: {
    label: 'Staff',
    description: "Données liées au statut de membre du staff : activité, évaluations, avertissements, tâches, etc.",
  },
  system: {
    label: 'Système',
    description: 'Tâches planifiées, cibles de notifications, salons vocaux temporaires, instances white-label, clés MCP et workflows.',
  },
  actions: {
    label: 'Actions effectuées',
    description: "Traces des actions faites en tant qu'administrateur ou membre du staff : quoi, où, quand et à quel titre, sans le contenu ni la personne visée.",
  },
};

/** Toutes les sources de données interrogées, regroupées par catégorie. */
const STATIC_SOURCES: GdprSource[] = [
  // ── Identité & profil ──────────────────────────────────────────
  { category: 'identity', key: 'welcomeMessage', label: 'Messages de bienvenue récents', model: 'welcomeMessage', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'memberProfile', label: 'Profils membre', model: 'memberProfile', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'memberProfileHistory', label: 'Historique de profil', model: 'memberProfileHistory', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'memberLevel', label: 'Niveaux', model: 'memberLevel', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'xpBoost', label: 'Boosts d\'XP personnels', model: 'xpBoost', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'seasonSnapshot', label: 'Instantanés de saison', model: 'seasonSnapshot', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'seasonBaseline', label: 'XP au début des saisons', model: 'seasonBaseline', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'memberDailyStat', label: 'Statistiques quotidiennes', model: 'memberDailyStat', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'memberHourlyStat', label: 'Messages par heure', model: 'memberHourlyStat', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'memberGainDailyStat', label: 'Gains, fabrications et réactions reçues par jour', model: 'memberGainDailyStat', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'memberRoleGain', label: 'Rôles reçus', model: 'memberRoleGain', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'staff', key: 'staffGradeChange', label: 'Changements de grade', model: 'staffGradeChange', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'wrappedSnapshot', label: 'Bilans Wrapped', model: 'wrappedSnapshot', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'wrappedSlideReaction', label: 'Réactions au Wrapped du serveur', model: 'wrappedSlideReaction', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'wrappedBaseline', label: 'XP et solde de référence', model: 'wrappedBaseline', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'voiceCoPresenceDailyStat', label: 'Temps de vocal partagé', model: 'voiceCoPresenceDailyStat', where: ({ discordId }) => ({ OR: [{ userIdA: discordId }, { userIdB: discordId }] }), project: projectVoiceCoPresence },
  { category: 'identity', key: 'helloAssoPayment', label: 'Paiements HelloAsso', model: 'helloAssoPayment', where: ({ discordId }) => ({ userId: discordId }), project: ({ emailHash: _emailHash, ...payment }) => payment },
  { category: 'identity', key: 'boostEvent', label: 'Boosts du serveur', model: 'boostEvent', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'discordAutoModEvent', label: "Événements de l'automod Discord", model: 'discordAutoModEvent', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'nicknameRename', label: 'Pseudos remplacés par la modération', model: 'nicknameRename', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'tagAutomodEvent', label: "Événements de l'automod des tags", model: 'tagAutomodEvent', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'dashboardCommandUsage', label: 'Usage des commandes dashboard', model: 'dashboardCommandUsage', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'dashboardUserSettings', label: 'Préférences dashboard', model: 'dashboardUserSettings', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'rankCardPreference', label: 'Personnalisation de la carte de rang', model: 'rankCardPreference', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'userAchievement', label: 'Succès de la carte de rang', model: 'userAchievement', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'rankCardSupporter', label: 'Ancienneté de soutien', model: 'rankCardSupporter', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'dashboardLayoutPreset', label: 'Presets de mise en page', model: 'dashboardLayoutPreset', where: ({ discordId }) => ({ creatorId: discordId }) },
  { category: 'identity', key: 'notification', label: 'Notifications', model: 'notification', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'globalAdmin', label: 'Statut administrateur global', model: 'globalAdmin', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'memberInteractionDailyStat', label: "Statistiques d'interactions", model: 'memberInteractionDailyStat', where: ({ discordId }) => ({ OR: [{ userId: discordId }, { targetUserId: discordId }] }) },
  { category: 'identity', key: 'massPingStat', label: 'Mentions de masse envoyées', model: 'massPingStat', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'identity', key: 'messageContentDailyStat', label: 'Statistiques de contenu des messages', model: 'messageContentDailyStat', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'contentItemDailyStat', label: 'Statistiques des contenus partagés', model: 'contentItemDailyStat', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'commandUsageDailyStat', label: 'Usage des commandes', model: 'commandUsageDailyStat', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'analyticsSavedView', label: 'Vues Analytics enregistrées', model: 'analyticsSavedView', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'logSavedView', label: 'Vues Journaux enregistrées', model: 'logSavedView', where: ({ discordId }) => ({ ownerId: discordId }) },
  { category: 'identity', key: 'notificationPreference', label: 'Préférences de notification', model: 'notificationPreference', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'notificationDm', label: 'Notifications reçues en message privé', model: 'notificationDm', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'identity', key: 'siteMemberSettings', label: 'Préférences sur le site communautaire', model: 'siteMemberSettings', where: ({ discordId }) => ({ userId: discordId }) },

  // ── Vérifications de sécurité ──────────────────────────────────
  { category: 'verification', key: 'securityVerification', label: 'Vérifications', model: 'securityVerification', where: ({ discordId }) => ({ OR: [{ userId: discordId }, { verifiedDiscordId: discordId }, { duplicateUserId: discordId }] }) },
  { category: 'verification', key: 'captchaSession', label: 'Sessions de captcha', model: 'captchaSession', where: ({ discordId }) => ({ userId: discordId }) },

  // ── Modération & sécurité ──────────────────────────────────────
  { category: 'moderation', key: 'sanction', label: 'Sanctions', model: 'sanction', where: ({ discordId }) => ({ targetUserId: discordId }) },
  { category: 'moderation', key: 'linkedAccountPrimary', label: 'Compte principal d\'un groupe de comptes liés', model: 'linkedAccountPrimary', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'reportReporterFlag', label: 'Marquage en tant que signalant', model: 'reportReporterFlag', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'linkedAccount', label: 'Comptes liés', model: 'linkedAccount', where: ({ discordId }) => ({ OR: [{ user1Id: discordId }, { user2Id: discordId }] }) },
  { category: 'moderation', key: 'globalBlacklist', label: 'Liste noire globale', model: 'globalBlacklist', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'banAppeal', label: 'Appels de bannissement', model: 'banAppeal', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'banAppealBlacklist', label: "Liste noire d'appels", model: 'banAppealBlacklist', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'dcVoiceSession', label: 'Sessions vocales (détection)', model: 'dcVoiceSession', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'dcDetectionSample', label: 'Échantillons de détection', model: 'dcDetectionSample', where: ({ discordId }) => ({ OR: [{ userId: discordId }, { altUserId: discordId }] }) },
  { category: 'moderation', key: 'suspendedInviter', label: 'Inviteur suspendu', model: 'suspendedInviter', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'memberRoleSnapshot', label: 'Rôles mémorisés au départ', model: 'memberRoleSnapshot', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'aegisDetection', label: 'Détections Aegis', model: 'aegisDetection', where: ({ discordId }) => ({ OR: [{ authorId: discordId }, { targetUserId: discordId }] }) },
  { category: 'moderation', key: 'aegisMemberDailyStat', label: 'Statistiques Aegis', model: 'aegisMemberDailyStat', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'banHygieneRecord', label: 'Suivi des bannissements', model: 'banHygieneRecord', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'memberJail', label: "Mises à l'isolement", model: 'memberJail', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'visionBlock', label: "Images bloquées par Kotbo Vision", model: 'visionBlock', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'moderation', key: 'visionReview', label: "Analyses d'images", model: 'visionReview', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'moderation', key: 'inviteApprovalRequest', label: "Demandes d'approbation d'invitation", model: 'inviteApprovalRequest', where: ({ discordId }) => ({ creatorId: discordId }) },
  { category: 'moderation', key: 'memberReport', label: 'Signalements', model: 'memberReport', where: ({ discordId }) => ({ OR: [{ reporterId: discordId }, { targetId: discordId }] }), project: projectMemberReport },
  { category: 'moderation', key: 'spamDetectionSample', label: 'Échantillons de détection de spam', model: 'spamDetectionSample', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'moderation', key: 'progressionBlacklist', label: 'Exclusions de la progression', model: 'guild', where: ({ discordId }) => ({ progressionBlacklistUserIds: { has: discordId } }), project: projectProgressionBlacklist },
  { category: 'moderation', key: 'ghostPruneRun', label: 'Expulsions pour inactivité', model: 'ghostPruneRun', where: ({ discordId }) => ({ kickedUserIds: { has: discordId } }), project: projectListMembership({ kickedUserIds: 'kicked' }) },
  { category: 'moderation', key: 'convocation', label: 'Convocations', model: 'convocation', where: ({ discordId }) => ({ userId: discordId }) },

  // ── Messages ───────────────────────────────────────────────────
  { category: 'messages', key: 'messageLog', label: 'Journaux de messages', model: 'messageLog', where: ({ discordId }) => ({ authorId: discordId }) },

  // ── Contributions & contenus ───────────────────────────────────
  { category: 'content', key: 'suggestion', label: 'Suggestions écrites ou votées', model: 'suggestion', where: ({ discordId }) => ({ OR: [{ userId: discordId }, { upvoters: { has: discordId } }, { downvoters: { has: discordId } }] }), project: projectListMembership({ upvoters: 'votedUp', downvoters: 'votedDown' }) },
  { category: 'content', key: 'dailyQuestion', label: 'Questions du jour proposées', model: 'dailyQuestion', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'dailyQuestionResponse', label: 'Réponses aux questions du jour', model: 'dailyQuestionResponse', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'content', key: 'helloAssoPayment', label: 'Paiements HelloAsso', model: 'helloAssoPayment', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'content', key: 'reputationVote', label: 'Votes de réputation', model: 'reputationVote', where: ({ discordId }) => ({ OR: [{ giverId: discordId }, { receiverId: discordId }] }) },
  { category: 'content', key: 'customFormSubmission', label: 'Soumissions de formulaires', model: 'customFormSubmission', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'content', key: 'recruitmentCandidature', label: 'Candidatures de recrutement', model: 'recruitmentCandidature', where: ({ discordId }) => ({ discordId }) },
  { category: 'content', key: 'newsArticle', label: 'Articles rédigés', model: 'newsArticle', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'analyticsAnnotation', label: 'Repères Analytics', model: 'analyticsAnnotation', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'autoThreadCreated', label: 'Fils créés automatiquement', model: 'autoThreadCreated', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'panelThread', label: 'Fils ouverts depuis un panneau', model: 'panelThread', where: ({ discordId }) => ({ ownerId: discordId }) },
  { category: 'content', key: 'confession', label: 'Confessions', model: 'confession', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'confessionReply', label: 'Réponses aux confessions', model: 'confessionReply', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'confessionReveal', label: "Révélations d'auteurs de confessions", model: 'confessionReveal', where: ({ discordId }) => ({ revealedBy: discordId }) },
  { category: 'content', key: 'confessionReport', label: 'Signalements de confessions', model: 'confessionReport', where: ({ discordId }) => ({ reporterId: discordId }) },
  { category: 'content', key: 'starboardEntry', label: 'Messages mis en avant (starboard)', model: 'starboardEntry', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'siteForumTopic', label: 'Sujets du forum du site', model: 'siteForumTopic', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'siteForumPost', label: 'Messages du forum du site', model: 'siteForumPost', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'sitePage', label: 'Pages du site rédigées', model: 'sitePage', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'sitePageRevision', label: 'Révisions de pages du site', model: 'sitePageRevision', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'siteComment', label: 'Commentaires sur le site', model: 'siteComment', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'content', key: 'siteTemplate', label: 'Modèles de site signalés', model: 'siteTemplate', where: ({ discordId }) => ({ reporterIds: { has: discordId } }), project: projectListMembership({ reporterIds: 'reported' }) },

  // ── Économie & marketplace ─────────────────────────────────────
  { category: 'economy', key: 'rpgProfile', label: 'Profils RPG', model: 'rpgProfile', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgBattle', label: 'Combats RPG', model: 'rpgBattle', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgFishCatch', label: 'Prises de pêche', model: 'rpgFishCatch', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgGuild', label: 'Guildes RPG possédées', model: 'rpgGuild', where: ({ discordId }) => ({ ownerId: discordId }) },
  { category: 'economy', key: 'marketplaceListing', label: 'Annonces marketplace', model: 'marketplaceListing', where: ({ discordId }) => ({ sellerId: discordId }) },
  { category: 'economy', key: 'marketplaceTransaction', label: 'Transactions marketplace', model: 'marketplaceTransaction', where: ({ discordId }) => ({ OR: [{ sellerId: discordId }, { buyerId: discordId }] }) },
  { category: 'economy', key: 'ticketSatisfaction', label: 'Retours de satisfaction', model: 'ticketSatisfaction', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'dropClaim', label: 'Drops ramassés', model: 'dropClaim', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgDrop', label: 'Drops RPG réclamés', model: 'rpgDrop', where: ({ discordId }) => ({ claimedBy: discordId }) },
  { category: 'economy', key: 'rpgBlackMarketOffer', label: 'Offres du marché noir', model: 'rpgBlackMarketOffer', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgMonsterFirstKill', label: 'Premières victoires sur un monstre', model: 'rpgMonsterFirstKill', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgQuestProgress', label: 'Progression des quêtes RPG', model: 'rpgQuestProgress', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgCampaignProgress', label: 'Progression de campagne RPG', model: 'rpgCampaignProgress', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgRaidBonus', label: 'Bonus de raid', model: 'rpgRaidBonus', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgRaidAssault', label: 'Assauts de raid', model: 'rpgRaidAssault', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgArenaRecord', label: "Bilan d'arène", model: 'rpgArenaRecord', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgArenaMatch', label: "Combats d'arène", model: 'rpgArenaMatch', where: ({ discordId }) => ({ OR: [{ challengerId: discordId }, { opponentId: discordId }, { winnerId: discordId }] }) },
  { category: 'economy', key: 'rpgFishBookClaim', label: 'Récompenses du carnet de pêche', model: 'rpgFishBookClaim', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgDungeonRun', label: 'Expéditions en donjon', model: 'rpgDungeonRun', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgTowerProfile', label: 'Profil de la tour', model: 'rpgTowerProfile', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgTowerRun', label: 'Ascensions de la tour', model: 'rpgTowerRun', where: ({ discordId }) => ({ OR: [{ userId: discordId }, { ghostClaimedBy: discordId }] }) },
  { category: 'economy', key: 'archipelagoSailor', label: "Navigation dans L'Archipel", model: 'archipelagoSailor', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'archipelagoPurse', label: "Doublons dans L'Archipel", model: 'archipelagoPurse', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'archipelagoDiscovery', label: "Îles découvertes dans L'Archipel", model: 'archipelagoDiscovery', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'archipelagoKrakenHit', label: "Coups portés aux krakens de L'Archipel", model: 'archipelagoKrakenHit', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'archipelagoRaidHit', label: "Assaillants repoussés dans L'Archipel", model: 'archipelagoRaidHit', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'archipelagoBestiary', label: "Bestiaire de L'Archipel", model: 'archipelagoBestiary', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgClanTowerConquest', label: 'Conquêtes de la tour de clan', model: 'rpgClanTowerConquest', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'rpgClanTowerRoom', label: 'Salles de la tour de clan', model: 'rpgClanTowerRoom', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'shopOrder', label: 'Commandes en boutique', model: 'shopOrder', where: ({ discordId }) => ({ buyerId: discordId }) },
  { category: 'economy', key: 'shopRoleGrant', label: 'Rôles obtenus en boutique', model: 'shopRoleGrant', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'shopSubscription', label: 'Abonnements en boutique', model: 'shopSubscription', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'siteRewardLog', label: 'Récompenses du site', model: 'siteRewardLog', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'clanBet', label: 'Paris de clan proposés', model: 'clanBet', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'economy', key: 'clanBetParticipant', label: 'Participations aux paris de clan', model: 'clanBetParticipant', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'economy', key: 'billingTrial', label: "Périodes d'essai", model: 'billingTrial', where: ({ discordId }) => ({ discordUserId: discordId }) },
  { category: 'economy', key: 'billingConsent', label: 'Consentements de facturation', model: 'billingConsent', where: ({ discordId }) => ({ discordUserId: discordId }) },
  { category: 'economy', key: 'billingGift', label: 'Abonnements offerts', model: 'billingGift', where: ({ discordId }) => ({ OR: [{ purchasedById: discordId }, { redeemedById: discordId }] }) },
  { category: 'economy', key: 'referralCode', label: 'Codes de parrainage', model: 'referralCode', where: ({ discordId }) => ({ discordUserId: discordId }) },

  // ── Engagement ─────────────────────────────────────────────────
  { category: 'engagement', key: 'customEventRegistration', label: "Inscriptions à des événements", model: 'customEventRegistration', where: ({ discordId }) => ({ OR: [{ userId: discordId }, { teamMemberIds: { has: discordId } }, { pendingMemberIds: { has: discordId } }] }), project: projectListMembership({ teamMemberIds: 'inTeam', pendingMemberIds: 'invitedToTeam' }) },
  { category: 'engagement', key: 'eventAdventOpening', label: "Cases du calendrier de l'avent ouvertes", model: 'eventAdventOpening', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'eventParticipant', label: 'Participations aux événements', model: 'eventParticipant', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'tournamentEntrant', label: 'Inscriptions à des tournois', model: 'tournamentEntrant', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'tournamentTeamMember', label: 'Équipes de tournoi', model: 'tournamentTeamMember', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'tournamentWaiter', label: "Listes d'attente de tournois", model: 'tournamentWaiter', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'tournamentVoteBallot', label: 'Votes en cours dans un tournoi', model: 'tournamentVoteBallot', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'questProgress', label: 'Progression des quêtes', model: 'questProgress', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'memberBirthday', label: 'Anniversaires', model: 'memberBirthday', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'birthdayCelebration', label: 'Anniversaires fêtés', model: 'birthdayCelebration', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'birthdayAnnouncement', label: "Annonces d'anniversaire", model: 'birthdayAnnouncement', where: ({ discordId }) => ({ userIds: { has: discordId } }), project: projectListMembership({ userIds: 'celebrated' }) },
  { category: 'engagement', key: 'birthdayGift', label: "Cadeaux d'anniversaire offerts ou reçus", model: 'birthdayGift', where: ({ discordId }) => ({ OR: [{ giverId: discordId }, { recipientId: discordId }] }) },
  { category: 'engagement', key: 'birthdayWish', label: 'Vœux d\'anniversaire', model: 'birthdayWish', where: ({ discordId }) => ({ wisherId: discordId }) },
  { category: 'engagement', key: 'memberInvite', label: 'Invitations (membre)', model: 'memberInvite', where: ({ discordId }) => ({ OR: [{ userId: discordId }, { inviterId: discordId }] }) },
  { category: 'engagement', key: 'guildInvite', label: 'Invitations créées', model: 'guildInvite', where: ({ discordId }) => ({ inviterId: discordId }) },
  { category: 'engagement', key: 'feedSubscriber', label: 'Abonnements aux flux', model: 'feedSubscriber', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'widgetSubscription', label: 'Abonnements aux widgets', model: 'widgetSubscription', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'giveaway', label: 'Participations aux concours', model: 'giveaway', where: ({ discordId }) => ({ OR: [{ participants: { has: discordId } }, { winners: { has: discordId } }, { pendingWinners: { has: discordId } }] }), project: projectListMembership({ participants: 'participated', winners: 'won', pendingWinners: 'pendingWinner' }) },
  { category: 'engagement', key: 'lotteryEntry', label: 'Tickets de loterie', model: 'lotteryEntry', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'lotteryPurchase', label: 'Achats et demandes de tickets de loterie', model: 'lotteryPurchase', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'lotteryWinner', label: 'Lots de loterie tirés', model: 'lotteryWinner', where: ({ discordId }) => ({ OR: [{ userId: discordId }, { replacedUserIds: { has: discordId } }] }), project: projectLotteryWinner },
  { category: 'engagement', key: 'clanMemberContribution', label: 'Contributions au clan', model: 'clanMemberContribution', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'clanContributionEvent', label: 'Historique des points de clan', model: 'clanContributionEvent', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'clanDebtSnapshot', label: 'Relevés de dette de clan', model: 'clanDebtSnapshot', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'clanPointDebt', label: 'Dettes de points de clan', model: 'clanPointDebt', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'rankedMember', label: 'Profil classé', model: 'rankedMember', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'rankedRpLog', label: 'Historique des points classés', model: 'rankedRpLog', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'rankedSeasonEntry', label: 'Saisons classées', model: 'rankedSeasonEntry', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'funGamePlayer', label: 'Scores des salons fun', model: 'funGamePlayer', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'funCountingPlayer', label: 'Jeu du comptage', model: 'funCountingPlayer', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'broadcastPollVote', label: 'Votes aux sondages diffusés', model: 'broadcastPollVote', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'feedback', label: 'Retours envoyés depuis le dashboard', model: 'feedback', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'feedbackMessage', label: 'Réponses dans les retours', model: 'feedbackMessage', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'engagement', key: 'feedbackAttachment', label: 'Fichiers joints aux retours', model: 'feedbackAttachment', where: ({ discordId }) => ({ feedback: { userId: discordId } }), project: (record) => ({ id: record.id, feedbackId: record.feedbackId, fileName: record.fileName, sizeBytes: record.sizeBytes, createdAt: record.createdAt }) },
  { category: 'engagement', key: 'botErrorLog', label: 'Erreurs techniques survenues pendant tes actions (30 jours)', model: 'botErrorLog', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'broadcastFeedback', label: 'Avis laissés sur les annonces diffusées', model: 'broadcastFeedback', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'eventQuizResponse', label: 'Réponses aux quiz', model: 'eventQuizResponse', where: ({ discordId }) => ({ participant: { userId: discordId } }) },
  { category: 'engagement', key: 'eventCtfSolve', label: 'Épreuves CTF résolues', model: 'eventCtfSolve', where: ({ discordId }) => ({ participant: { userId: discordId } }) },
  { category: 'engagement', key: 'siteVote', label: 'Votes sur le site', model: 'siteVote', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'engagement', key: 'welcomeExperimentAssignment', label: "Groupes d'expérience d'accueil", model: 'welcomeExperimentAssignment', where: ({ discordId }) => ({ userId: discordId }) },

  // ── Tickets & support ──────────────────────────────────────────
  { category: 'tickets', key: 'ticket', label: 'Tickets', model: 'ticket', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'tickets', key: 'ticketWebMessage', label: 'Messages web/e-mail de tickets', model: 'ticketWebMessage', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'tickets', key: 'ticketBlacklist', label: 'Exclusions des tickets', model: 'ticketBlacklist', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'tickets', key: 'siteTicketLink', label: 'Tickets ouverts depuis le site', model: 'siteTicketLink', where: ({ discordId }) => ({ userId: discordId }) },

  // ── Staff ──────────────────────────────────────────────────────
  // Les tables staff référencent selon les cas l'ID Discord ou l'ID cuid du
  // StaffMember. On interroge donc l'ensemble des identifiants connus.
  { category: 'staff', key: 'dashboardFeatureUserAccess', label: 'Accès au dashboard accordés à titre personnel', model: 'dashboardFeatureUserAccess', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'staff', key: 'staffAvailability', label: 'Disponibilités', model: 'staffAvailability', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'staff', key: 'staffMember', label: 'Fiches staff', model: 'staffMember', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'staff', key: 'staffActivity', label: 'Activité staff', model: 'staffActivity', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffVoiceSession', label: 'Sessions vocales staff', model: 'staffVoiceSession', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffEvaluation', label: 'Évaluations', model: 'staffEvaluation', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffWarning', label: 'Avertissements staff', model: 'staffWarning', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffBlacklist', label: 'Liste noire staff', model: 'staffBlacklist', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffResignation', label: 'Démissions', model: 'staffResignation', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffTask', label: 'Tâches staff', model: 'staffTask', where: ({ staffIds }) => ({ OR: [{ assigneeId: { in: staffIds } }, { creatorId: { in: staffIds } }] }) },
  { category: 'staff', key: 'datePoll', label: 'Sondages de date créés', model: 'datePoll', where: ({ staffIds }) => ({ creatorId: { in: staffIds } }), project: projectListMembership({ inviteeIds: 'invited' }) },
  { category: 'staff', key: 'datePollVote', label: 'Votes aux sondages de date', model: 'datePollVote', where: ({ staffIds }) => ({ userId: { in: staffIds } }) },
  { category: 'staff', key: 'staffCall', label: 'Appels staff créés', model: 'staffCall', where: ({ staffIds }) => ({ creatorId: { in: staffIds } }) },
  { category: 'staff', key: 'staffCallInvitee', label: 'Invitations à des appels', model: 'staffCallInvitee', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffReminder', label: 'Rappels personnels', model: 'staffReminder', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'staff', key: 'staffHierarchy', label: 'Hiérarchies (responsable)', model: 'staffHierarchy', where: ({ discordId }) => ({ responsableUserId: discordId }) },
  { category: 'staff', key: 'staffMemberHierarchyGrade', label: 'Grades hiérarchiques', model: 'staffMemberHierarchyGrade', where: ({ staffIds }) => ({ staffMemberId: { in: staffIds } }) },
  { category: 'staff', key: 'mentorReport', label: 'Rapports de mentorat', model: 'mentorReport', where: ({ discordId }) => ({ authorId: discordId }) },
  { category: 'staff', key: 'testingPeriod', label: "Périodes d'essai", model: 'testingPeriod', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'ticketStaffSignature', label: 'Signatures de tickets', model: 'ticketStaffSignature', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'staff', key: 'siteStaffProfile', label: 'Profil staff sur le site', model: 'siteStaffProfile', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'staff', key: 'staffAbsence', label: 'Absences', model: 'staffAbsence', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffMeetingPresence', label: 'Présences aux réunions', model: 'staffMeetingPresence', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffManagerNote', label: 'Notes de suivi', model: 'staffManagerNote', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffPollVote', label: 'Votes aux sondages staff', model: 'staffPollVote', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  { category: 'staff', key: 'staffProcedureRead', label: 'Lectures de procédures', model: 'staffProcedureRead', where: ({ staffIds }) => ({ staffUserId: { in: staffIds } }) },
  // Droit d'accès : ce que la cellule a noté sur la personne, avec ses dates
  // d'écriture et d'effacement. Ni l'auteur ni le motif d'une prolongation,
  // qui disent qui l'a suivie (article 15 § 4).
  { category: 'staff', key: 'wellbeingProfileNote', label: 'Notes de fiche cellule de suivi vous concernant', model: 'wellbeingProfileNote', where: ({ discordId }) => ({ profile: { subjectUserId: discordId } }), project: projectProfileNote },
  // Notes écrites sur d'autres : leur texte concerne la personne suivie, seule la trace sort.
  { category: 'staff', key: 'wellbeingProfileNoteAuthored', label: 'Notes de fiche cellule de suivi écrites', model: 'wellbeingProfileNote', where: ({ discordId }) => ({ authorId: discordId }), project: (record) => ({ id: record.id, createdAt: record.createdAt, expiresAt: record.expiresAt }) },
  { category: 'staff', key: 'wellbeingCaseNote', label: 'Notes cellule de suivi', model: 'wellbeingCaseNote', where: ({ discordId }) => ({ authorId: discordId }), project: (record) => openNote(record as unknown as { caseId: string; content: string }) },

  // Messages envoyés à un signaleur : leur texte concerne le dossier, seule la trace sort.
  { category: 'staff', key: 'wellbeingReporterMessage', label: 'Messages écrits à un signaleur', model: 'wellbeingReporterMessage', where: ({ discordId }) => ({ authorId: discordId }), project: (record) => ({ id: record.id, createdAt: record.createdAt }) },
  // Messages de la personne repérés par la veille : sans qui les a traités ni le dossier ouvert (article 15 § 4).
  { category: 'staff', key: 'wellbeingDistressSignal', label: 'Messages signalés à la cellule de suivi', model: 'wellbeingDistressSignal', where: ({ discordId }) => ({ userId: discordId }), project: ({ id, guildId, channelId, messageId, createdAt, handledAt, outcome }) => ({ id, guildId, channelId, messageId, createdAt, handledAt, outcome }) },

  // ── Système ────────────────────────────────────────────────────
  { category: 'system', key: 'scheduledTask', label: 'Tâches planifiées', model: 'scheduledTask', where: ({ discordId }) => ({ targetId: discordId }) },
  { category: 'system', key: 'notificationTarget', label: 'Cibles de notification', model: 'notificationTarget', where: ({ discordId }) => ({ targetId: discordId }) },
  { category: 'system', key: 'tempVoiceChannel', label: 'Salons vocaux temporaires', model: 'tempVoiceChannel', where: ({ discordId }) => ({ creatorId: discordId }) },
  { category: 'system', key: 'guildChannelRecord', label: 'Historique de vos salons vocaux temporaires', model: 'guildChannelRecord', where: ({ discordId }) => ({ ownerId: discordId }) },
  { category: 'system', key: 'whiteLabelInstance', label: 'Instances white-label', model: 'whiteLabelInstance', where: ({ discordId }) => ({ ownerId: discordId }) },
  { category: 'system', key: 'mcpApiKey', label: 'Clés MCP', model: 'mcpApiKey', where: ({ discordId }) => ({ ownerId: discordId }), project: projectMcpApiKey },
  { category: 'system', key: 'workflowTemporaryRole', label: 'Rôles temporaires des workflows', model: 'workflowTemporaryRole', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'system', key: 'workflowMemberRun', label: 'Passages dans les workflows', model: 'workflowMemberRun', where: ({ discordId }) => ({ userId: discordId }) },
  { category: 'system', key: 'guildNetwork', label: 'Réseaux multi-serveurs possédés', model: 'guildNetwork', where: ({ discordId }) => ({ ownerUserId: discordId }) },
];

/**
 * Sources lues pour chaque export : les tables où la personne est le sujet, sans
 * l'identité du staff qui a agi dessus, puis les traces de ses propres actions,
 * générées depuis le schéma.
 */
const SOURCES: GdprSource[] = [
  ...STATIC_SOURCES.map(maskingOtherActors),
  ...buildActionSources(Prisma.dmmf.datamodel.models),
];

/** Collecte l'ensemble des données Kotbo relatives à un identifiant Discord. */
export async function collectUserData(client: Client, userId: string): Promise<GdprExport> {
  const errors: string[] = [];

  // 1. Identité Discord (best-effort).
  const discordUser = await client.users.fetch(userId).catch(() => null);

  // 2. Résolution des fiches staff (userId Discord → id cuid) pour interroger
  //    les tables staff qui référencent le StaffMember par sa clé primaire.
  let staffMemberIds: string[] = [];
  try {
    const staffMembers = await (prisma as unknown as Record<string, PrismaModel>).staffMember.findMany({
      where: { userId },
      select: { id: true },
    }) as { id: string }[];
    staffMemberIds = staffMembers.map((s) => s.id);
  } catch (err) {
    logger.warn('GDPR', `Résolution des fiches staff impossible: ${(err as Error).message}`);
  }
  const staffIds = Array.from(new Set([userId, ...staffMemberIds]));
  const ids = { discordId: userId, staffIds };

  // 3. Interrogation de chaque source.
  const byCategory = new Map<string, GdprTable[]>();
  const guildIds = new Set<string>();
  let totalRecords = 0;

  for (const source of SOURCES) {
    const model = (prisma as unknown as Record<string, PrismaModel>)[source.model];
    if (!model || typeof model.findMany !== 'function') {
      errors.push(`Modèle introuvable: ${source.model}`);
      continue;
    }
    try {
      const records = await model.findMany({ where: source.where(ids) });
      if (!records.length) continue;

      const project = source.project;
      const exported = project
        ? (records as Record<string, unknown>[]).map((record) => project(record, ids))
        : records;

      // Lu après projection : une ligne de serveur n'a son identifiant qu'une fois projetée.
      for (const rec of exported as Record<string, unknown>[]) {
        const gid = rec.guildId;
        if (typeof gid === 'string') guildIds.add(gid);
      }

      totalRecords += records.length;
      const list = byCategory.get(source.category) ?? [];
      list.push({ key: source.key, label: source.label, count: records.length, records: exported });
      byCategory.set(source.category, list);
    } catch (err) {
      // Le message brut (requête Prisma) reste dans les journaux.
      errors.push(`${source.label} : données indisponibles pour le moment`);
      logger.warn('GDPR', `Erreur sur ${source.model}: ${(err as Error).message}`);
    }
  }

  // 4. Résolution des noms de serveurs concernés.
  const guilds = Array.from(guildIds).map((id) => ({ id, name: getGuildName(client, id) }));

  // 5. Assemblage des catégories dans l'ordre déclaré.
  const categories: GdprCategory[] = [];
  for (const key of Object.keys(CATEGORY_META)) {
    const tables = byCategory.get(key);
    if (!tables || !tables.length) continue;
    const meta = CATEGORY_META[key];
    categories.push({
      key,
      label: meta.label,
      description: meta.description,
      tables,
      count: tables.reduce((acc, t) => acc + t.count, 0),
    });
  }

  return {
    meta: {
      userId,
      username: discordUser?.username ?? null,
      globalName: (discordUser as { globalName?: string | null } | null)?.globalName ?? null,
      generatedAt: new Date().toISOString(),
      totalRecords,
      guildCount: guilds.length,
      errors,
    },
    identity: {
      discordUser: discordUser
        ? {
            id: discordUser.id,
            username: discordUser.username,
            globalName: (discordUser as { globalName?: string | null }).globalName ?? null,
            bot: discordUser.bot,
            createdAt: discordUser.createdAt?.toISOString?.() ?? null,
            avatarURL: discordUser.displayAvatarURL?.() ?? null,
          }
        : null,
      guilds,
      staffMemberIds,
    },
    categories,
  };
}
