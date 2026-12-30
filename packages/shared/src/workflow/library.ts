/**
 * Bibliothèque humaine - comment une automatisation se dit en français.
 *
 * Le catalogue de nœuds (`catalog.ts`) décrit ce que le moteur sait faire, en
 * termes de ports et de types. Cette bibliothèque décrit comment on le
 * *formule* : chaque déclencheur, action et condition y est une phrase à trous,
 * les trous étant des champs à remplir.
 *
 * L'éditeur ne fait rien d'autre que rendre ces phrases et laisser combler les
 * trous : il n'a aucune connaissance des ports, ce qui garantit qu'aucun jargon
 * de graphe ne remonte à l'écran.
 */

import { getNodeDef, normalizeButtonKey } from './catalog.js';
import type { PortDataType } from './types.js';
import type { ConditionTest, ValueRef } from './recipe.js';

// ============================================================================
// CONTEXTE DISPONIBLE
// ============================================================================

/** Une valeur que le déclencheur met à disposition des étapes suivantes. */
export interface ContextToken {
  /** Chemin utilisé dans les `ValueRef` et les jetons de texte */
  path: string;
  /** Libellé affiché, ex. « Membre › Pseudo » */
  label: string;
  type: PortDataType;
  /** Vrai pour une entité brute (`member`), faux pour une propriété (`member.tag`) */
  root: boolean;
}

/**
 * Nœud d'accès aux propriétés d'une entité.
 *
 * C'est ce qui permet d'exposer `member.accountAgeDays` sans que l'utilisateur
 * n'ait jamais à poser un nœud « Infos du membre » : la compilation l'insère.
 */
export const INFO_NODES: Partial<Record<PortDataType, { node: string; input: string }>> = {
  Member: { node: 'MemberInfo', input: 'member' },
  Message: { node: 'MessageInfo', input: 'message' },
  Channel: { node: 'ChannelInfo', input: 'channel' },
};

/**
 * Fréquence de déclenchement pour le membre, proposée seulement quand le
 * déclencheur en fournit un : sans membre, elle vaudrait toujours zéro.
 */
const RUN_TOKENS: ContextToken[] = (getNodeDef('RunInfo')?.outputs ?? []).map((port) => ({
  path: `run.${port.id}`,
  label: `Membre › ${port.label}`,
  type: port.type,
  root: false,
}));

/** Classements du serveur, disponibles quel que soit le déclencheur. */
const RANKING_TOKENS: ContextToken[] = (getNodeDef('RankingInfo')?.outputs ?? []).map((port) => ({
  path: `ranking.${port.id}`,
  label: `Classements › ${port.label}`,
  type: port.type,
  root: false,
}));

/** Propriétés du serveur, disponibles quel que soit le déclencheur. */
const GUILD_TOKENS: ContextToken[] = (getNodeDef('GuildInfo')?.outputs ?? []).map((port) => ({
  path: `guild.${port.id}`,
  label: `Serveur › ${port.label}`,
  type: port.type,
  root: false,
}));

/**
 * Tout ce qu'un déclencheur rend accessible, entités et propriétés comprises.
 *
 * La liste est dérivée du catalogue plutôt qu'écrite à la main : ajouter une
 * sortie à un déclencheur suffit à la rendre disponible dans l'éditeur, les
 * textes et les conditions.
 */
export function contextTokens(triggerType: string): ContextToken[] {
  const def = getNodeDef(triggerType);
  if (!def || def.category !== 'trigger') return [...GUILD_TOKENS, ...RANKING_TOKENS];

  const tokens: ContextToken[] = [];

  for (const port of def.outputs) {
    if (port.type === 'Exec') continue;

    tokens.push({ path: port.id, label: port.label, type: port.type, root: true });

    const info = INFO_NODES[port.type];
    if (!info) continue;

    for (const property of getNodeDef(info.node)?.outputs ?? []) {
      tokens.push({
        path: `${port.id}.${property.id}`,
        label: `${port.label} › ${property.label}`,
        type: property.type,
        root: false,
      });
    }
  }

  const hasMember = def.outputs.some((port) => port.type === 'Member');
  return [...tokens, ...(hasMember ? RUN_TOKENS : []), ...GUILD_TOKENS, ...RANKING_TOKENS];
}

export function findToken(triggerType: string, path: string): ContextToken | undefined {
  return contextTokens(triggerType).find((token) => token.path === path);
}

/** Jetons compatibles avec un type de champ donné. */
export function tokensOfType(triggerType: string, type: PortDataType): ContextToken[] {
  return contextTokens(triggerType).filter((token) => token.type === type);
}

// ============================================================================
// DÉCLENCHEURS
// ============================================================================

export type TriggerGroup = 'members' | 'messages' | 'voice' | 'moderation' | 'support' | 'feedback' | 'schedule' | 'community' | 'giveaways' | 'tournaments' | 'events' | 'shop' | 'staff' | 'streams' | 'fun' | 'server';

export interface TriggerPresentation {
  type: string;
  /** Phrase complète, ex. « Quand un membre rejoint le serveur » */
  sentence: string;
  /** Libellé court pour les badges et la liste */
  short: string;
  group: TriggerGroup;
  icon: string;
  /** Exemple d'usage, affiché sous la carte au moment du choix */
  example: string;
}

export const TRIGGER_GROUP_LABELS: Record<TriggerGroup, string> = {
  members: 'Membres',
  messages: 'Messages',
  voice: 'Vocal',
  moderation: 'Modération',
  support: 'Support',
  feedback: 'Formulaires et suggestions',
  schedule: 'Planification',
  community: 'Clans et paris',
  giveaways: 'Concours',
  tournaments: 'Tournois',
  events: 'Événements',
  shop: 'Boutique',
  staff: 'Staff et recrutement',
  streams: 'Lives Twitch',
  fun: 'Mini-jeux',
  server: 'Structure du serveur',
};

export const TRIGGER_LIBRARY: TriggerPresentation[] = [
  {
    type: 'OnMemberJoin',
    sentence: 'Quand un membre rejoint le serveur',
    short: 'Arrivée',
    group: 'members',
    icon: 'User',
    example: 'Souhaiter la bienvenue et donner le rôle des nouveaux.',
  },
  {
    type: 'OnMemberLeave',
    sentence: 'Quand un membre quitte le serveur',
    short: 'Départ',
    group: 'members',
    icon: 'UserCross',
    example: 'Prévenir le staff dans un salon de suivi.',
  },
  {
    type: 'OnRoleAdded',
    sentence: 'Quand un rôle est donné à un membre',
    short: 'Rôle donné',
    group: 'members',
    icon: 'Shield',
    example: 'Envoyer le règlement du staff à qui reçoit le rôle Modérateur.',
  },
  {
    type: 'OnRoleRemoved',
    sentence: 'Quand un rôle est retiré à un membre',
    short: 'Rôle retiré',
    group: 'members',
    icon: 'Shield',
    example: 'Retirer les accès liés quand un rôle disparaît.',
  },
  {
    type: 'OnLevelUp',
    sentence: 'Quand un membre monte de niveau',
    short: 'Niveau',
    group: 'members',
    icon: 'Sparkles',
    example: 'Féliciter publiquement et débloquer un rôle de palier.',
  },
  {
    type: 'OnMemberBirthday',
    sentence: 'Quand c\'est l\'anniversaire d\'un membre',
    short: 'Anniversaire',
    group: 'members',
    icon: 'Gift',
    example: 'Lui écrire un message privé ou lui ouvrir un salon de fête pour la journée.',
  },
  {
    type: 'OnStarboardFeatured',
    sentence: 'Quand un message passe à la une',
    short: 'Message à la une',
    group: 'members',
    icon: 'Star',
    example: 'Féliciter l\'auteur dans le salon général, ou lui donner un rôle au dixième message à la une.',
  },
  {
    type: 'OnStarboardRemoved',
    sentence: 'Quand un message quitte la une',
    short: 'Retiré de la une',
    group: 'members',
    icon: 'Star',
    example: 'Prévenir le staff dans les journaux quand un message est retiré, avec le motif.',
  },
  {
    type: 'OnReputationGiven',
    sentence: 'Quand un membre en remercie un autre',
    short: 'Remerciement donné',
    group: 'members',
    icon: 'Heart',
    example: 'Compter les remerciements donnés et récompenser les membres les plus reconnaissants.',
  },
  {
    type: 'OnReputationReceived',
    sentence: 'Quand un membre est remercié',
    short: 'Remerciement reçu',
    group: 'members',
    icon: 'Star',
    example: 'Prévenir le membre en privé de qui l\'a remercié et pourquoi.',
  },
  {
    type: 'OnReputationMilestone',
    sentence: 'Quand un membre atteint un palier de réputation',
    short: 'Palier de réputation',
    group: 'community',
    icon: 'Heart',
    example: "Donner un rôle de membre apprécié à 50 points.",
  },
  {
    type: 'OnMemberInvited',
    sentence: 'Quand un membre arrive par une invitation',
    short: 'Invitation',
    group: 'members',
    icon: 'UserPlus',
    example: "Remercier l'auteur de l'invitation et lui donner des pièces.",
  },
  {
    type: 'OnInviteCreated',
    sentence: 'Quand un membre crée une invitation',
    short: 'Invitation créée',
    group: 'members',
    icon: 'Send',
    example: 'Noter dans les logs qui invite, vers quel salon et pour combien de temps.',
  },
  {
    type: 'OnNicknameChanged',
    sentence: "Quand le surnom d'un membre change",
    short: 'Surnom',
    group: 'members',
    icon: 'Pen',
    example: 'Écrire dans les logs l\'ancien et le nouveau surnom.',
  },
  {
    type: 'OnServerTagChanged',
    sentence: "Quand le tag de serveur d'un membre change",
    short: 'Tag serveur',
    group: 'members',
    icon: 'Tag',
    example: 'Réagir quand un membre adopte ou retire le tag du serveur (ou d\'un autre serveur).',
  },
  {
    type: 'OnMemberBoost',
    sentence: 'Quand un membre booste le serveur',
    short: 'Boost',
    group: 'members',
    icon: 'Sparkles',
    example: 'Remercier publiquement le membre et lui donner un rôle de booster.',
  },
  {
    type: 'OnMemberUnboost',
    sentence: 'Quand un membre arrête de booster le serveur',
    short: 'Fin de boost',
    group: 'members',
    icon: 'Sparkles',
    example: 'Retirer le rôle de booster et ses avantages.',
  },
  {
    type: 'OnMemberTenure',
    sentence: 'Quand un membre atteint une ancienneté',
    short: 'Ancienneté',
    group: 'members',
    icon: 'Trophy',
    example: "Donner le rôle Habitué au bout de 90 jours et fêter l'anniversaire d'arrivée.",
  },
  {
    type: 'OnMemberInactive',
    sentence: "Quand un membre n'écrit plus depuis un moment",
    short: 'Inactivité',
    group: 'members',
    icon: 'Clock',
    example: 'Relancer en privé après 30 jours de silence, ou retirer le rôle Actif.',
  },
  {
    type: 'OnMessageMilestone',
    sentence: 'Quand un membre atteint un nombre de messages',
    short: 'Palier de messages',
    group: 'members',
    icon: 'TextBubble',
    example: 'Féliciter le membre pour son millième message et lui donner un rôle.',
  },
  {
    type: 'OnMessageSend',
    sentence: 'Quand un message est envoyé',
    short: 'Message',
    group: 'messages',
    icon: 'MessageSquare',
    example: 'Réagir à un mot-clé dans un salon précis.',
  },
  {
    type: 'OnReactionAdd',
    sentence: 'Quand un membre réagit à un message',
    short: 'Réaction',
    group: 'messages',
    icon: 'Sparkles',
    example: 'Donner un rôle à qui réagit à un message précis.',
  },
  {
    type: 'OnReactionRemove',
    sentence: 'Quand un membre retire sa réaction',
    short: 'Réaction retirée',
    group: 'messages',
    icon: 'Sparkles',
    example: 'Retirer le rôle donné par la réaction.',
  },
  {
    type: 'OnReactionMilestone',
    sentence: 'Quand un message atteint un nombre de réactions',
    short: 'Palier de réactions',
    group: 'messages',
    icon: 'Star',
    example: "Épingler un message qui reçoit dix fois la même réaction.",
  },
  {
    type: 'OnButtonClick',
    sentence: 'Quand un membre clique sur un bouton',
    short: 'Bouton',
    group: 'messages',
    icon: 'Plus',
    example: 'Inscrire au tournoi qui clique sur « S\'inscrire » sous l\'annonce.',
  },
  {
    type: 'OnMessageEdit',
    sentence: 'Quand un message est modifié',
    short: 'Message modifié',
    group: 'messages',
    icon: 'Pen',
    example: 'Recopier l\'ancien et le nouveau texte dans le salon de logs.',
  },
  {
    type: 'OnMessagePinned',
    sentence: 'Quand un message est épinglé',
    short: 'Message épinglé',
    group: 'messages',
    icon: 'Pin',
    example: 'Relayer le message épinglé dans le salon des annonces importantes.',
  },
  {
    type: 'OnThreadCreated',
    sentence: 'Quand un fil ou un post de forum est créé',
    short: 'Fil créé',
    group: 'messages',
    icon: 'TextBubble',
    example: 'Poster les consignes du forum d\'entraide dans chaque nouveau post.',
  },
  {
    type: 'OnVoiceJoin',
    sentence: 'Quand un membre rejoint un salon vocal',
    short: 'Vocal rejoint',
    group: 'voice',
    icon: 'Mic',
    example: 'Annoncer l\'ouverture d\'un vocal dans le salon textuel associé.',
  },
  {
    type: 'OnVoiceLeave',
    sentence: 'Quand un membre quitte un salon vocal',
    short: 'Vocal quitté',
    group: 'voice',
    icon: 'Mic',
    example: 'Récompenser les membres restés plus de trente minutes.',
  },
  {
    type: 'OnVoiceMilestone',
    sentence: "Quand un membre atteint un nombre d'heures en vocal",
    short: 'Palier de vocal',
    group: 'voice',
    icon: 'Mic',
    example: "Donner un rôle d'habitué du vocal après dix heures passées en salon.",
  },
  {
    type: 'OnTempVoiceCreated',
    sentence: 'Quand un membre ouvre un salon vocal temporaire',
    short: 'Vocal temporaire',
    group: 'voice',
    icon: 'Mic',
    example: "Envoyer au propriétaire un rappel des commandes de son salon.",
  },
  {
    type: 'OnVoiceMove',
    sentence: 'Quand un membre change de salon vocal',
    short: 'Vocal changé',
    group: 'voice',
    icon: 'Mic',
    example: 'Accueillir le membre qui passe du salon d\'attente au salon de soutien.',
  },
  {
    type: 'OnSanctionApplied',
    sentence: 'Quand une sanction est appliquée',
    short: 'Sanction',
    group: 'moderation',
    icon: 'AlertTriangle',
    example: 'Journaliser la sanction et prévenir le membre en privé.',
  },
  {
    type: 'OnSchedule',
    sentence: 'À heure fixe',
    short: 'Planification',
    group: 'schedule',
    icon: 'Clock',
    example: 'Poster le récapitulatif du jour tous les soirs à 20h.',
  },
  {
    type: 'OnTicketCreated',
    sentence: 'Quand un ticket est ouvert',
    short: 'Ticket',
    group: 'support',
    icon: 'TextBubble',
    example: 'Poster les consignes d\'accueil dans le ticket.',
  },
  {
    type: 'OnTicketClosed',
    sentence: 'Quand un ticket est fermé',
    short: 'Ticket fermé',
    group: 'support',
    icon: 'TextBubble',
    example: 'Donner des pièces au staff qui a pris le ticket en charge.',
  },
  {
    type: 'OnTicketMessage',
    sentence: "Quand quelqu'un écrit dans un ticket",
    short: 'Message de ticket',
    group: 'support',
    icon: 'MessageSquare',
    example: "Relancer le staff quand le membre répond dans son ticket.",
  },
  {
    type: 'OnTicketClaimed',
    sentence: 'Quand un ticket est pris en charge',
    short: 'Ticket pris',
    group: 'support',
    icon: 'User',
    example: "Prévenir le membre que quelqu'un s'occupe de sa demande.",
  },
  {
    type: 'OnTicketUnclaimed',
    sentence: 'Quand un ticket est rendu par le staff',
    short: 'Ticket rendu',
    group: 'support',
    icon: 'User',
    example: "Signaler au staff qu'un ticket attend de nouveau quelqu'un.",
  },
  {
    type: 'OnTicketReopened',
    sentence: 'Quand un ticket est rouvert',
    short: 'Ticket rouvert',
    group: 'support',
    icon: 'Paper',
    example: "Prévenir le staff qui avait pris le ticket qu'il est rouvert.",
  },
  {
    type: 'OnTicketRated',
    sentence: 'Quand un membre note un ticket',
    short: 'Avis ticket',
    group: 'support',
    icon: 'Trophy',
    example: 'Prévenir les responsables dans les logs quand la note est de 2 ou moins.',
  },
  {
    type: 'OnFormSubmitted',
    sentence: 'Quand un formulaire est envoyé',
    short: 'Formulaire',
    group: 'feedback',
    icon: 'FileText',
    example: 'Recopier les réponses dans le salon du staff et donner un rôle au membre.',
  },
  {
    type: 'OnSuggestionCreated',
    sentence: 'Quand un membre publie une suggestion',
    short: 'Suggestion',
    group: 'feedback',
    icon: 'Paper',
    example: 'Réagir au message de la suggestion et prévenir le staff dans les logs.',
  },
  {
    type: 'OnSuggestionResolved',
    sentence: 'Quand le staff traite une suggestion',
    short: 'Suggestion traitée',
    group: 'feedback',
    icon: 'Paper',
    example: "Prévenir l'auteur en MP et lui donner un rôle de contributeur si elle est approuvée.",
  },
  {
    type: 'OnSuggestionThresholdReached',
    sentence: 'Quand une suggestion atteint le seuil de votes',
    short: 'Seuil de votes',
    group: 'feedback',
    icon: 'Paper',
    example: 'Prévenir le staff dans son salon pour qu\'il tranche les idées les plus soutenues.',
  },
  {
    type: 'OnBetResolved',
    sentence: 'Quand un pari est tranché',
    short: 'Pari gagné',
    group: 'community',
    icon: 'Coins',
    example: 'Féliciter le vainqueur et annoncer son gain dans le salon des clans.',
  },
  {
    type: 'OnBetRefunded',
    sentence: 'Quand un pari est annulé',
    short: 'Pari annulé',
    group: 'community',
    icon: 'Coins',
    example: 'Prévenir le salon des clans que les mises ont été rendues.',
  },
  {
    type: 'OnClanDebtOpened',
    sentence: "Quand un membre mise des points qu'il n'a pas",
    short: 'Dette ouverte',
    group: 'community',
    icon: 'AlertTriangle',
    example: 'Alerter le staff quand quelqu\'un s\'endette lourdement.',
  },
  {
    type: 'OnClanDebtCleared',
    sentence: 'Quand un membre solde sa dette de clan',
    short: 'Dette soldée',
    group: 'community',
    icon: 'Sparkles',
    example: 'Le féliciter en privé et lui rendre un rôle retiré le temps de la dette.',
  },
  {
    type: 'OnGiveawayEntry',
    sentence: 'Quand un membre participe à un concours',
    short: 'Participation',
    group: 'giveaways',
    icon: 'Gift',
    example: 'Remercier le participant en privé et lui rappeler la date du tirage.',
  },
  {
    type: 'OnGiveawayWinner',
    sentence: 'Quand un membre gagne un concours',
    short: 'Concours gagné',
    group: 'giveaways',
    icon: 'Trophy',
    example: 'Donner un rôle de gagnant pour une semaine et ouvrir un ticket pour remettre le lot.',
  },
  {
    type: 'OnGiveawayEnded',
    sentence: 'Quand un concours se termine',
    short: 'Concours terminé',
    group: 'giveaways',
    icon: 'Gift',
    example: 'Annoncer le nombre de participants dans le salon général.',
  },
  {
    type: 'OnDropClaimed',
    sentence: 'Quand un membre ramasse un drop',
    short: 'Drop ramassé',
    group: 'giveaways',
    icon: 'Gift',
    example: "Noter les gagnants de drops dans un salon de journal.",
  },
  {
    type: 'OnQuestCompleted',
    sentence: 'Quand un membre termine une quête',
    short: 'Quête terminée',
    group: 'community',
    icon: 'Trophy',
    example: 'Annoncer la réussite dans un salon et donner un rôle pour une quête précise.',
  },
  {
    type: 'OnRaidFinished',
    sentence: 'Quand un raid du jeu RPG se termine',
    short: 'Raid terminé',
    group: 'community',
    icon: 'Swords',
    example: 'Donner un rôle de vainqueur du raid de la semaine à chaque participant.',
  },
  {
    type: 'OnDungeonCleared',
    sentence: 'Quand un membre termine un donjon du jeu RPG',
    short: 'Donjon terminé',
    group: 'community',
    icon: 'Trophy',
    example: "Annoncer le premier vainqueur d'un donjon dans le salon du jeu.",
  },
  {
    type: 'OnFishCaught',
    sentence: 'Quand un membre pêche un poisson',
    short: 'Poisson pêché',
    group: 'community',
    icon: 'Star',
    example: "Annoncer les prises légendaires dans le salon du jeu.",
  },
  {
    type: 'OnTowerClimbed',
    sentence: 'Quand un membre atteint un étage de la tour',
    short: 'Étage de la tour',
    group: 'community',
    icon: 'Trophy',
    example: "Donner un rôle aux membres qui passent le dixième étage.",
  },
  {
    type: 'OnCampaignChapter',
    sentence: 'Quand un membre termine un chapitre de la campagne',
    short: 'Chapitre terminé',
    group: 'community',
    icon: 'Paper',
    example: "Féliciter le membre et lui donner un rôle quand il finit la campagne.",
  },
  {
    type: 'OnGuildBuildingBuilt',
    sentence: 'Quand une guilde construit un bâtiment',
    short: 'Bâtiment construit',
    group: 'community',
    icon: 'Plus',
    example: "Annoncer dans le salon du jeu le nouveau niveau du bâtiment.",
  },
  {
    type: 'OnArenaDuel',
    sentence: 'Quand un duel d\'arène se termine',
    short: 'Duel d\'arène',
    group: 'community',
    icon: 'Swords',
    example: "Annoncer les séries de cinq victoires d'affilée.",
  },
  {
    type: 'OnSeasonStarted',
    sentence: 'Quand une saison s\'ouvre',
    short: 'Saison ouverte',
    group: 'community',
    icon: 'Flag',
    example: 'Prévenir les membres dans le salon général et épingler le règlement de la saison.',
  },
  {
    type: 'OnTournamentStarted',
    sentence: 'Quand un tournoi est lancé',
    short: 'Tournoi lancé',
    group: 'tournaments',
    icon: 'Flag',
    example: 'Annoncer le début dans le salon général avec le lien du tableau.',
  },
  {
    type: 'OnTournamentMatchPlayed',
    sentence: 'Quand un match de tournoi est joué',
    short: 'Match joué',
    group: 'tournaments',
    icon: 'Trophy',
    example: 'Donner quelques pièces ou un peu d\'XP au vainqueur de chaque match.',
  },
  {
    type: 'OnTournamentFinished',
    sentence: 'Quand un tournoi se termine',
    short: 'Tournoi terminé',
    group: 'tournaments',
    icon: 'Trophy',
    example: 'Donner le rôle Champion au vainqueur et le féliciter dans le salon général.',
  },
  {
    type: 'OnSeasonEnded',
    sentence: 'Quand une saison se termine',
    short: 'Saison clôturée',
    group: 'community',
    icon: 'Trophy',
    example: 'Féliciter le premier en privé et ouvrir un ticket pour lui remettre un lot.',
  },
  {
    type: 'OnFunGameWon',
    sentence: 'Quand un membre gagne un mini-jeu',
    short: 'Mini-jeu gagné',
    group: 'fun',
    icon: 'Trophy',
    example: 'Donner un rôle au gagnant du nombre mystère et l\'annoncer dans le salon général.',
  },
  {
    type: 'OnCountingMilestone',
    sentence: 'Quand le comptage atteint un nombre',
    short: 'Comptage atteint',
    group: 'fun',
    icon: 'Trophy',
    example: "Féliciter le salon et donner un rôle à celui qui écrit 1000.",
  },
  {
    type: 'OnCountingBroken',
    sentence: 'Quand une erreur casse le comptage',
    short: 'Comptage cassé',
    group: 'fun',
    icon: 'AlertTriangle',
    example: "Donner un rôle de fautif pour la journée à celui qui a cassé la série.",
  },
  {
    type: 'OnConfessionPosted',
    sentence: 'Quand une confession est publiée',
    short: 'Confession',
    group: 'fun',
    icon: 'TextBubble',
    example: "Prévenir un salon qu'une nouvelle confession attend des réponses.",
  },
  {
    type: 'OnMessageDelete',
    sentence: 'Quand un message est supprimé',
    short: 'Message supprimé',
    group: 'messages',
    icon: 'Trash',
    example: 'Recopier le message supprimé dans le salon de logs.',
  },
  {
    type: 'OnAutoModTriggered',
    sentence: 'Quand l\'AutoMod sanctionne un message',
    short: 'AutoMod',
    group: 'moderation',
    icon: 'Shield',
    example: 'Ajouter une note au membre et prévenir le staff après trois alertes dans l\'heure.',
  },
  {
    type: 'OnAegisAlert',
    sentence: 'Quand AegisAI émet une alerte',
    short: 'AegisAI',
    group: 'moderation',
    icon: 'Shield',
    example: 'Noter l\'alerte sur la fiche du membre et prévenir un salon du staff au-delà d\'un score de 90.',
  },
  {
    type: 'OnVerificationPassed',
    sentence: 'Quand un membre réussit la vérification',
    short: 'Vérification',
    group: 'moderation',
    icon: 'Shield',
    example: 'Souhaiter la bienvenue au membre une fois vérifié et lui donner ses rôles de départ.',
  },
  {
    type: 'OnSanctionRevoked',
    sentence: 'Quand une sanction est levée',
    short: 'Sanction levée',
    group: 'moderation',
    icon: 'Shield',
    example: 'Journaliser le débannissement et noter la levée sur la fiche du membre.',
  },
  {
    type: 'OnMemberTimedOut',
    sentence: 'Quand un membre est exclu temporairement',
    short: 'Exclusion posée',
    group: 'moderation',
    icon: 'Clock',
    example: 'Prévenir le staff quand une exclusion est posée à la main depuis Discord.',
  },
  {
    type: 'OnChannelCreated',
    sentence: 'Quand un salon est créé',
    short: 'Salon créé',
    group: 'server',
    icon: 'MessageSquare',
    example: 'Prévenir le staff qu\'un salon vient d\'apparaître, utile contre les raids.',
  },
  {
    type: 'OnChannelHealthAlert',
    sentence: 'Quand la santé des salons signale un salon',
    short: 'Alerte de santé',
    group: 'server',
    icon: 'HeartPulse',
    example: 'Prévenir le staff dans un salon privé quand un salon est surchargé.',
  },
  {
    type: 'OnChannelDeleted',
    sentence: 'Quand un salon est supprimé',
    short: 'Salon supprimé',
    group: 'server',
    icon: 'Trash',
    example: 'Écrire dans les logs le nom du salon supprimé.',
  },
  {
    type: 'OnRoleCreated',
    sentence: 'Quand un rôle est créé',
    short: 'Rôle créé',
    group: 'server',
    icon: 'UserPlus',
    example: 'Signaler au staff tout nouveau rôle.',
  },
  {
    type: 'OnRoleDeleted',
    sentence: 'Quand un rôle est supprimé',
    short: 'Rôle supprimé',
    group: 'server',
    icon: 'UserCross',
    example: 'Écrire dans les logs le nom du rôle supprimé.',
  },
  {
    type: 'OnLotteryTicketsBought',
    sentence: 'Quand un membre prend des tickets de loterie',
    short: 'Tickets pris',
    group: 'giveaways',
    icon: 'Coins',
    example: 'Remercier le membre en privé et lui rappeler ses chances.',
  },
  {
    type: 'OnLotteryWinner',
    sentence: 'Quand un membre gagne une loterie',
    short: 'Gagnant de loterie',
    group: 'giveaways',
    icon: 'Gift',
    example: 'Donner le rôle Chanceux au gagnant et le féliciter dans le salon général.',
  },
  {
    type: 'OnStreamStarted',
    sentence: 'Quand un live Twitch commence',
    short: 'Live lancé',
    group: 'streams',
    icon: 'Mic',
    example: 'Ouvrir le salon de discussion du live et prévenir le rôle Viewers.',
  },
  {
    type: 'OnStreamEnded',
    sentence: 'Quand un live Twitch se termine',
    short: 'Live terminé',
    group: 'streams',
    icon: 'Clock',
    example: 'Fermer le salon du live et remercier les spectateurs.',
  },
  {
    type: 'OnShopPurchase',
    sentence: 'Quand un achat en boutique est livré',
    short: 'Achat livré',
    group: 'shop',
    icon: 'Coins',
    example: 'Remercier l\'acheteur et prévenir le staff pour une offre à remettre à la main.',
  },
  {
    type: 'OnHelloAssoMembership',
    sentence: 'Quand une adhésion HelloAsso est reliée à un membre',
    short: 'Adhésion HelloAsso',
    group: 'shop',
    icon: 'Coins',
    example: 'Souhaiter la bienvenue au nouvel adhérent.',
  },
  {
    type: 'OnHelloAssoDonation',
    sentence: 'Quand un don HelloAsso est relié à un membre',
    short: 'Don HelloAsso',
    group: 'shop',
    icon: 'Coins',
    example: 'Remercier le donateur en message privé.',
  },
  {
    type: 'OnHelloAssoTicket',
    sentence: 'Quand un billet HelloAsso est relié à un membre',
    short: 'Billet HelloAsso',
    group: 'shop',
    icon: 'Coins',
    example: 'Envoyer les infos pratiques de l’événement.',
  },
  {
    type: 'OnHelloAssoGoal',
    sentence: 'Quand un objectif de collecte est atteint',
    short: 'Objectif atteint',
    group: 'shop',
    icon: 'Coins',
    example: 'Annoncer la bonne nouvelle au serveur.',
  },
  {
    type: 'OnHelloAssoExpiring',
    sentence: 'Quand une adhésion HelloAsso arrive à sa fin',
    short: 'Adhésion expirante',
    group: 'shop',
    icon: 'Coins',
    example: 'Proposer au membre de renouveler.',
  },
  {
    type: 'OnHelloAssoUnknown',
    sentence: 'Quand un paiement HelloAsso n’est relié à personne',
    short: 'Paiement non reconnu',
    group: 'shop',
    icon: 'Coins',
    example: 'Prévenir le bureau pour l’associer à la main.',
  },
  {
    type: 'OnHelloAssoPayment',
    sentence: 'Quand un paiement HelloAsso est reçu',
    short: 'HelloAsso',
    group: 'shop',
    icon: 'Coins',
    example: 'Donner le rôle Adhérent et remercier le membre en message privé.',
  },
  {
    type: 'OnShopOrderRefused',
    sentence: 'Quand le staff refuse une commande',
    short: 'Commande refusée',
    group: 'shop',
    icon: 'UserCross',
    example: 'Expliquer le refus au membre en privé, avec le motif.',
  },
  {
    type: 'OnBanAppealSubmitted',
    sentence: 'Quand un appel de sanction est déposé',
    short: 'Appel déposé',
    group: 'moderation',
    icon: 'FileText',
    example: 'Prévenir les modérateurs dans le salon du staff.',
  },
  {
    type: 'OnBanAppealDecided',
    sentence: 'Quand un appel de sanction est tranché',
    short: 'Appel tranché',
    group: 'moderation',
    icon: 'Shield',
    example: 'Noter la décision dans le salon de logs, avec le motif.',
  },
  {
    type: 'OnCandidatureAccepted',
    sentence: 'Quand un candidat est recruté',
    short: 'Recrue',
    group: 'staff',
    icon: 'UserPlus',
    example: 'Présenter la recrue dans le salon du staff et lui ouvrir un fil d\'accueil.',
  },
  {
    type: 'OnCandidatureRejected',
    sentence: 'Quand une candidature est refusée',
    short: 'Candidature refusée',
    group: 'staff',
    icon: 'UserCross',
    example: 'Retirer le rôle Candidat et garder une trace dans les logs.',
  },
  {
    type: 'OnStaffAbsenceApproved',
    sentence: 'Quand une absence du staff est validée',
    short: 'Absence validée',
    group: 'staff',
    icon: 'Clock',
    example: 'Retirer le rôle de garde et prévenir l\'équipe des dates.',
  },
  {
    type: 'OnStaffAbsenceEnded',
    sentence: 'Quand une absence du staff se termine',
    short: 'Retour d\'absence',
    group: 'staff',
    icon: 'User',
    example: 'Rendre le rôle de garde et souhaiter un bon retour.',
  },
  {
    type: 'OnStaffTaskCompleted',
    sentence: 'Quand une tâche du staff est terminée',
    short: 'Tâche terminée',
    group: 'staff',
    icon: 'Flag',
    example: "Remercier la personne dans le salon du staff.",
  },
  {
    type: 'OnEventRegistered',
    sentence: 'Quand un membre s\'inscrit à un événement',
    short: 'Inscription',
    group: 'events',
    icon: 'Plus',
    example: 'Donner le rôle Participant pour ouvrir le salon de l\'événement.',
  },
  {
    type: 'OnEventPublished',
    sentence: 'Quand un événement est publié',
    short: 'Événement publié',
    group: 'events',
    icon: 'Send',
    example: 'Relayer l\'annonce dans un autre salon et prévenir le staff animation.',
  },
];

export function getTrigger(type: string): TriggerPresentation | undefined {
  return TRIGGER_LIBRARY.find((trigger) => trigger.type === type);
}

// ============================================================================
// ACTIONS
// ============================================================================

/**
 * Nature d'un champ, qui détermine le contrôle affiché.
 *
 * `richtext` est le seul champ libre : il accepte du texte et des jetons du
 * contexte. `lines` est un texte sur plusieurs lignes, sans jetons, relu par
 * le bot (boutons d'un message). Tous les autres sont des choix fermés, ce qui
 * rend une étape invalide impossible à écrire.
 */
export type FieldKind = 'richtext' | 'lines' | 'number' | 'role' | 'roles' | 'channel' | 'member' | 'message' | 'color';

export interface ActionField {
  key: string;
  label: string;
  kind: FieldKind;
  /** Texte grisé du champ, ex. « Bienvenue {member.displayName} ! » */
  placeholder?: string;
  optional?: boolean;
  /**
   * Champ rangé dans la configuration du nœud plutôt que branché sur un port.
   * Concerne les réglages purement esthétiques, comme la couleur d'un embed.
   */
  option?: boolean;
  defaultValue?: unknown;
  min?: number;
  max?: number;
}

export type ActionGroup = 'communication' | 'roles' | 'rewards' | 'variables' | 'moderation' | 'support' | 'timing';

export interface ActionPresentation {
  /** Type de nœud du catalogue moteur */
  type: string;
  label: string;
  /** Phrase à trous, les trous portant les clés des champs */
  sentence: string;
  group: ActionGroup;
  icon: string;
  fields: ActionField[];
}

export const ACTION_GROUP_LABELS: Record<ActionGroup, string> = {
  communication: 'Communiquer',
  roles: 'Rôles',
  rewards: 'Récompenser',
  variables: 'Variables',
  moderation: 'Modérer',
  support: 'Support',
  timing: 'Rythme',
};

const MEMBER_FIELD: ActionField = { key: 'member', label: 'Membre', kind: 'member' };

const BUTTONS_FIELD: ActionField = {
  key: 'buttons',
  label: 'Boutons',
  kind: 'lines',
  option: true,
  optional: true,
  placeholder: "Un par ligne : S'inscrire | inscription | Tu es inscrit !",
};

/** Nom d'une variable : rangé dans la configuration du nœud, jamais branché. */
const VARIABLE_NAME_FIELD: ActionField = { key: 'name', label: 'Nom', kind: 'richtext', option: true, placeholder: 'points' };

/** Laissé vide, la variable vaut pour tout le serveur plutôt que pour un membre. */
const VARIABLE_MEMBER_FIELD: ActionField = { ...MEMBER_FIELD, optional: true, placeholder: 'tout le serveur' };

/**
 * Bornes des actions de récompense, partagées avec l'exécuteur du bot : un
 * montant saisi hors bornes dans l'éditeur avancé est ramené dedans à
 * l'exécution plutôt que refusé.
 */
export const MAX_WORKFLOW_COINS = 1_000_000;
export const MAX_WORKFLOW_XP = 1_000_000;
/** Un an : au-delà, un rôle « temporaire » n'en est plus vraiment un. */
export const MAX_TEMPORARY_ROLE_MINUTES = 525_600;

export const ACTION_LIBRARY: ActionPresentation[] = [
  {
    type: 'SendMessage',
    label: 'Envoyer un message',
    sentence: 'Envoyer {text} dans {channel}',
    group: 'communication',
    icon: 'MessageSquare',
    fields: [
      { key: 'text', label: 'Message', kind: 'richtext', placeholder: 'Bienvenue {member.displayName} !' },
      { key: 'channel', label: 'Salon', kind: 'channel' },
      BUTTONS_FIELD,
    ],
  },
  {
    type: 'SendDM',
    label: 'Envoyer un message privé',
    sentence: 'Envoyer {text} en privé à {member}',
    group: 'communication',
    icon: 'Send',
    fields: [
      { key: 'text', label: 'Message', kind: 'richtext', placeholder: 'Salut {member.displayName} !' },
      MEMBER_FIELD,
    ],
  },
  {
    type: 'SendEmbed',
    label: 'Envoyer un encadré',
    sentence: 'Envoyer un encadré {title} - {description} dans {channel}',
    group: 'communication',
    icon: 'Paper',
    fields: [
      { key: 'title', label: 'Titre', kind: 'richtext', placeholder: 'Bienvenue !' },
      { key: 'description', label: 'Contenu', kind: 'richtext', placeholder: 'Passe lire le règlement.' },
      { key: 'channel', label: 'Salon', kind: 'channel' },
      { key: 'color', label: 'Couleur', kind: 'color', option: true, defaultValue: '#5865F2' },
      BUTTONS_FIELD,
    ],
  },
  {
    type: 'AddRole',
    label: 'Donner un rôle',
    sentence: 'Donner le rôle {role} à {member}',
    group: 'roles',
    icon: 'Shield',
    fields: [
      { key: 'role', label: 'Rôle', kind: 'role' },
      MEMBER_FIELD,
    ],
  },
  {
    type: 'RemoveRole',
    label: 'Retirer un rôle',
    sentence: 'Retirer le rôle {role} à {member}',
    group: 'roles',
    icon: 'Shield',
    fields: [
      { key: 'role', label: 'Rôle', kind: 'role' },
      MEMBER_FIELD,
    ],
  },
  {
    type: 'SetNickname',
    label: 'Changer le surnom',
    sentence: 'Renommer {member} en {nickname}',
    group: 'roles',
    icon: 'Pen',
    fields: [
      MEMBER_FIELD,
      { key: 'nickname', label: 'Surnom', kind: 'richtext', placeholder: '[Nouveau] {member.displayName}' },
    ],
  },
  {
    type: 'TimeoutMember',
    label: 'Exclure temporairement',
    sentence: 'Exclure {member} pendant {minutes} minutes pour {reason}',
    group: 'moderation',
    icon: 'AlertTriangle',
    fields: [
      MEMBER_FIELD,
      { key: 'minutes', label: 'Durée (minutes)', kind: 'number', defaultValue: 10, min: 1, max: 40_320 },
      { key: 'reason', label: 'Motif', kind: 'richtext', optional: true, placeholder: 'Règles non respectées' },
    ],
  },
  {
    type: 'KickMember',
    label: 'Expulser du serveur',
    sentence: 'Expulser {member} pour {reason}',
    group: 'moderation',
    icon: 'UserCross',
    fields: [
      MEMBER_FIELD,
      { key: 'reason', label: 'Motif', kind: 'richtext', optional: true, placeholder: 'Compte suspect' },
    ],
  },
  {
    type: 'DeleteMessage',
    label: 'Supprimer un message',
    sentence: 'Supprimer {message}',
    group: 'moderation',
    icon: 'Trash',
    fields: [
      { key: 'message', label: 'Message', kind: 'message' },
    ],
  },
  {
    type: 'AddReaction',
    label: 'Réagir à un message',
    sentence: 'Réagir à {message} avec {emoji}',
    group: 'communication',
    icon: 'Sparkles',
    fields: [
      { key: 'message', label: 'Message', kind: 'message' },
      { key: 'emoji', label: 'Émoji', kind: 'richtext', placeholder: '👍' },
    ],
  },
  {
    type: 'PinMessage',
    label: 'Épingler un message',
    sentence: 'Épingler {message}',
    group: 'communication',
    icon: 'Pin',
    fields: [
      { key: 'message', label: 'Message', kind: 'message' },
    ],
  },
  {
    type: 'LockChannel',
    label: 'Verrouiller un salon',
    sentence: 'Verrouiller {channel}',
    group: 'moderation',
    icon: 'Lock',
    fields: [{ key: 'channel', label: 'Salon', kind: 'channel' }],
  },
  {
    type: 'UnlockChannel',
    label: 'Déverrouiller un salon',
    sentence: 'Déverrouiller {channel}',
    group: 'moderation',
    icon: 'Lock',
    fields: [{ key: 'channel', label: 'Salon', kind: 'channel' }],
  },
  {
    type: 'SetSlowmode',
    label: 'Régler le mode lent',
    sentence: 'Mettre {channel} en mode lent de {seconds} secondes (0 = désactivé)',
    group: 'moderation',
    icon: 'Clock',
    fields: [
      { key: 'channel', label: 'Salon', kind: 'channel' },
      { key: 'seconds', label: 'Délai (secondes)', kind: 'number', defaultValue: 30, min: 0, max: 21_600 },
    ],
  },
  {
    type: 'CreateThread',
    label: 'Ouvrir un fil',
    sentence: 'Ouvrir un fil {name} dans {channel} sous {message}',
    group: 'communication',
    icon: 'MessageSquare',
    fields: [
      { key: 'name', label: 'Nom du fil', kind: 'richtext', placeholder: 'Discussion du jour' },
      { key: 'channel', label: 'Salon', kind: 'channel' },
      { key: 'message', label: 'Sous le message', kind: 'message', optional: true },
    ],
  },
  {
    type: 'BanMember',
    label: 'Bannir',
    sentence: 'Bannir {member} pendant {days} jours (0 = définitif) pour {reason}',
    group: 'moderation',
    icon: 'Shield',
    fields: [
      MEMBER_FIELD,
      { key: 'days', label: 'Jours', kind: 'number', optional: true, defaultValue: 0, min: 0, max: 3650 },
      { key: 'reason', label: 'Motif', kind: 'richtext', optional: true, placeholder: 'Comportement inacceptable' },
    ],
  },
  {
    type: 'CreateTicket',
    label: 'Ouvrir un ticket',
    sentence: 'Ouvrir un ticket {subject} pour {member}',
    group: 'support',
    icon: 'TextBubble',
    fields: [
      { key: 'subject', label: 'Sujet', kind: 'richtext', placeholder: 'Vérification du compte' },
      MEMBER_FIELD,
    ],
  },
  {
    type: 'ReplyToMessage',
    label: 'Répondre à un message',
    sentence: 'Répondre à {message} avec {text}',
    group: 'communication',
    icon: 'MessageSquare',
    fields: [
      { key: 'message', label: 'Message', kind: 'message' },
      { key: 'text', label: 'Réponse', kind: 'richtext', placeholder: 'Merci {member.displayName} !' },
    ],
  },
  {
    type: 'AddTemporaryRole',
    label: 'Donner un rôle temporaire',
    sentence: 'Donner {role} à {member} pendant {minutes} minutes',
    group: 'roles',
    icon: 'Clock',
    fields: [
      { key: 'role', label: 'Rôle', kind: 'role' },
      MEMBER_FIELD,
      { key: 'minutes', label: 'Durée (minutes)', kind: 'number', defaultValue: 60, min: 1, max: MAX_TEMPORARY_ROLE_MINUTES },
    ],
  },
  {
    type: 'GiveCoins',
    label: 'Donner des pièces',
    sentence: 'Donner {amount} pièces à {member}',
    group: 'rewards',
    icon: 'Coins',
    fields: [
      { key: 'amount', label: 'Montant', kind: 'number', defaultValue: 50, min: 1, max: MAX_WORKFLOW_COINS },
      MEMBER_FIELD,
    ],
  },
  {
    type: 'RemoveCoins',
    label: 'Retirer des pièces',
    sentence: 'Retirer {amount} pièces à {member}',
    group: 'rewards',
    icon: 'Coins',
    fields: [
      { key: 'amount', label: 'Montant', kind: 'number', defaultValue: 50, min: 1, max: MAX_WORKFLOW_COINS },
      MEMBER_FIELD,
    ],
  },
  {
    type: 'GiveXp',
    label: 'Donner de l\'XP',
    sentence: 'Donner {amount} XP à {member}',
    group: 'rewards',
    icon: 'Sparkles',
    fields: [
      { key: 'amount', label: 'XP', kind: 'number', defaultValue: 100, min: 1, max: MAX_WORKFLOW_XP },
      MEMBER_FIELD,
    ],
  },
  {
    type: 'AddMemberNote',
    label: 'Ajouter une note au membre',
    sentence: 'Noter {text} sur la fiche de {member}',
    group: 'moderation',
    icon: 'TextBubble',
    fields: [
      { key: 'text', label: 'Note', kind: 'richtext', placeholder: 'Averti automatiquement pour spam' },
      MEMBER_FIELD,
    ],
  },
  {
    type: 'KeepMessage',
    label: 'Tenir un message à jour',
    sentence: 'Tenir à jour {text} dans {channel}',
    group: 'communication',
    icon: 'Edit',
    fields: [
      { key: 'text', label: 'Message', kind: 'richtext', placeholder: 'Nous sommes {guild.memberCount} sur le serveur !' },
      { key: 'channel', label: 'Salon', kind: 'channel' },
    ],
  },
  {
    type: 'SendLogMessage',
    label: 'Écrire dans les logs',
    sentence: 'Écrire {text} dans le salon de logs',
    group: 'moderation',
    icon: 'FileText',
    fields: [
      { key: 'text', label: 'Message', kind: 'richtext', placeholder: '{member.tag} a ouvert un ticket' },
    ],
  },
  {
    type: 'AddToVariable',
    label: 'Ajouter à une variable',
    sentence: 'Ajouter {amount} à la variable {name} de {member}',
    group: 'variables',
    icon: 'Plus',
    fields: [
      { key: 'amount', label: 'Nombre', kind: 'number', defaultValue: 1 },
      VARIABLE_NAME_FIELD,
      VARIABLE_MEMBER_FIELD,
    ],
  },
  {
    type: 'SetVariable',
    label: 'Définir une variable',
    sentence: 'Mettre la variable {name} de {member} à {amount}',
    group: 'variables',
    icon: 'Edit',
    fields: [
      VARIABLE_NAME_FIELD,
      VARIABLE_MEMBER_FIELD,
      { key: 'amount', label: 'Valeur', kind: 'number', defaultValue: 0 },
    ],
  },
];

export function getAction(type: string): ActionPresentation | undefined {
  return ACTION_LIBRARY.find((action) => action.type === type);
}

/**
 * Actions proposables pour un déclencheur donné.
 *
 * Une action réclamant un membre n'a aucun sens si le déclencheur n'en fournit
 * pas : plutôt que de la laisser choisir puis échouer à la validation, on ne la
 * propose pas. C'est le principal garde-fou de l'éditeur simple.
 */
/**
 * Entités qu'aucun choix fixe ne peut fournir : elles viennent forcément du
 * déclencheur. Un rôle ou un salon, eux, se prennent dans une liste du serveur,
 * donc une action qui n'en demande que cela reste toujours réalisable.
 */
const CONTEXT_ONLY_FIELDS: Partial<Record<FieldKind, PortDataType>> = {
  member: 'Member',
  message: 'Message',
};

export function availableActions(triggerType: string): ActionPresentation[] {
  const roots = new Set(
    contextTokens(triggerType).filter((token) => token.root).map((token) => token.type),
  );

  return ACTION_LIBRARY.filter((action) => action.fields.every((field) => {
    const needed = CONTEXT_ONLY_FIELDS[field.kind];
    return field.optional || !needed || roots.has(needed);
  }));
}

// ============================================================================
// CONDITIONS
// ============================================================================

export interface ConditionOperator {
  value: string;
  label: string;
}

/** Comparaisons numériques, formulées sans symbole mathématique. */
export const NUMBER_OPERATORS: ConditionOperator[] = [
  { value: 'lt', label: 'moins de' },
  { value: 'lte', label: 'au plus' },
  { value: 'gt', label: 'plus de' },
  { value: 'gte', label: 'au moins' },
  { value: 'eq', label: 'exactement' },
  { value: 'neq', label: 'autre chose que' },
];

/**
 * Traduction d'une condition en nœud booléen.
 *
 * `inputs` mélange volontairement chemins de contexte et valeur saisie : les
 * deux sont des `ValueRef`, donc la compilation les traite de la même façon et
 * une condition n'a aucun code de câblage qui lui soit propre.
 */
export type ConditionShape =
  | { node: string; inputs: Record<string, ValueRef>; config?: Record<string, unknown> }
  /** La condition est déjà un booléen du contexte : aucun nœud à insérer. */
  | { direct: ValueRef };

export type ConditionGroup = 'member' | 'message' | 'channel' | 'guild' | 'context';

export interface ConditionPresentation {
  key: string;
  /** Phrase à trous : `{operator}`, `{value}` et `{name}` (nom de variable) sont les seuls trous possibles */
  sentence: string;
  /** Même phrase à la forme négative, pour ne jamais afficher « non (… ) » */
  negativeSentence: string;
  group: ConditionGroup;
  /** Chemins de contexte nécessaires ; la condition est masquée s'ils manquent */
  requires: string[];
  /** Nature de la valeur à saisir, absente pour une condition sans valeur */
  valueKind?: FieldKind;
  operators?: ConditionOperator[];
  defaultOperator?: string;
  /**
   * Condition remplacée : plus proposée, mais gardée pour relire les workflows
   * qui l'utilisent déjà. La retirer les ferait basculer en éditeur avancé.
   */
  legacy?: boolean;
  build: (test: ConditionTest) => ConditionShape;
}

/** Valeur saisie par l'utilisateur, avec repli sur un texte vide. */
function userValue(test: ConditionTest): ValueRef {
  return test.value ?? { from: 'text', template: '' };
}

const ctx = (path: string): ValueRef => ({ from: 'context', path });

/**
 * Texte saisi ramené à la forme d'une clé de bouton, comme à l'envoi :
 * « S'inscrire » retrouve « s-inscrire ». Un texte à jetons est laissé tel
 * quel, sa valeur n'étant connue qu'à l'exécution.
 */
function asButtonKey(value: ValueRef): ValueRef {
  if (value.from !== 'text' || value.template.includes('{')) return value;
  return { from: 'text', template: normalizeButtonKey(value.template) };
}

/** Condition portée par un booléen du contexte. */
function flag(key: string, path: string, sentence: string, negativeSentence: string, group: ConditionGroup = 'member'): ConditionPresentation {
  return { key, group, sentence, negativeSentence, requires: [path], build: () => ({ direct: ctx(path) }) };
}

/** Condition comparant un nombre du contexte à la valeur saisie. */
function numeric(key: string, path: string, sentence: string, negativeSentence: string, group: ConditionGroup = 'member'): ConditionPresentation {
  return {
    key, group, sentence, negativeSentence, requires: [path],
    valueKind: 'number', operators: NUMBER_OPERATORS, defaultOperator: 'gte',
    build: (test) => ({ node: 'Compare', inputs: { a: ctx(path), b: userValue(test) }, config: { operator: test.operator ?? 'gte' } }),
  };
}

/** Condition sur un texte du contexte : égalité ou inclusion, sans tenir compte de la casse. */
function textual(key: string, group: ConditionGroup, path: string, node: 'TextEquals' | 'TextContains', sentence: string, negativeSentence: string): ConditionPresentation {
  return {
    key, group, sentence, negativeSentence, requires: [path], valueKind: 'richtext',
    build: (test) => {
      const [left, right] = node === 'TextEquals' ? ['a', 'b'] : ['text', 'search'];
      return { node, inputs: { [left]: ctx(path), [right]: userValue(test) } };
    },
  };
}

export const CONDITION_LIBRARY: ConditionPresentation[] = [
  {
    key: 'member.hasRole',
    sentence: 'le membre a le rôle {value}',
    negativeSentence: 'le membre n\'a pas le rôle {value}',
    group: 'member',
    requires: ['member'],
    valueKind: 'role',
    build: (test) => ({ node: 'HasRole', inputs: { member: ctx('member'), role: userValue(test) } }),
  },
  flag('member.hasServerTag', 'member.hasServerTag',
    'le membre porte le tag du serveur', 'le membre ne porte pas le tag du serveur'),
  textual('member.serverTag', 'member', 'member.serverTag', 'TextEquals',
    'le tag affiché par le membre est {value}', 'le tag affiché par le membre n\'est pas {value}'),
  flag('member.isBooster', 'member.isBooster',
    'le membre booste le serveur', 'le membre ne booste pas le serveur'),
  flag('member.isAdmin', 'member.isAdmin',
    'le membre est administrateur', 'le membre n\'est pas administrateur'),
  numeric('member.roleCount', 'member.roleCount',
    'le membre a {operator} {value} rôles', 'le membre n\'a pas {operator} {value} rôles'),
  numeric('member.level', 'member.level',
    'le niveau du membre est {operator} {value}', 'le niveau du membre n\'est pas {operator} {value}'),
  textual('member.nameContains', 'member', 'member.displayName', 'TextContains',
    'le pseudo du membre contient {value}', 'le pseudo du membre ne contient pas {value}'),
  textual('member.usernameContains', 'member', 'member.tag', 'TextContains',
    'le nom d\'utilisateur contient {value}', 'le nom d\'utilisateur ne contient pas {value}'),
  {
    key: 'member.hasAnyRole',
    sentence: 'le membre a au moins un des rôles {value}',
    negativeSentence: 'le membre n\'a aucun des rôles {value}',
    group: 'member',
    requires: ['member'],
    // Valeur : identifiants de rôles séparés par des virgules, dans un texte.
    valueKind: 'roles',
    build: (test) => ({ node: 'HasAnyRole', inputs: { member: ctx('member'), roles: userValue(test) } }),
  },
  {
    key: 'member.accountAge',
    sentence: 'le compte du membre a {operator} {value} jours',
    negativeSentence: 'le compte du membre n\'a pas {operator} {value} jours',
    group: 'member',
    requires: ['member.accountAgeDays'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'lt',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('member.accountAgeDays'), b: userValue(test) },
      config: { operator: test.operator ?? 'lt' },
    }),
  },
  {
    key: 'member.riskScore',
    sentence: 'le score de risque du membre est {operator} {value}',
    negativeSentence: "le score de risque du membre n'est pas {operator} {value}",
    group: 'member',
    requires: ['member.riskScore'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'gt',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('member.riskScore'), b: userValue(test) },
      config: { operator: test.operator ?? 'gt' },
    }),
  },
  {
    key: 'member.hasAvatar',
    sentence: 'le membre a une photo de profil',
    negativeSentence: "le membre n'a pas de photo de profil",
    group: 'member',
    requires: ['member.hasAvatar'],
    build: () => ({ direct: ctx('member.hasAvatar') }),
  },
  {
    key: 'member.tenure',
    sentence: 'le membre est sur le serveur depuis {operator} {value} jours',
    negativeSentence: 'le membre n\'est pas sur le serveur depuis {operator} {value} jours',
    group: 'member',
    requires: ['member.joinedDaysAgo'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'gte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('member.joinedDaysAgo'), b: userValue(test) },
      config: { operator: test.operator ?? 'gte' },
    }),
  },
  {
    key: 'member.runsToday',
    sentence: 'le membre a déclenché cette automatisation {operator} {value} fois aujourd\'hui (celle-ci comprise)',
    negativeSentence: 'le membre n\'a pas déclenché cette automatisation {operator} {value} fois aujourd\'hui (celle-ci comprise)',
    group: 'member',
    requires: ['run.memberToday'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'lte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('run.memberToday'), b: userValue(test) },
      config: { operator: test.operator ?? 'lte' },
    }),
  },
  {
    key: 'member.runsThisHour',
    sentence: 'le membre a déclenché cette automatisation {operator} {value} fois cette heure-ci (celle-ci comprise)',
    negativeSentence: 'le membre n\'a pas déclenché cette automatisation {operator} {value} fois cette heure-ci (celle-ci comprise)',
    group: 'member',
    requires: ['run.memberThisHour'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'lte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('run.memberThisHour'), b: userValue(test) },
      config: { operator: test.operator ?? 'lte' },
    }),
  },
  {
    key: 'member.isBot',
    sentence: 'le membre est un bot',
    negativeSentence: 'le membre n\'est pas un bot',
    group: 'member',
    requires: ['member.isBot'],
    build: () => ({ direct: ctx('member.isBot') }),
  },
  {
    key: 'message.contains',
    sentence: 'le message contient {value}',
    negativeSentence: 'le message ne contient pas {value}',
    group: 'message',
    requires: ['message.content'],
    valueKind: 'richtext',
    build: (test) => ({
      node: 'TextContains',
      inputs: { text: ctx('message.content'), search: userValue(test) },
    }),
  },
  {
    // Un mot-clé envoyé seul (« !regles ») : « contient » répondrait aussi
    // quand il apparaît au milieu d'une phrase.
    key: 'message.is',
    sentence: 'le message est exactement {value}',
    negativeSentence: 'le message n\'est pas exactement {value}',
    group: 'message',
    requires: ['message.content'],
    valueKind: 'richtext',
    build: (test) => ({ node: 'TextEquals', inputs: { a: ctx('message.content'), b: userValue(test) } }),
  },
  {
    key: 'message.length',
    sentence: 'le message fait {operator} {value} caractères',
    negativeSentence: 'le message ne fait pas {operator} {value} caractères',
    group: 'message',
    requires: ['message.length'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'gt',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('message.length'), b: userValue(test) },
      config: { operator: test.operator ?? 'gt' },
    }),
  },
  {
    key: 'message.startsWith',
    sentence: 'le message commence par {value}',
    negativeSentence: 'le message ne commence pas par {value}',
    group: 'message',
    requires: ['message.content'],
    valueKind: 'richtext',
    build: (test) => ({ node: 'TextStartsWith', inputs: { text: ctx('message.content'), search: userValue(test) } }),
  },
  flag('message.hasLink', 'message.hasLink',
    'le message contient un lien', 'le message ne contient pas de lien', 'message'),
  flag('message.hasAttachment', 'message.hasAttachment',
    'le message a une pièce jointe', 'le message n\'a pas de pièce jointe', 'message'),
  flag('message.hasMention', 'message.hasMention',
    'le message contient une mention', 'le message ne contient pas de mention', 'message'),
  {
    key: 'channel.is',
    sentence: 'le salon est {value}',
    negativeSentence: 'le salon n\'est pas {value}',
    group: 'channel',
    requires: ['channel'],
    valueKind: 'channel',
    build: (test) => ({ node: 'ChannelEquals', inputs: { a: ctx('channel'), b: userValue(test) } }),
  },
  textual('channel.nameContains', 'channel', 'channel.name', 'TextContains',
    'le nom du salon contient {value}', 'le nom du salon ne contient pas {value}'),
  textual('channel.category', 'channel', 'channel.categoryName', 'TextEquals',
    'la catégorie du salon s\'appelle {value}', 'la catégorie du salon ne s\'appelle pas {value}'),
  {
    key: 'emoji.is',
    sentence: 'l\'émoji est {value}',
    negativeSentence: 'l\'émoji n\'est pas {value}',
    group: 'context',
    requires: ['emoji'],
    valueKind: 'richtext',
    build: (test) => ({ node: 'TextEquals', inputs: { a: ctx('emoji'), b: userValue(test) } }),
  },
  {
    key: 'button.is',
    sentence: 'la clé du bouton est {value}',
    negativeSentence: 'la clé du bouton n\'est pas {value}',
    group: 'context',
    requires: ['button'],
    valueKind: 'richtext',
    build: (test) => ({ node: 'TextEquals', inputs: { a: ctx('button'), b: asButtonKey(userValue(test)) } }),
  },
  {
    key: 'sanction.is',
    sentence: 'la sanction est de type {value}',
    negativeSentence: 'la sanction n\'est pas de type {value}',
    group: 'context',
    requires: ['type'],
    valueKind: 'richtext',
    legacy: true,
    build: (test) => ({ node: 'TextEquals', inputs: { a: ctx('type'), b: userValue(test) } }),
  },
  {
    key: 'sanction.isWarn',
    sentence: 'la sanction est un avertissement',
    negativeSentence: 'la sanction n\'est pas un avertissement',
    group: 'context',
    requires: ['isWarn'],
    build: () => ({ direct: ctx('isWarn') }),
  },
  {
    key: 'sanction.isTimeout',
    sentence: 'la sanction est une exclusion temporaire',
    negativeSentence: 'la sanction n\'est pas une exclusion temporaire',
    group: 'context',
    requires: ['isTimeout'],
    build: () => ({ direct: ctx('isTimeout') }),
  },
  {
    key: 'sanction.isKick',
    sentence: 'la sanction est une expulsion',
    negativeSentence: 'la sanction n\'est pas une expulsion',
    group: 'context',
    requires: ['isKick'],
    build: () => ({ direct: ctx('isKick') }),
  },
  {
    key: 'sanction.isBan',
    sentence: 'la sanction est un bannissement',
    negativeSentence: 'la sanction n\'est pas un bannissement',
    group: 'context',
    requires: ['isBan'],
    build: () => ({ direct: ctx('isBan') }),
  },
  {
    key: 'sanction.isSoftban',
    sentence: 'la sanction est un softban',
    negativeSentence: 'la sanction n\'est pas un softban',
    group: 'context',
    requires: ['isSoftban'],
    build: () => ({ direct: ctx('isSoftban') }),
  },
  {
    key: 'aegis.isToxic',
    sentence: 'l\'alerte porte sur des propos toxiques',
    negativeSentence: 'l\'alerte ne porte pas sur des propos toxiques',
    group: 'context',
    requires: ['isToxic'],
    build: () => ({ direct: ctx('isToxic') }),
  },
  {
    key: 'aegis.isHarassment',
    sentence: 'l\'alerte porte sur du harcèlement',
    negativeSentence: 'l\'alerte ne porte pas sur du harcèlement',
    group: 'context',
    requires: ['isHarassment'],
    build: () => ({ direct: ctx('isHarassment') }),
  },
  {
    key: 'aegis.isConflict',
    sentence: 'l\'alerte porte sur une escalade de conflit',
    negativeSentence: 'l\'alerte ne porte pas sur une escalade de conflit',
    group: 'context',
    requires: ['isConflict'],
    build: () => ({ direct: ctx('isConflict') }),
  },
  {
    key: 'aegis.isDistress',
    sentence: 'l\'alerte porte sur une détresse',
    negativeSentence: 'l\'alerte ne porte pas sur une détresse',
    group: 'context',
    requires: ['isDistress'],
    build: () => ({ direct: ctx('isDistress') }),
  },
  {
    key: 'aegis.isAutomatic',
    sentence: 'AegisAI a traité l\'alerte seul',
    negativeSentence: 'l\'alerte attend le staff',
    group: 'context',
    requires: ['isAutomatic'],
    build: () => ({ direct: ctx('isAutomatic') }),
  },
  {
    key: 'aegis.score',
    sentence: 'le score AegisAI est {operator} {value}',
    negativeSentence: 'le score AegisAI n\'est pas {operator} {value}',
    group: 'context',
    requires: ['score', 'isToxic'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'gte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('score'), b: userValue(test) },
      config: { operator: test.operator ?? 'gte' },
    }),
  },
  {
    key: 'verification.isCaptcha',
    sentence: 'la vérification s\'est faite par captcha',
    negativeSentence: 'la vérification ne s\'est pas faite par captcha',
    group: 'context',
    requires: ['isCaptcha'],
    build: () => ({ direct: ctx('isCaptcha') }),
  },
  {
    key: 'sanction.isUnban',
    sentence: 'la levée est un débannissement',
    negativeSentence: 'la levée n\'est pas un débannissement',
    group: 'context',
    requires: ['isUnban'],
    build: () => ({ direct: ctx('isUnban') }),
  },
  {
    key: 'sanction.isUntimeout',
    sentence: 'la levée est un retrait d\'exclusion temporaire',
    negativeSentence: 'la levée n\'est pas un retrait d\'exclusion temporaire',
    group: 'context',
    requires: ['isUntimeout'],
    build: () => ({ direct: ctx('isUntimeout') }),
  },
  textual('quest.is', 'context', 'quest', 'TextEquals',
    'la quête est {value}', 'la quête n\'est pas {value}'),
  {
    key: 'form.is',
    sentence: 'le formulaire est {value}',
    negativeSentence: 'le formulaire n\'est pas {value}',
    group: 'context',
    requires: ['formName'],
    valueKind: 'richtext',
    build: (test) => ({ node: 'TextEquals', inputs: { a: ctx('formName'), b: userValue(test) } }),
  },
  {
    key: 'form.answersContain',
    sentence: 'les réponses contiennent {value}',
    negativeSentence: 'les réponses ne contiennent pas {value}',
    group: 'context',
    requires: ['answers'],
    valueKind: 'richtext',
    build: (test) => ({ node: 'TextContains', inputs: { text: ctx('answers'), search: userValue(test) } }),
  },
  {
    key: 'suggestion.isApproved',
    sentence: 'la suggestion est approuvée',
    negativeSentence: 'la suggestion n\'est pas approuvée',
    group: 'context',
    requires: ['isApproved'],
    build: () => ({ direct: ctx('isApproved') }),
  },
  {
    key: 'suggestion.isInProgress',
    sentence: 'la suggestion est en cours',
    negativeSentence: 'la suggestion n\'est pas en cours',
    group: 'context',
    requires: ['isInProgress'],
    build: () => ({ direct: ctx('isInProgress') }),
  },
  {
    key: 'suggestion.isRejected',
    sentence: 'la suggestion est refusée',
    negativeSentence: 'la suggestion n\'est pas refusée',
    group: 'context',
    requires: ['isRejected'],
    build: () => ({ direct: ctx('isRejected') }),
  },
  {
    key: 'suggestion.isImplemented',
    sentence: 'la suggestion est implémentée',
    negativeSentence: 'la suggestion n\'est pas implémentée',
    group: 'context',
    requires: ['isImplemented'],
    build: () => ({ direct: ctx('isImplemented') }),
  },
  {
    key: 'ticket.rating',
    sentence: 'la note est {operator} {value}',
    negativeSentence: 'la note n\'est pas {operator} {value}',
    group: 'context',
    requires: ['rating'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'lte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('rating'), b: userValue(test) },
      config: { operator: test.operator ?? 'lte' },
    }),
  },
  {
    key: 'reputation.points',
    sentence: 'la réputation du membre remercié est {operator} {value}',
    negativeSentence: 'la réputation du membre remercié n\'est pas {operator} {value}',
    group: 'context',
    requires: ['reputation'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'gte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('reputation'), b: userValue(test) },
      config: { operator: test.operator ?? 'gte' },
    }),
  },
  {
    key: 'ticket.type',
    sentence: 'le type de ticket est {value}',
    negativeSentence: 'le type de ticket n\'est pas {value}',
    group: 'context',
    requires: ['ticketType'],
    valueKind: 'richtext',
    build: (test) => ({ node: 'TextEquals', inputs: { a: ctx('ticketType'), b: userValue(test) } }),
  },
  {
    key: 'invite.code',
    sentence: 'le code d\'invitation est {value}',
    negativeSentence: 'le code d\'invitation n\'est pas {value}',
    group: 'context',
    requires: ['inviteCode'],
    valueKind: 'richtext',
    build: (test) => ({ node: 'TextEquals', inputs: { a: ctx('inviteCode'), b: userValue(test) } }),
  },
  {
    key: 'fun.isGuessNumber',
    sentence: 'le jeu est le nombre mystère',
    negativeSentence: 'le jeu n\'est pas le nombre mystère',
    group: 'context',
    requires: ['isGuessNumber'],
    build: () => ({ direct: ctx('isGuessNumber') }),
  },
  {
    key: 'fun.isEmojiRiddle',
    sentence: 'le jeu est le rébus emoji',
    negativeSentence: 'le jeu n\'est pas le rébus emoji',
    group: 'context',
    requires: ['isEmojiRiddle'],
    build: () => ({ direct: ctx('isEmojiRiddle') }),
  },
  {
    key: 'guild.memberCount',
    sentence: 'le serveur compte {operator} {value} membres',
    negativeSentence: 'le serveur ne compte pas {operator} {value} membres',
    group: 'guild',
    requires: ['guild.memberCount'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'gte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: ctx('guild.memberCount'), b: userValue(test) },
      config: { operator: test.operator ?? 'gte' },
    }),
  },
  numeric('guild.hour', 'guild.hour',
    'l\'heure est {operator} {value} h', 'l\'heure n\'est pas {operator} {value} h', 'guild'),
  textual('guild.weekday', 'guild', 'guild.weekday', 'TextEquals',
    'le jour est {value}', 'le jour n\'est pas {value}'),
  flag('guild.isWeekend', 'guild.isWeekend',
    'c\'est le week-end', 'ce n\'est pas le week-end', 'guild'),
  {
    key: 'variable.member',
    sentence: 'la variable {name} du membre vaut {operator} {value}',
    negativeSentence: 'la variable {name} du membre ne vaut pas {operator} {value}',
    group: 'member',
    requires: ['member'],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'gte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: { from: 'variable', name: test.name ?? '', scope: 'member' }, b: userValue(test) },
      config: { operator: test.operator ?? 'gte' },
    }),
  },
  {
    key: 'variable.server',
    sentence: 'la variable {name} du serveur vaut {operator} {value}',
    negativeSentence: 'la variable {name} du serveur ne vaut pas {operator} {value}',
    group: 'guild',
    requires: [],
    valueKind: 'number',
    operators: NUMBER_OPERATORS,
    defaultOperator: 'gte',
    build: (test) => ({
      node: 'Compare',
      inputs: { a: { from: 'variable', name: test.name ?? '', scope: 'server' }, b: userValue(test) },
      config: { operator: test.operator ?? 'gte' },
    }),
  },
];

export function getCondition(key: string): ConditionPresentation | undefined {
  return CONDITION_LIBRARY.find((condition) => condition.key === key);
}

/** Conditions formulables avec le contexte d'un déclencheur donné. */
export function availableConditions(triggerType: string): ConditionPresentation[] {
  const paths = new Set(contextTokens(triggerType).map((token) => token.path));
  return CONDITION_LIBRARY.filter(
    (condition) => !condition.legacy && condition.requires.every((path) => paths.has(path)),
  );
}
