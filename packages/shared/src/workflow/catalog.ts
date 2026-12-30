import type { ConfigFieldDef, NodeDef, PortDataType, PortDef, TextSlot, WorkflowGraph, WorkflowNode } from './types.js';

/**
 * Catalogue des nœuds disponibles.
 *
 * Source de vérité unique : l'éditeur en déduit la palette et la forme des
 * blocs, le moteur en déduit les ports à évaluer. Ajouter un nœud ici sans
 * écrire son exécuteur côté bot le fera échouer à la validation.
 */

/**
 * Nom affiché des mini-jeux gagnables, exposé par le port « Jeu » du
 * déclencheur. Les clés sont celles de l'événement `fun:game-won`.
 */
export const FUN_GAME_LABELS: Record<string, string> = {
  guess_number: 'Nombre mystère',
  emoji_riddle: 'Rébus emoji',
};

/** Libellé des raretés de poisson, exposé par le port « Rareté » de « Poisson pêché ». */
export const FISH_RARITY_LABELS: Record<string, string> = {
  COMMON: 'Commun',
  UNCOMMON: 'Peu commun',
  RARE: 'Rare',
  EPIC: 'Épique',
  LEGENDARY: 'Légendaire',
};

/** Libellé des priorités d'une tâche du staff, exposé par « Tâche du staff terminée ». */
export const TASK_PRIORITY_LABELS: Record<string, string> = {
  LOW: 'Basse',
  MEDIUM: 'Moyenne',
  HIGH: 'Haute',
};

/** Libellé des récompenses de drop, exposé par le port « Récompense » de « Drop ramassé ». */
export const DROP_REWARD_LABELS: Record<string, string> = {
  XP: 'XP',
  RPG_XP: 'XP de jeu',
  COINS: 'Pièces',
  RPG_ITEM: 'Objet du jeu',
  CLAN_POINTS: 'Points de clan',
};

/**
 * Libellé de l'état d'un salon signalé par la santé des salons, exposé par le
 * port « État » du déclencheur. Les clés sont celles de `channel:health-alert`.
 */
export const CHANNEL_HEALTH_STATUS_LABELS: Record<string, string> = {
  OVERLOADED: 'Surchargé',
  UNDERUSED: 'Peu utilisé',
  DEAD: 'Inactif',
};

/**
 * Libellé affiché des types de sanction, exposé par le port « Type » des
 * déclencheurs de sanction. Les clés sont celles des événements
 * `sanction:applied` et `sanction:revoked`.
 */
export const SANCTION_TYPE_LABELS: Record<string, string> = {
  WARN: 'Avertissement',
  TIMEOUT: 'Exclusion temporaire',
  KICK: 'Expulsion',
  TEMP_BAN: 'Bannissement temporaire',
  BAN: 'Bannissement',
  SOFTBAN: 'Softban',
  JAIL: 'Quarantaine (Jail)',
  UNBAN: 'Débannissement',
  UNJAIL: 'Levée de quarantaine',
  UNTIMEOUT: "Retrait d'exclusion temporaire",
};

/**
 * Libellé affiché des décisions sur une suggestion, exposé par le port
 * « Décision ». Les clés sont celles de l'événement `suggestion:resolved`.
 */
export const SUGGESTION_STATUS_LABELS: Record<string, string> = {
  PENDING: 'En attente',
  APPROVED: 'Approuvée',
  IN_PROGRESS: 'En cours',
  REJECTED: 'Refusée',
  IMPLEMENTED: 'Implémentée',
};

/**
 * Libellé affiché du motif de retrait d'un message à la une, exposé par le port
 * « Motif ». Les clés sont celles de l'événement `starboard:removed`.
 */
export const STARBOARD_REMOVAL_LABELS: Record<string, string> = {
  BELOW_THRESHOLD: 'Score repassé sous le seuil',
  STAFF: 'Retiré par le staff',
  GUARD: 'Garde-fou (auteur exclu, salon NSFW)',
  SOURCE_DELETED: "Message d'origine supprimé",
};

/**
 * Libellé affiché de la décision d'un appel de sanction, exposé par le port
 * « Décision ». Les clés sont celles de l'événement `ban-appeal:decided`.
 */
export const BAN_APPEAL_DECISION_LABELS: Record<string, string> = {
  ACCEPTED: 'Accepté',
  DENIED: 'Refusé',
  DENIED_PERMANENT: 'Refusé définitivement',
};

const EXEC_IN: PortDef = { id: 'exec', label: '', type: 'Exec' };
const EXEC_OUT: PortDef = { id: 'next', label: '', type: 'Exec' };

/** Éléments optionnels d'un embed (images en https), communs au salon et au MP. */
const EMBED_EXTRA_INPUTS: PortDef[] = [
  { id: 'thumbnail', label: 'Vignette (URL https)', type: 'String', optional: true },
  { id: 'image', label: 'Grande image (URL https)', type: 'String', optional: true },
  { id: 'footer', label: 'Pied de page', type: 'String', optional: true },
  { id: 'footerIcon', label: 'Icône du pied de page (URL https)', type: 'String', optional: true },
];

// ============================================================================
// DÉCLENCHEURS - sans entrée d'exécution, ils démarrent le graphe
// ============================================================================

/** Réglage du déclencheur qui restreint les salons écoutés. */
export const TRIGGER_CHANNEL_FILTER_KEY = 'channelIds';

/**
 * Filtre de salons des déclencheurs fréquents. Appliqué par le bot avant de
 * lancer quoi que ce soit : filtrer par une condition revenait à exécuter et
 * enregistrer l'automatisation pour chaque message du serveur, puis à
 * l'arrêter à la première étape.
 */
const CHANNEL_FILTER_FIELD: ConfigFieldDef = {
  key: TRIGGER_CHANNEL_FILTER_KEY,
  label: 'Salons concernés',
  type: 'channels',
  placeholder: 'Tous les salons',
};

/** Réglage du déclencheur qui restreint les rôles écoutés. */
export const TRIGGER_ROLE_FILTER_KEY = 'roleIds';

/**
 * Filtre de rôles des déclencheurs « Rôle attribué » et « Rôle retiré ».
 * Appliqué par le bot avant de lancer quoi que ce soit, comme le filtre de
 * salons. Une condition sur le rôle ne suffit pas : elle s'évalue après le
 * comptage de la limite par membre, et un autre rôle donné en même temps
 * consommerait la limite à la place du rôle visé.
 */
const ROLE_FILTER_FIELD: ConfigFieldDef = {
  key: TRIGGER_ROLE_FILTER_KEY,
  label: 'Rôles concernés',
  type: 'roles',
  placeholder: 'Tous les rôles',
};

/** Réglages des déclencheurs de réaction qui restreignent les messages et émojis écoutés. */
export const TRIGGER_MESSAGE_FILTER_KEY = 'messages';
export const TRIGGER_EMOJI_FILTER_KEY = 'emojis';

/**
 * Portée d'un délai de récupération : le membre, le salon ou le serveur du
 * déclencheur. Lue sur ses sorties, la portée ne demande aucun fil.
 */
export const COOLDOWN_SCOPES = ['member', 'channel', 'guild'] as const;
export type CooldownScope = (typeof COOLDOWN_SCOPES)[number];

export const COOLDOWN_SCOPE_LABELS: Record<CooldownScope, string> = {
  member: 'chaque membre',
  channel: 'chaque salon',
  guild: 'tout le serveur',
};

/** Un an : au-delà, un délai de récupération n'en est plus un. */
export const MAX_COOLDOWN_SECONDS = 31_536_000;

/** Dix ans : au-delà, aucun membre n'atteindra le seuil. */
export const MAX_MEMBER_DAYS = 3650;

/**
 * Palier des déclencheurs « N messages » et « N heures de vocal ». Le bot
 * publie l'avant et l'après de chaque cumul ; le workflow part quand le palier
 * tombe entre les deux, donc une seule fois par membre.
 */
export const TRIGGER_THRESHOLD_KEY = 'threshold';

/**
 * Déclencheurs qui ne viennent pas d'un événement : un balayage périodique
 * cherche les membres dont le seuil est tombé (cf. `memberDays.ts` du bot).
 * La valeur nomme la date de référence comptée.
 */
export const MEMBER_DAYS_TRIGGERS = {
  OnMemberTenure: 'joined',
  OnMemberInactive: 'lastMessage',
} as const satisfies Record<string, 'joined' | 'lastMessage'>;

export type MemberDaysTrigger = keyof typeof MEMBER_DAYS_TRIGGERS;

export function isMemberDaysTrigger(type: string): type is MemberDaysTrigger {
  return Object.hasOwn(MEMBER_DAYS_TRIGGERS, type);
}

export function isCooldownScope(value: unknown): value is CooldownScope {
  return typeof value === 'string' && (COOLDOWN_SCOPES as readonly string[]).includes(value);
}

/** Nombre maximal de caractères d'un nom de variable. */
export const MAX_VARIABLE_NAME_LENGTH = 50;

/** Nom de variable tel qu'il est rangé : sans espaces autour, en minuscules. */
export function normalizeVariableName(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase().slice(0, MAX_VARIABLE_NAME_LENGTH) : '';
}

/**
 * Filtres des déclencheurs de réaction, appliqués par le bot avant de lancer
 * quoi que ce soit, comme le filtre de salons : un rôle-réaction posé sur un
 * seul message s'exécutait sinon, et s'enregistrait, à chaque réaction du
 * serveur. Ce sont des textes libres, relus par `parseMessageFilter` et
 * `parseEmojiFilter`, pour accepter un lien copié depuis Discord ou un émoji
 * collé tel quel.
 */
const MESSAGE_FILTER_FIELD: ConfigFieldDef = {
  key: TRIGGER_MESSAGE_FILTER_KEY,
  label: 'Messages concernés',
  type: 'text',
  placeholder: 'Lien ou identifiant, tous les messages si vide',
};

const EMOJI_FILTER_FIELD: ConfigFieldDef = {
  key: TRIGGER_EMOJI_FILTER_KEY,
  label: 'Émojis concernés',
  type: 'text',
  placeholder: 'Émojis collés ou :nom:, tous les émojis si vide',
};

/**
 * Événement du déclencheur « Clic sur un bouton ». Comme la planification, il
 * ne passe pas par le bus : le clic lance les workflows lui-même, pour attendre
 * leur issue avant de répondre au membre.
 */
export const BUTTON_CLICK_EVENT = 'button:click';

/** Réglage du déclencheur « Clic sur un bouton » qui restreint les boutons écoutés. */
export const TRIGGER_BUTTON_FILTER_KEY = 'buttonKeys';

const BUTTON_FILTER_FIELD: ConfigFieldDef = {
  key: TRIGGER_BUTTON_FILTER_KEY,
  label: 'Boutons concernés',
  type: 'text',
  placeholder: 'Clés séparées par des virgules, tous les boutons si vide',
};

/**
 * Boutons posés sous un message envoyé par une automatisation : un par ligne,
 * « Libellé | clé | réponse privée ». Le clic lance les automatisations
 * « Clic sur un bouton » qui écoutent cette clé ; la réponse n'est montrée
 * qu'une fois qu'elles ont réussi.
 */
const BUTTONS_FIELD: ConfigFieldDef = {
  key: 'buttons',
  label: 'Boutons',
  type: 'textarea',
  placeholder: "S'inscrire | inscription | Tu es inscrit !\nSe désinscrire | desinscription",
  defaultValue: '',
};

/** Longueur maximale d'une clé de bouton, pour tenir dans l'identifiant Discord. */
export const MAX_BUTTON_KEY_LENGTH = 32;

/**
 * Clé comparable d'un bouton : minuscules, sans accents, mots reliés par des
 * tirets. Appliquée à l'envoi comme au filtre du déclencheur, pour que
 * « S'inscrire » saisi d'un côté retrouve « s-inscrire » de l'autre.
 */
export function normalizeButtonKey(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_BUTTON_KEY_LENGTH)
    .replace(/^-+|-+$/g, '');
}

/** Clés d'un filtre saisi à la main, séparées par des virgules, points-virgules ou lignes. */
export function parseButtonKeyFilter(text: string): string[] {
  return [...new Set(text.split(/[,;\n]+/).map(normalizeButtonKey).filter(Boolean))];
}

const REACTION_OUTPUTS: PortDef[] = [
  EXEC_OUT,
  { id: 'member', label: 'Membre', type: 'Member' },
  { id: 'emoji', label: 'Émoji', type: 'String' },
  { id: 'channel', label: 'Salon', type: 'Channel' },
  { id: 'message', label: 'Message', type: 'Message' },
  { id: 'author', label: 'Auteur du message', type: 'Member' },
];

const TRIGGERS: NodeDef[] = [
  {
    type: 'OnMemberJoin',
    label: 'Arrivée d\'un membre',
    category: 'trigger',
    description: 'Se déclenche quand un membre rejoint le serveur.',
    event: 'member:join',
    inputs: [],
    outputs: [EXEC_OUT, { id: 'member', label: 'Membre', type: 'Member' }],
  },
  {
    type: 'OnMemberLeave',
    label: 'Départ d\'un membre',
    category: 'trigger',
    description: 'Se déclenche quand un membre quitte le serveur.',
    event: 'member:leave',
    inputs: [],
    outputs: [EXEC_OUT, { id: 'member', label: 'Membre', type: 'Member' }],
  },
  {
    type: 'OnRoleAdded',
    label: 'Rôle attribué',
    category: 'trigger',
    description: 'Se déclenche quand un rôle est ajouté à un membre, une fois par rôle quand plusieurs sont donnés en même temps.',
    event: 'member:role-added',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'role', label: 'Rôle', type: 'Role' },
    ],
    config: [ROLE_FILTER_FIELD],
  },
  {
    type: 'OnRoleRemoved',
    label: 'Rôle retiré',
    category: 'trigger',
    description: 'Se déclenche quand un rôle est retiré à un membre, une fois par rôle quand plusieurs sont retirés en même temps.',
    event: 'member:role-removed',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'role', label: 'Rôle', type: 'Role' },
    ],
    config: [ROLE_FILTER_FIELD],
  },
  {
    type: 'OnMessageSend',
    label: 'Message envoyé',
    category: 'trigger',
    description: 'Se déclenche à chaque message posté par un humain.',
    event: 'message:new',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'message', label: 'Message', type: 'Message' },
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnReactionAdd',
    label: 'Réaction ajoutée',
    category: 'trigger',
    description:
      "Se déclenche quand un membre réagit à un message. Les réactions des bots sont ignorées. L'auteur du message est vide s'il n'est plus sur le serveur.",
    event: 'reaction:add',
    inputs: [],
    outputs: REACTION_OUTPUTS,
    config: [CHANNEL_FILTER_FIELD, MESSAGE_FILTER_FIELD, EMOJI_FILTER_FIELD],
  },
  {
    type: 'OnReactionRemove',
    label: 'Réaction retirée',
    category: 'trigger',
    description:
      "Se déclenche quand un membre retire sa réaction d'un message. Les réactions des bots sont ignorées, et effacer d'un coup toutes les réactions d'un message ne déclenche rien. L'auteur du message est vide s'il n'est plus sur le serveur.",
    event: 'reaction:remove',
    inputs: [],
    outputs: REACTION_OUTPUTS,
    config: [CHANNEL_FILTER_FIELD, MESSAGE_FILTER_FIELD, EMOJI_FILTER_FIELD],
  },
  {
    type: 'OnButtonClick',
    label: 'Clic sur un bouton',
    category: 'trigger',
    description:
      "Se déclenche quand un membre clique sur un bouton posé par « Envoyer un message » ou « Envoyer un embed ». La clé nomme le bouton : renseignez-la dans le filtre pour ne réagir qu'à certains boutons.",
    event: BUTTON_CLICK_EVENT,
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'button', label: 'Clé du bouton', type: 'String' },
      { id: 'label', label: 'Libellé du bouton', type: 'String' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'message', label: 'Message', type: 'Message' },
    ],
    config: [CHANNEL_FILTER_FIELD, BUTTON_FILTER_FIELD],
  },
  {
    type: 'OnVoiceJoin',
    label: 'Arrivée en vocal',
    category: 'trigger',
    description: 'Se déclenche quand un membre rejoint un salon vocal.',
    event: 'voice:join',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnVoiceLeave',
    label: 'Départ du vocal',
    category: 'trigger',
    description: 'Se déclenche quand un membre quitte un salon vocal.',
    event: 'voice:leave',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'minutes', label: 'Durée (min)', type: 'Number' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnTicketCreated',
    label: 'Ticket créé',
    category: 'trigger',
    description:
      "Se déclenche à l'ouverture d'un ticket de support. Le salon est vide pour un ticket en MP ou relayé sur le serveur staff, et le filtre de salons écarte alors le ticket.",
    event: 'ticket:created',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'channel', label: 'Salon du ticket', type: 'Channel' },
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'ticketType', label: 'Type de ticket', type: 'String' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnTicketClosed',
    label: 'Ticket fermé',
    category: 'trigger',
    description:
      "Se déclenche quand un ticket est fermé, depuis Discord, le dashboard ou l'assistant IA. Supprimer un ticket sans le fermer ne compte pas. Le salon est vide pour un ticket en MP ou relayé sur le serveur staff, et le filtre de salons écarte alors le ticket. Le staff est vide si personne n'a pris le ticket en charge.",
    event: 'ticket:closed',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'closedBy', label: 'Fermé par', type: 'Member' },
      { id: 'staff', label: 'Pris en charge par', type: 'Member' },
      { id: 'channel', label: 'Salon du ticket', type: 'Channel' },
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'ticketType', label: 'Type de ticket', type: 'String' },
      { id: 'minutes', label: "Durée d'ouverture (min)", type: 'Number' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnTicketRated',
    label: 'Avis sur un ticket',
    category: 'trigger',
    description:
      "Se déclenche quand l'auteur d'un ticket fermé donne sa note au sondage de satisfaction, de 1 à 5. Seule la première note compte. Le commentaire facultatif arrive après et n'est pas transmis. Le salon est vide pour un ticket en MP, relayé sur le serveur staff ou déjà supprimé.",
    event: 'ticket:rated',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'staff', label: 'Pris en charge par', type: 'Member' },
      { id: 'channel', label: 'Salon du ticket', type: 'Channel' },
      { id: 'rating', label: 'Note (1 à 5)', type: 'Number' },
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'ticketType', label: 'Type de ticket', type: 'String' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    /**
     * Le membre n'est fourni que si Discord a garanti son identité (fenêtre
     * sur Discord, ou connexion Discord sur la page publique) : un formulaire
     * sans connexion laisse le navigateur déclarer l'identifiant qu'il veut,
     * et une automatisation qui donne un rôle le donnerait à n'importe qui.
     */
    type: 'OnFormSubmitted',
    label: 'Formulaire envoyé',
    category: 'trigger',
    description:
      "Se déclenche quand un formulaire personnalisé est envoyé, depuis Discord ou depuis sa page publique. Le membre est vide si la personne ne s'est pas connectée avec Discord ou n'est pas sur le serveur. Les réponses sont regroupées en un texte, une ligne « Question : réponse » par champ rempli.",
    event: 'form:submitted',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'formName', label: 'Formulaire', type: 'String' },
      { id: 'answers', label: 'Réponses', type: 'String' },
      { id: 'authorName', label: 'Nom indiqué', type: 'String' },
    ],
  },
  {
    type: 'OnSuggestionCreated',
    label: 'Suggestion publiée',
    category: 'trigger',
    description:
      "Se déclenche quand un membre publie une suggestion. Le message est celui que le bot poste dans le salon des suggestions ; il est vide si l'envoi a échoué.",
    event: 'suggestion:created',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'content', label: 'Suggestion', type: 'String' },
      { id: 'title', label: 'Titre', type: 'String' },
      { id: 'category', label: 'Catégorie', type: 'String' },
      { id: 'channel', label: 'Salon des suggestions', type: 'Channel' },
      { id: 'message', label: 'Message de la suggestion', type: 'Message' },
    ],
  },
  {
    type: 'OnSuggestionThresholdReached',
    label: 'Seuil de votes atteint',
    category: 'trigger',
    description:
      "Se déclenche quand une suggestion atteint le nombre de votes « pour » réglé dans le module Suggestions, une seule fois par suggestion. Sans seuil réglé, il ne se déclenche jamais.",
    event: 'suggestion:threshold-reached',
    module: 'suggestions',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'content', label: 'Suggestion', type: 'String' },
      { id: 'title', label: 'Titre', type: 'String' },
      { id: 'category', label: 'Catégorie', type: 'String' },
      { id: 'upvotes', label: 'Votes pour', type: 'Number' },
      { id: 'downvotes', label: 'Votes contre', type: 'Number' },
      { id: 'threshold', label: 'Seuil', type: 'Number' },
      { id: 'message', label: 'Message de la suggestion', type: 'Message' },
    ],
  },
  {
    type: 'OnSuggestionResolved',
    label: 'Suggestion traitée',
    category: 'trigger',
    description:
      "Se déclenche quand le staff change le statut d'une suggestion (approuvée, en cours, refusée, implémentée), depuis le dashboard ou l'assistant, y compris en révisant une décision. Une remise en attente ne déclenche rien. L'auteur est réduit à son pseudo s'il a quitté le serveur ; le staff est vide pour une réponse de l'assistant.",
    event: 'suggestion:resolved',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'staff', label: 'Traitée par', type: 'Member' },
      { id: 'content', label: 'Suggestion', type: 'String' },
      { id: 'response', label: 'Réponse du staff', type: 'String' },
      { id: 'title', label: 'Titre', type: 'String' },
      { id: 'category', label: 'Catégorie', type: 'String' },
      { id: 'statusLabel', label: 'Décision', type: 'String' },
      { id: 'previousStatusLabel', label: 'Statut précédent', type: 'String' },
      { id: 'upvotes', label: 'Votes pour', type: 'Number' },
      { id: 'downvotes', label: 'Votes contre', type: 'Number' },
      { id: 'isApproved', label: 'Approuvée', type: 'Boolean' },
      { id: 'isInProgress', label: 'En cours', type: 'Boolean' },
      { id: 'isRejected', label: 'Refusée', type: 'Boolean' },
      { id: 'isImplemented', label: 'Implémentée', type: 'Boolean' },
    ],
  },
  {
    /**
     * Les booléens servent aux conditions « la sanction est … », comme pour les
     * mini-jeux. Le port `type` garde le code brut (`BAN`, `TEMP_BAN`…) : des
     * workflows enregistrés le comparent déjà à ces valeurs, et le traduire
     * les ferait échouer sans bruit. `isBan` couvre aussi le bannissement
     * temporaire, que la durée distingue.
     */
    type: 'OnSanctionApplied',
    label: 'Sanction appliquée',
    category: 'trigger',
    description:
      "Se déclenche quand une sanction est prononcée. Un membre expulsé ou banni a déjà quitté le serveur : seul son pseudo reste utilisable, les actions qui le visent sur le serveur échouent et un message privé est ignoré. Le modérateur est vide s'il n'est plus sur le serveur ; la durée vaut 0 pour une sanction sans échéance.",
    event: 'sanction:applied',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Sanctionné', type: 'Member' },
      { id: 'moderator', label: 'Modérateur', type: 'Member' },
      { id: 'typeLabel', label: 'Type', type: 'String' },
      { id: 'reason', label: 'Motif', type: 'String' },
      { id: 'minutes', label: 'Durée (min)', type: 'Number' },
      { id: 'isWarn', label: 'Avertissement', type: 'Boolean' },
      { id: 'isTimeout', label: 'Exclusion temporaire', type: 'Boolean' },
      { id: 'isKick', label: 'Expulsion', type: 'Boolean' },
      { id: 'isBan', label: 'Bannissement', type: 'Boolean' },
      { id: 'isSoftban', label: 'Softban', type: 'Boolean' },
      { id: 'type', label: 'Code du type', type: 'String' },
    ],
  },
  {
    /**
     * Seul déclencheur qui ne vient pas du bus : un balayage passe chaque
     * minute et lance les workflows planifiés dont le motif tombe. Le nom
     * d'événement ci-dessous ne sert donc qu'à indexer la table, il n'est
     * jamais publié - s'y abonner ne recevrait rien.
     */
    type: 'OnSchedule',
    label: 'Planification',
    category: 'trigger',
    description: 'Se déclenche à heure fixe, selon une planification récurrente.',
    event: 'schedule:fired',
    inputs: [],
    outputs: [EXEC_OUT],
    config: [
      { key: 'cron', label: 'Planification', type: 'text', defaultValue: '0 9 * * *', placeholder: '0 9 * * *' },
    ],
  },
  {
    type: 'OnGiveawayEntry',
    label: 'Participation à un concours',
    category: 'trigger',
    description: 'Se déclenche quand un membre rejoint un giveaway.',
    event: 'giveaway:entry',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'prize', label: 'Lot', type: 'String' },
      { id: 'participants', label: 'Participants', type: 'Number' },
    ],
  },
  {
    type: 'OnGiveawayWinner',
    label: 'Gagnant d\'un concours',
    category: 'trigger',
    description: 'Se déclenche pour chaque gagnant, une fois son lot acquis. Un tirage en attente de validation ne déclenche rien tant que le staff n\'a pas validé.',
    event: 'giveaway:winner',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'prize', label: 'Lot', type: 'String' },
    ],
  },
  {
    type: 'OnGiveawayEnded',
    label: 'Fin d\'un concours',
    category: 'trigger',
    description: 'Se déclenche à la clôture d\'un giveaway, qu\'il ait fait des gagnants ou non.',
    event: 'giveaway:ended',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'prize', label: 'Lot', type: 'String' },
      { id: 'participants', label: 'Participants', type: 'Number' },
      { id: 'winners', label: 'Gagnants', type: 'Number' },
    ],
  },
  {
    /**
     * Les deux booléens servent aux conditions « le jeu est … » : comparer le
     * port texte à un libellé fixe ne se relirait pas, la décompilation prenant
     * toute valeur saisie pour celle de l'utilisateur.
     */
    type: 'OnFunGameWon',
    label: 'Victoire à un mini-jeu',
    category: 'trigger',
    description:
      "Se déclenche quand un membre trouve le nombre mystère ou résout un rébus emoji. Ne part que si le module Salons fun est actif et le salon du jeu configuré ; une remise à zéro depuis le dashboard ne compte pas comme une victoire.",
    event: 'fun:game-won',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Gagnant', type: 'Member' },
      { id: 'channel', label: 'Salon du jeu', type: 'Channel' },
      { id: 'message', label: 'Message gagnant', type: 'Message' },
      { id: 'game', label: 'Jeu', type: 'String' },
      { id: 'answer', label: 'Réponse trouvée', type: 'String' },
      { id: 'isGuessNumber', label: 'Nombre mystère', type: 'Boolean' },
      { id: 'isEmojiRiddle', label: 'Rébus emoji', type: 'Boolean' },
    ],
  },
  {
    type: 'OnReputationGiven',
    label: 'Remerciement donné',
    category: 'trigger',
    description:
      "Se déclenche quand un membre en remercie un autre (commande, menu ou réaction), une fois le vote accepté. Les ajustements du staff ne comptent pas. Le filtre de salons porte sur le salon du remerciement.",
    event: 'reputation:given',
    module: 'reputation',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre qui remercie', type: 'Member' },
      { id: 'receiver', label: 'Membre remercié', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'reason', label: 'Motif', type: 'String' },
      { id: 'reputation', label: 'Réputation du membre remercié', type: 'Number' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnReputationReceived',
    label: 'Remerciement reçu',
    category: 'trigger',
    description:
      "Se déclenche quand un membre est remercié (commande, menu ou réaction), une fois le vote accepté. Les ajustements du staff ne comptent pas. Le filtre de salons porte sur le salon du remerciement.",
    event: 'reputation:given',
    module: 'reputation',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre remercié', type: 'Member' },
      { id: 'giver', label: 'Membre qui remercie', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'reason', label: 'Motif', type: 'String' },
      { id: 'reputation', label: 'Réputation après ce vote', type: 'Number' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnMemberBirthday',
    label: 'Anniversaire d\'un membre',
    category: 'trigger',
    description:
      "Se déclenche le jour de l'anniversaire d'un membre, à l'heure d'annonce du module Anniversaires, une fois par an. Seuls les membres qui ont enregistré leur date sont concernés.",
    event: 'member:birthday',
    module: 'birthdays',
    inputs: [],
    outputs: [EXEC_OUT, { id: 'member', label: 'Membre', type: 'Member' }],
  },
  {
    type: 'OnStarboardFeatured',
    label: 'Message mis à la une',
    category: 'trigger',
    description:
      "Se déclenche quand un message passe à la une pour la première fois (ou de nouveau après un retrait du staff annulé), une fois ses gains et ses paliers appliqués. Une republication après une suppression à la main ne compte pas. Le filtre de salons porte sur le salon du message d'origine.",
    event: 'starboard:featured',
    module: 'starboard',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'channel', label: "Salon d'origine", type: 'Channel' },
      { id: 'score', label: 'Score', type: 'Number' },
      { id: 'featuredCount', label: "Messages de l'auteur à la une", type: 'Number' },
      { id: 'messageUrl', label: "Lien du message d'origine", type: 'String' },
      { id: 'starMessageUrl', label: 'Lien de la republication', type: 'String' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnStarboardRemoved',
    label: 'Message retiré de la une',
    category: 'trigger',
    description:
      "Se déclenche quand un message affiché à la une en est retiré : score repassé sous le seuil, retrait par le staff, garde-fou (auteur exclu, salon NSFW) ou message d'origine supprimé. Le filtre de salons porte sur le salon du message d'origine.",
    event: 'starboard:removed',
    module: 'starboard',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'channel', label: "Salon d'origine", type: 'Channel' },
      { id: 'score', label: 'Score', type: 'Number' },
      { id: 'reason', label: 'Motif', type: 'String' },
      { id: 'isStaffRemoval', label: 'Retiré par le staff', type: 'Boolean' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnSeasonStarted',
    label: 'Saison ouverte',
    category: 'trigger',
    description:
      "Se déclenche à l'ouverture d'une saison de leveling : à la main, à sa date de début ou par enchaînement automatique.",
    event: 'season:started',
    module: 'seasons',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'season', label: 'Nom de la saison', type: 'String' },
      { id: 'number', label: 'Numéro de la saison', type: 'Number' },
    ],
  },
  {
    /**
     * `member` porte le premier du classement : les actions du catalogue
     * s'adressent à un membre. Personne de classé, ou un premier parti du
     * serveur : rien ne part, aucune action n'aurait qui nommer.
     */
    type: 'OnSeasonEnded',
    label: 'Saison clôturée',
    category: 'trigger',
    description:
      "Se déclenche à la clôture d'une saison, une fois le classement figé et les récompenses données. « Premier » est le gagnant ; sans membre classé, rien ne part.",
    event: 'season:ended',
    module: 'seasons',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Premier', type: 'Member' },
      { id: 'season', label: 'Nom de la saison', type: 'String' },
      { id: 'number', label: 'Numéro de la saison', type: 'Number' },
      { id: 'participants', label: 'Participants', type: 'Number' },
      { id: 'winnerXp', label: 'XP gagnée par le premier', type: 'Number' },
    ],
  },
  {
    type: 'OnTournamentStarted',
    label: 'Tournoi lancé',
    category: 'trigger',
    description: "Se déclenche quand le staff lance un tournoi du module Tournois : les inscriptions sont closes et le tableau est tiré.",
    event: 'tournament:started',
    module: 'tournaments',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'tournament', label: 'Tournoi', type: 'String' },
      { id: 'participants', label: 'Participants', type: 'Number' },
      { id: 'link', label: 'Lien du tableau', type: 'String' },
    ],
  },
  {
    /**
     * Le membre est le vainqueur : sans lui (nom libre d'une équipe ou d'un invité),
     * rien ne part, les actions n'auraient personne à nommer.
     */
    type: 'OnTournamentMatchPlayed',
    label: 'Match de tournoi joué',
    category: 'trigger',
    description:
      "Se déclenche au premier résultat saisi pour un match d'un tournoi (dashboard ou Discord). « Vainqueur » est le gagnant du duel ou la 1re place de la manche ; une correction ne le relance pas, et un vainqueur inscrit sous un nom libre ne déclenche rien.",
    event: 'tournament:match-played',
    module: 'tournaments',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Vainqueur', type: 'Member' },
      { id: 'tournament', label: 'Tournoi', type: 'String' },
      { id: 'match', label: 'Numéro du match', type: 'Number' },
      { id: 'opponents', label: 'Adversaires', type: 'String' },
      { id: 'score', label: 'Score', type: 'String' },
      { id: 'link', label: 'Lien du tableau', type: 'String' },
    ],
  },
  {
    type: 'OnTournamentFinished',
    label: 'Tournoi terminé',
    category: 'trigger',
    description:
      "Se déclenche quand le dernier match d'un tournoi est saisi. « Champion » est le vainqueur ; une correction qui garde le même champion ne le relance pas, et un champion inscrit sous un nom libre ne déclenche rien.",
    event: 'tournament:finished',
    module: 'tournaments',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Champion', type: 'Member' },
      { id: 'tournament', label: 'Tournoi', type: 'String' },
      { id: 'participants', label: 'Participants', type: 'Number' },
      { id: 'link', label: 'Lien du tableau', type: 'String' },
    ],
  },
  {
    type: 'OnQuestCompleted',
    label: 'Quête terminée',
    category: 'trigger',
    description: 'Se déclenche quand un membre termine une quête personnelle et reçoit sa récompense. Les quêtes d\'équipe ne le déclenchent pas.',
    event: 'quest:completed',
    module: 'quests',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'quest', label: 'Nom de la quête', type: 'String' },
      { id: 'coins', label: 'Pièces gagnées', type: 'Number' },
      { id: 'xp', label: 'XP de jeu gagnée', type: 'Number' },
    ],
  },
  {
    type: 'OnLevelUp',
    label: 'Passage de niveau',
    category: 'trigger',
    description: 'Se déclenche quand un membre gagne un niveau.',
    event: 'level:up',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'level', label: 'Niveau', type: 'Number' },
    ],
  },
  {
    /**
     * Le port `member` porte le premier vainqueur, pas le camp entier : les
     * actions du catalogue s'adressent à un membre, et un port `List` ne
     * saurait pas les alimenter. Le décompte reste disponible à côté pour les
     * paris à plusieurs.
     */
    type: 'OnBetResolved',
    label: 'Pari tranché',
    category: 'trigger',
    description: 'Se déclenche quand un arbitre désigne le camp gagnant d\'un pari en points de clan.',
    event: 'bet:resolved',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Vainqueur', type: 'Member' },
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'side', label: 'Camp gagnant', type: 'String' },
      { id: 'netGain', label: 'Gain net', type: 'Number' },
      { id: 'pot', label: 'Pot', type: 'Number' },
      { id: 'winnerCount', label: 'Nombre de vainqueurs', type: 'Number' },
    ],
  },
  {
    type: 'OnBetRefunded',
    label: 'Pari annulé',
    category: 'trigger',
    description: 'Se déclenche quand un pari se clôt sans vainqueur et que les mises sont rendues.',
    event: 'bet:refunded',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'reason', label: 'Motif', type: 'String' },
      { id: 'refunded', label: 'Points rendus', type: 'Number' },
    ],
  },
  {
    type: 'OnClanDebtOpened',
    label: 'Dette de clan creusée',
    category: 'trigger',
    description: 'Se déclenche quand un membre mise des points de clan qu\'il ne possède pas.',
    event: 'clan:debt-opened',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'amount', label: 'Montant emprunté', type: 'Number' },
      { id: 'total', label: 'Dette totale', type: 'Number' },
    ],
  },
  {
    type: 'OnClanDebtCleared',
    label: 'Dette de clan soldée',
    category: 'trigger',
    description: 'Se déclenche quand un membre finit de rembourser sa dette de points de clan.',
    event: 'clan:debt-cleared',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'repaid', label: 'Dernier remboursement', type: 'Number' },
    ],
  },
  {
    type: 'OnMessageDelete',
    label: 'Message supprimé',
    category: 'trigger',
    description:
      "Se déclenche quand un message d'un membre est supprimé. Ne part pas pour les messages de bots, ni pour un message trop ancien dont le bot ne connaît plus l'auteur ; une suppression en masse ne compte pas.",
    event: 'message:delete',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'content', label: 'Contenu', type: 'String' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnAutoModTriggered',
    label: 'AutoMod déclenché',
    category: 'trigger',
    description: 'Se déclenche quand l\'AutoMod de Kotbo sanctionne un message (spam, invitation, majuscules, émojis, mentions, everyone).',
    event: 'automod:triggered',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'rule', label: 'Règle', type: 'String' },
      { id: 'action', label: 'Action', type: 'String' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnAegisAlert',
    label: 'Alerte AegisAI',
    category: 'trigger',
    description:
      "Se déclenche à chaque détection d'AegisAI (propos toxiques, harcèlement, escalade de conflit, détresse), qu'il ait agi seul ou laissé l'alerte au staff. Le score va de 0 à 100 et vaut 0 pour le harcèlement et l'escalade, qui n'en ont pas.",
    event: 'aegis:alert',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'categoryLabel', label: 'Catégorie', type: 'String' },
      { id: 'score', label: 'Score', type: 'Number' },
      { id: 'isToxic', label: 'Propos toxiques', type: 'Boolean' },
      { id: 'isHarassment', label: 'Harcèlement', type: 'Boolean' },
      { id: 'isConflict', label: 'Escalade de conflit', type: 'Boolean' },
      { id: 'isDistress', label: 'Détresse', type: 'Boolean' },
      { id: 'isAutomatic', label: 'Traitée par AegisAI', type: 'Boolean' },
      { id: 'category', label: 'Code de la catégorie', type: 'String' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnVerificationPassed',
    label: 'Vérification réussie',
    category: 'trigger',
    description:
      "Se déclenche quand un membre réussit la vérification de sécurité ou le captcha d'arrivée, une fois son accès donné. Un double compte repéré ou un appel de bannissement ne comptent pas comme une réussite.",
    event: 'verification:passed',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'methodLabel', label: 'Méthode', type: 'String' },
      { id: 'isCaptcha', label: 'Par captcha', type: 'Boolean' },
    ],
  },
  {
    type: 'OnSanctionRevoked',
    label: 'Sanction levée',
    category: 'trigger',
    description:
      "Se déclenche quand un membre est débanni ou que son exclusion temporaire est retirée avant son terme, quelle qu'en soit l'origine. La fin naturelle d'une exclusion n'est pas signalée par Discord, et un débannissement moins d'une minute après le bannissement est pris pour un softban et ignoré.",
    event: 'sanction:revoked',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'typeLabel', label: 'Type', type: 'String' },
      { id: 'isUnban', label: 'Débannissement', type: 'Boolean' },
      { id: 'isUntimeout', label: "Retrait d'exclusion", type: 'Boolean' },
      { id: 'type', label: 'Code du type', type: 'String' },
    ],
  },
  {
    type: 'OnChannelCreated',
    label: 'Salon créé',
    category: 'trigger',
    description: 'Se déclenche à la création d\'un salon ou d\'une catégorie, y compris par le bot. Les fils n\'en font pas partie.',
    event: 'channel:create',
    inputs: [],
    outputs: [EXEC_OUT, { id: 'channel', label: 'Salon', type: 'Channel' }],
  },
  {
    type: 'OnChannelDeleted',
    label: 'Salon supprimé',
    category: 'trigger',
    description: 'Se déclenche à la suppression d\'un salon ou d\'une catégorie. Le salon n\'existe plus : seul son nom reste utilisable.',
    event: 'channel:delete',
    inputs: [],
    outputs: [EXEC_OUT, { id: 'channel', label: 'Salon', type: 'Channel' }],
  },
  {
    type: 'OnRoleCreated',
    label: 'Rôle créé',
    category: 'trigger',
    description: 'Se déclenche à la création d\'un rôle, y compris par une intégration ou le bot.',
    event: 'role:create',
    inputs: [],
    outputs: [EXEC_OUT, { id: 'role', label: 'Rôle', type: 'Role' }],
  },
  {
    type: 'OnRoleDeleted',
    label: 'Rôle supprimé',
    category: 'trigger',
    description: 'Se déclenche à la suppression d\'un rôle. Le rôle n\'existe plus : seul son nom reste utilisable.',
    event: 'role:delete',
    inputs: [],
    outputs: [EXEC_OUT, { id: 'role', label: 'Rôle', type: 'Role' }],
  },
  {
    type: 'OnMemberInvited',
    label: 'Arrivée par invitation',
    category: 'trigger',
    description:
      "Se déclenche quand un membre arrive par une invitation que le bot a pu identifier. Demande le module Logs actif, qui repère l'invitation utilisée, et la permission Gérer le serveur. Une arrivée par l'URL personnalisée ou dont l'invitation n'a pas pu être déterminée ne part pas. L'auteur de l'invitation est vide s'il n'est plus sur le serveur.",
    event: 'member:join:invite',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'inviter', label: "Auteur de l'invitation", type: 'Member' },
      { id: 'inviteCode', label: "Code d'invitation", type: 'String' },
    ],
  },
  {
    type: 'OnMessageEdit',
    label: 'Message modifié',
    category: 'trigger',
    description:
      "Se déclenche quand un membre modifie le texte d'un de ses messages. L'ajout d'un aperçu de lien ou l'épinglage ne comptent pas. L'ancien texte est vide pour un message trop ancien que le bot n'a plus en mémoire.",
    event: 'message:update',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'message', label: 'Message', type: 'Message' },
      { id: 'member', label: 'Auteur', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'oldContent', label: 'Ancien texte', type: 'String' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnVoiceMove',
    label: 'Changement de salon vocal',
    category: 'trigger',
    description:
      "Se déclenche quand un membre passe d'un salon vocal à un autre sans quitter le vocal. Le filtre de salons porte sur le salon d'arrivée.",
    event: 'voice:move',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'channel', label: "Salon d'arrivée", type: 'Channel' },
      { id: 'fromChannel', label: 'Salon quitté', type: 'Channel' },
      { id: 'minutes', label: 'Durée dans le salon quitté (min)', type: 'Number' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnThreadCreated',
    label: 'Fil créé',
    category: 'trigger',
    description:
      "Se déclenche quand un membre crée un fil ou un post de forum. Les fils créés par un bot ne comptent pas. Le filtre de salons porte sur le salon ou le forum parent. Les tags sont ceux choisis à la création d'un post de forum, séparés par des virgules.",
    event: 'thread:create',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'thread', label: 'Fil', type: 'Channel' },
      { id: 'member', label: 'Créateur', type: 'Member' },
      { id: 'channel', label: 'Salon parent', type: 'Channel' },
      { id: 'tags', label: 'Tags du post', type: 'String' },
      { id: 'isForumPost', label: 'Post de forum', type: 'Boolean' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnNicknameChanged',
    label: 'Surnom modifié',
    category: 'trigger',
    description:
      "Se déclenche quand le surnom d'un membre sur le serveur change, qu'il le fasse lui-même ou non. Un texte vide signifie pas de surnom. Un changement de nom global Discord ne compte pas.",
    event: 'member:nickname',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'oldNickname', label: 'Ancien surnom', type: 'String' },
      { id: 'newNickname', label: 'Nouveau surnom', type: 'String' },
    ],
  },
  {
    type: 'OnServerTagChanged',
    label: 'Tag de serveur modifié',
    category: 'trigger',
    description:
      "Se déclenche quand un membre ajoute, change ou retire le tag de serveur affiché sur son profil Discord.",
    event: 'member:tag',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'newTag', label: 'Nouveau tag', type: 'String' },
      { id: 'oldTag', label: 'Ancien tag', type: 'String' },
      { id: 'serverId', label: 'ID du serveur du tag', type: 'String' },
      { id: 'isOwnGuild', label: 'Tag de ce serveur', type: 'Boolean' },
    ],
  },
  {
    type: 'OnMemberBoost',
    label: 'Boost du serveur',
    category: 'trigger',
    description:
      "Se déclenche quand un membre commence à booster le serveur. Un boost supplémentaire d'un membre qui boostait déjà n'est pas signalé par Discord. Le nombre de boosts est celui que le bot connaît à cet instant et peut ne pas encore compter ce boost.",
    event: 'member:boost',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'boostCount', label: 'Boosts du serveur', type: 'Number' },
    ],
  },
  {
    type: 'OnMemberUnboost',
    label: 'Fin de boost',
    category: 'trigger',
    description:
      "Se déclenche quand un membre cesse de booster le serveur (boost retiré ou abonnement Nitro arrivé à terme). Le nombre de boosts est celui que le bot connaît à cet instant.",
    event: 'member:unboost',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'boostCount', label: 'Boosts du serveur', type: 'Number' },
    ],
  },
  {
    type: 'OnMemberTimedOut',
    label: 'Exclusion temporaire posée',
    category: 'trigger',
    description:
      "Se déclenche quand un membre est exclu temporairement, depuis Discord, par un autre bot ou par Kotbo (une sanction Kotbo déclenche aussi « Sanction appliquée »). Une exclusion prolongée alors qu'elle court encore ne compte pas ; sa levée relève de « Sanction levée ».",
    event: 'member:timeout',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'minutes', label: 'Durée (min)', type: 'Number' },
    ],
  },
  {
    type: 'OnMessagePinned',
    label: 'Message épinglé',
    category: 'trigger',
    description:
      "Se déclenche quand un membre épingle un message, d'après l'avis d'épingle que Discord publie dans le salon. Les épingles faites par un bot ne comptent pas. « Membre » est celui qui épingle.",
    event: 'message:pinned',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Épinglé par', type: 'Member' },
      { id: 'message', label: 'Message épinglé', type: 'Message' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnInviteCreated',
    label: 'Invitation créée',
    category: 'trigger',
    description:
      "Se déclenche quand un membre crée une invitation vers le serveur. Les invitations créées par un bot, Kotbo compris, ne comptent pas. Une durée de 0 heure signifie une invitation permanente, 0 utilisation une invitation sans limite.",
    event: 'invite:create',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Créée par', type: 'Member' },
      { id: 'inviteCode', label: "Code d'invitation", type: 'String' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'maxUses', label: 'Utilisations maximum', type: 'Number' },
      { id: 'hours', label: 'Durée (h)', type: 'Number' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    /**
     * Comme la planification, ni l'un ni l'autre ne vient du bus : un balayage
     * les lance, et le nom d'événement ne sert qu'à indexer la table.
     */
    type: 'OnMemberTenure',
    label: 'Ancienneté atteinte',
    category: 'trigger',
    description:
      "Se déclenche quand un membre atteint un nombre de jours sur le serveur, une seule fois par membre. Seuls les seuils atteints après l'activation comptent : les anciens membres ne partent pas tous d'un coup.",
    event: 'member:tenure',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'days', label: 'Jours sur le serveur', type: 'Number' },
    ],
    config: [
      { key: 'days', label: 'Jours', type: 'number', defaultValue: 30, min: 1, max: MAX_MEMBER_DAYS },
    ],
  },
  {
    type: 'OnMemberInactive',
    label: 'Membre inactif',
    category: 'trigger',
    description:
      "Se déclenche quand un membre n'a rien écrit depuis un nombre de jours. Il repart s'il redevient actif puis se tait de nouveau. Un membre qui n'a jamais écrit compte depuis son arrivée.",
    event: 'member:inactive',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'days', label: 'Jours sans message', type: 'Number' },
    ],
    config: [
      { key: 'days', label: 'Jours', type: 'number', defaultValue: 30, min: 1, max: MAX_MEMBER_DAYS },
    ],
  },
  {
    type: 'OnMessageMilestone',
    label: 'Palier de messages',
    category: 'trigger',
    description:
      "Se déclenche quand un membre atteint un nombre de messages envoyés sur le serveur, une seule fois par membre. Le compte est celui de la fiche du membre, mis à jour chaque minute : le total exposé peut dépasser un peu le palier.",
    event: 'member:messages-counted',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'messages', label: 'Messages envoyés', type: 'Number' },
    ],
    config: [
      { key: TRIGGER_THRESHOLD_KEY, label: 'Nombre de messages', type: 'number', defaultValue: 1000, min: 1, max: 10_000_000 },
    ],
  },
  {
    type: 'OnVoiceMilestone',
    label: 'Palier de vocal',
    category: 'trigger',
    description:
      "Se déclenche quand un membre atteint un nombre d'heures passées en vocal sur le serveur, une seule fois par membre. Le temps est compté à la sortie du salon vocal.",
    event: 'member:voice-counted',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'hours', label: 'Heures de vocal', type: 'Number' },
    ],
    config: [
      { key: TRIGGER_THRESHOLD_KEY, label: "Nombre d'heures", type: 'number', defaultValue: 10, min: 1, max: 100_000 },
    ],
  },
  {
    type: 'OnChannelHealthAlert',
    label: 'Alerte de santé des salons',
    category: 'trigger',
    description:
      "Se déclenche quand l'analyse de la nuit signale un salon surchargé, peu utilisé ou inactif, une fois par alerte. « Appliqué » dit si Kotbo a déjà scindé ou archivé le salon de lui-même.",
    event: 'channel:health-alert',
    module: 'channel_health',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'status', label: 'État', type: 'String' },
      { id: 'reason', label: 'Raison', type: 'String' },
      { id: 'messagesPerDay', label: 'Messages par jour', type: 'Number' },
      { id: 'applied', label: 'Appliqué', type: 'Boolean' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnRaidFinished',
    label: 'Raid terminé',
    category: 'trigger',
    description:
      "Se déclenche pour chaque membre payé par un raid du jeu RPG : dès que son équipe abat le boss, ou à la clôture du raid pour une consolation. Un membre qui n'a porté aucun coup ne compte pas.",
    event: 'rpg:raid-rewarded',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'boss', label: 'Boss', type: 'String' },
      { id: 'victory', label: 'Victoire', type: 'Boolean' },
      { id: 'xp', label: 'XP de jeu gagnée', type: 'Number' },
      { id: 'coins', label: 'Pièces gagnées', type: 'Number' },
    ],
  },
  {
    type: 'OnDungeonCleared',
    label: 'Donjon terminé',
    category: 'trigger',
    description:
      "Se déclenche quand un membre vient à bout du dernier étage d'un donjon du jeu RPG. Une défaite ou un abandon ne compte pas. « Premier vainqueur » dit s'il est le premier du serveur à le finir.",
    event: 'rpg:dungeon-cleared',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'dungeon', label: 'Donjon', type: 'String' },
      { id: 'floors', label: 'Étages', type: 'Number' },
      { id: 'xp', label: 'XP de jeu gagnée', type: 'Number' },
      { id: 'coins', label: 'Pièces gagnées', type: 'Number' },
      { id: 'firstClear', label: 'Premier vainqueur', type: 'Boolean' },
    ],
  },
  {
    type: 'OnTicketMessage',
    label: 'Message dans un ticket',
    category: 'trigger',
    description:
      "Se déclenche quand quelqu'un écrit dans un ticket ouvert, membre ou staff. « Écrit par le membre » dit si c'est l'auteur du ticket. Dans un ticket anonyme, les messages de son auteur ne déclenchent rien, pour ne pas le révéler.",
    event: 'ticket:message',
    module: 'tickets',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur du message', type: 'Member' },
      { id: 'owner', label: 'Auteur du ticket', type: 'Member' },
      { id: 'channel', label: 'Salon du ticket', type: 'Channel' },
      { id: 'fromOwner', label: 'Écrit par le membre', type: 'Boolean' },
    ],
  },
  {
    type: 'OnTicketClaimed',
    label: 'Ticket pris en charge',
    category: 'trigger',
    description:
      "Se déclenche quand un membre du staff prend un ticket en charge.",
    event: 'ticket:claimed',
    module: 'tickets',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur du ticket', type: 'Member' },
      { id: 'staff', label: 'Pris par', type: 'Member' },
      { id: 'channel', label: 'Salon du ticket', type: 'Channel' },
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'ticketType', label: 'Type de ticket', type: 'String' },
    ],
  },
  {
    type: 'OnTicketUnclaimed',
    label: 'Ticket rendu',
    category: 'trigger',
    description:
      "Se déclenche quand le staff rend un ticket qu'il avait pris en charge : le ticket attend de nouveau quelqu'un.",
    event: 'ticket:unclaimed',
    module: 'tickets',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur du ticket', type: 'Member' },
      { id: 'staff', label: 'Rendu par', type: 'Member' },
      { id: 'channel', label: 'Salon du ticket', type: 'Channel' },
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'ticketType', label: 'Type de ticket', type: 'String' },
    ],
  },
  {
    type: 'OnTicketReopened',
    label: 'Ticket rouvert',
    category: 'trigger',
    description:
      "Se déclenche quand un ticket fermé est rouvert, par le staff ou par son auteur.",
    event: 'ticket:reopened',
    module: 'tickets',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Auteur du ticket', type: 'Member' },
      { id: 'reopenedBy', label: 'Rouvert par', type: 'Member' },
      { id: 'channel', label: 'Salon du ticket', type: 'Channel' },
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'ticketType', label: 'Type de ticket', type: 'String' },
    ],
  },
  {
    type: 'OnFishCaught',
    label: 'Poisson pêché',
    category: 'trigger',
    description:
      "Se déclenche à chaque prise de pêche du jeu RPG. Une condition sur la rareté garde les belles prises, « Nouvelle espèce » les premières de chaque poisson.",
    event: 'rpg:fish-caught',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Pêcheur', type: 'Member' },
      { id: 'fish', label: 'Poisson', type: 'String' },
      { id: 'rarity', label: 'Rareté', type: 'String' },
      { id: 'coins', label: 'Pièces gagnées', type: 'Number' },
      { id: 'xp', label: 'XP de jeu gagnée', type: 'Number' },
      { id: 'newSpecies', label: 'Nouvelle espèce', type: 'Boolean' },
    ],
  },
  {
    type: 'OnTowerClimbed',
    label: 'Étage de la tour atteint',
    category: 'trigger',
    description:
      "Se déclenche quand un membre franchit l'étage réglé de la tour du jeu RPG, à chaque ascension qui le dépasse.",
    event: 'rpg:tower-climbed',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'floor', label: 'Étages franchis', type: 'Number' },
    ],
    config: [
      { key: TRIGGER_THRESHOLD_KEY, label: 'Étage', type: 'number', defaultValue: 10, min: 1, max: 1000 },
    ],
  },
  {
    type: 'OnCampaignChapter',
    label: 'Chapitre de campagne terminé',
    category: 'trigger',
    description:
      "Se déclenche quand un membre boucle un chapitre de la campagne du jeu RPG. « Campagne finie » dit si c'était le dernier.",
    event: 'rpg:campaign-chapter',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'chapter', label: 'Chapitre', type: 'String' },
      { id: 'finished', label: 'Campagne finie', type: 'Boolean' },
    ],
  },
  {
    type: 'OnGuildBuildingBuilt',
    label: 'Bâtiment de guilde construit',
    category: 'trigger',
    description:
      "Se déclenche quand le chef d'une guilde du jeu RPG construit ou améliore un bâtiment du village.",
    event: 'rpg:guild-building',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Chef de guilde', type: 'Member' },
      { id: 'guild', label: 'Guilde', type: 'String' },
      { id: 'building', label: 'Bâtiment', type: 'String' },
      { id: 'level', label: 'Niveau', type: 'Number' },
      { id: 'cost', label: 'Coût', type: 'Number' },
    ],
  },
  {
    type: 'OnArenaDuel',
    label: 'Duel d\'arène',
    category: 'trigger',
    description:
      "Se déclenche à chaque duel d'arène du jeu RPG. « Membre » est celui qui a lancé le défi ; « Victoire » dit s'il l'a emporté.",
    event: 'rpg:arena-duel',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Challenger', type: 'Member' },
      { id: 'opponent', label: 'Adversaire', type: 'Member' },
      { id: 'victory', label: 'Victoire', type: 'Boolean' },
      { id: 'rating', label: 'Cote après le duel', type: 'Number' },
      { id: 'streak', label: 'Série', type: 'Number' },
    ],
  },
  {
    type: 'OnCountingMilestone',
    label: 'Comptage atteint',
    category: 'trigger',
    description:
      "Se déclenche quand le salon de comptage atteint le nombre réglé. Après une erreur qui remet le compte à zéro, il repart la prochaine fois que ce nombre est atteint.",
    event: 'counting:counted',
    module: 'fun',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'count', label: 'Nombre atteint', type: 'Number' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
    ],
    config: [
      { key: TRIGGER_THRESHOLD_KEY, label: 'Nombre', type: 'number', defaultValue: 100, min: 1, max: 10_000_000 },
    ],
  },
  {
    type: 'OnCountingBroken',
    label: 'Comptage cassé',
    category: 'trigger',
    description:
      "Se déclenche quand une erreur remet le comptage à zéro. Sans le mode punitif, une erreur ne remet rien à zéro et ne déclenche rien.",
    event: 'counting:broken',
    module: 'fun',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Fautif', type: 'Member' },
      { id: 'count', label: 'Nombre perdu', type: 'Number' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
    ],
  },
  {
    type: 'OnConfessionPosted',
    label: 'Confession publiée',
    category: 'trigger',
    description:
      "Se déclenche quand une confession anonyme est publiée. Son auteur n'est jamais exposé.",
    event: 'confession:posted',
    module: 'confessions',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'number', label: 'Numéro', type: 'Number' },
      { id: 'content', label: 'Texte', type: 'String' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'message', label: 'Message publié', type: 'Message' },
    ],
  },
  {
    type: 'OnTempVoiceCreated',
    label: 'Salon vocal temporaire créé',
    category: 'trigger',
    description:
      "Se déclenche quand un membre ouvre son salon vocal temporaire en rejoignant un salon générateur. Le filtre de salons porte sur la catégorie.",
    event: 'tempvoice:created',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Propriétaire', type: 'Member' },
      { id: 'channel', label: 'Salon créé', type: 'Channel' },
    ],
    config: [CHANNEL_FILTER_FIELD],
  },
  {
    type: 'OnDropClaimed',
    label: 'Drop ramassé',
    category: 'trigger',
    description:
      "Se déclenche quand un membre ramasse un drop et que sa récompense lui est versée, une fois par gagnant.",
    event: 'drop:claimed',
    module: 'drops',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Gagnant', type: 'Member' },
      { id: 'reward', label: 'Récompense', type: 'String' },
      { id: 'amount', label: 'Quantité', type: 'Number' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
    ],
  },
  {
    type: 'OnStaffTaskCompleted',
    label: 'Tâche du staff terminée',
    category: 'trigger',
    description:
      "Se déclenche quand une tâche du planning passe à « Terminée », depuis le planning, une liste de suivi ou le MCP. « Membre » est la personne à qui elle était confiée.",
    event: 'staff:task-completed',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Responsable', type: 'Member' },
      { id: 'title', label: 'Tâche', type: 'String' },
      { id: 'priority', label: 'Priorité', type: 'String' },
    ],
  },
  {
    type: 'OnReputationMilestone',
    label: 'Palier de réputation',
    category: 'trigger',
    description:
      "Se déclenche quand un membre atteint le nombre de points de réputation réglé, au remerciement qui le lui fait franchir.",
    event: 'reputation:given',
    module: 'reputation',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'total', label: 'Réputation', type: 'Number' },
    ],
    config: [
      { key: TRIGGER_THRESHOLD_KEY, label: 'Points', type: 'number', defaultValue: 50, min: 1, max: 1_000_000 },
    ],
  },
  {
    type: 'OnReactionMilestone',
    label: 'Palier de réactions',
    category: 'trigger',
    description:
      "Se déclenche quand un message atteint le nombre réglé d'une même réaction, au membre qui la fait franchir. Les réactions des bots ne comptent pas, mais le total est celui de Discord.",
    event: 'reaction:add',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Dernier à réagir', type: 'Member' },
      { id: 'emoji', label: 'Émoji', type: 'String' },
      { id: 'count', label: 'Réactions', type: 'Number' },
      { id: 'message', label: 'Message', type: 'Message' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
    ],
    config: [
      { key: TRIGGER_THRESHOLD_KEY, label: 'Réactions', type: 'number', defaultValue: 10, min: 1, max: 100_000 },
      CHANNEL_FILTER_FIELD,
    ],
  },
  {
    type: 'OnLotteryTicketsBought',
    label: 'Tickets de loterie pris',
    category: 'trigger',
    description:
      "Se déclenche quand un membre prend des tickets d'une loterie, ou quand le staff accepte sa demande de billet libre. Une demande en attente ou refusée ne déclenche rien.",
    event: 'lottery:tickets-bought',
    module: 'lottery',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'lottery', label: 'Loterie', type: 'String' },
      { id: 'tickets', label: 'Tickets pris', type: 'Number' },
      { id: 'held', label: 'Tickets du membre', type: 'Number' },
      { id: 'total', label: 'Tickets en jeu', type: 'Number' },
    ],
  },
  {
    type: 'OnLotteryWinner',
    label: "Gagnant d'une loterie",
    category: 'trigger',
    description:
      "Se déclenche pour chaque gagnant au tirage d'une loterie, et pour le nouveau gagnant quand le staff tire de nouveau un rang. Le lot peut être encore en cours de remise.",
    event: 'lottery:winner',
    module: 'lottery',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Gagnant', type: 'Member' },
      { id: 'lottery', label: 'Loterie', type: 'String' },
      { id: 'rank', label: 'Rang', type: 'Number' },
      { id: 'prize', label: 'Lot', type: 'String' },
    ],
  },
  {
    type: 'OnStreamStarted',
    label: 'Live Twitch lancé',
    category: 'trigger',
    description:
      "Se déclenche une fois par live, quand une chaîne Twitch suivie passe en live. Le streamer n'est pas forcément membre du serveur : son nom est un texte.",
    event: 'twitch:live-started',
    module: 'twitch',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'streamer', label: 'Streamer', type: 'String' },
      { id: 'title', label: 'Titre du live', type: 'String' },
      { id: 'game', label: 'Jeu', type: 'String' },
      { id: 'link', label: 'Lien de la chaîne', type: 'String' },
    ],
  },
  {
    type: 'OnStreamEnded',
    label: 'Live Twitch terminé',
    category: 'trigger',
    description:
      "Se déclenche quand la fin d'un live annoncé est confirmée, quelques minutes après la coupure (une courte coupure ne compte pas). Un live dont l'alerte n'a pas pu être publiée ne déclenche rien.",
    event: 'twitch:live-ended',
    module: 'twitch',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'streamer', label: 'Streamer', type: 'String' },
      { id: 'title', label: 'Titre du live', type: 'String' },
      { id: 'minutes', label: 'Durée (min)', type: 'Number' },
      { id: 'link', label: 'Lien de la chaîne', type: 'String' },
    ],
  },
  {
    type: 'OnShopPurchase',
    label: 'Achat en boutique',
    category: 'trigger',
    description:
      "Se déclenche quand une commande de la boutique est livrée : tout de suite, ou une fois validée par le staff. « Membre » est celui qui reçoit l'offre, l'acheteur quand ce n'est pas un cadeau. Les renouvellements d'abonnement ne comptent pas.",
    event: 'shop:order-completed',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Bénéficiaire', type: 'Member' },
      { id: 'buyer', label: 'Acheteur', type: 'Member' },
      { id: 'offer', label: 'Offre', type: 'String' },
      { id: 'price', label: 'Prix payé', type: 'Number' },
      { id: 'isGift', label: 'Cadeau', type: 'Boolean' },
    ],
  },
  {
    type: 'OnHelloAssoMembership',
    label: 'Nouvelle adhésion HelloAsso',
    category: 'trigger',
    description: 'Quand une adhésion HelloAsso est reliée à un membre. Se règle dans Extensions, HelloAsso.',
    event: 'helloasso:membership',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'amount', label: 'Montant (€)', type: 'Number' },
      { id: 'campaign', label: 'Campagne', type: 'String' },
      { id: 'order', label: 'Numéro de commande', type: 'String' },
      { id: 'isMembership', label: 'Adhésion HelloAsso', type: 'Boolean' },
    ],
  },
  {
    type: 'OnHelloAssoDonation',
    label: 'Nouveau don HelloAsso',
    category: 'trigger',
    description: 'Quand un don HelloAsso est relié à un membre. Se règle dans Extensions, HelloAsso.',
    event: 'helloasso:donation',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'amount', label: 'Montant (€)', type: 'Number' },
      { id: 'campaign', label: 'Campagne', type: 'String' },
      { id: 'order', label: 'Numéro de commande', type: 'String' },
      { id: 'isMembership', label: 'Adhésion HelloAsso', type: 'Boolean' },
    ],
  },
  {
    type: 'OnHelloAssoTicket',
    label: 'Billet HelloAsso acheté',
    category: 'trigger',
    description: 'Quand un billet HelloAsso est relié à un membre. Se règle dans Extensions, HelloAsso.',
    event: 'helloasso:ticket',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'amount', label: 'Montant (€)', type: 'Number' },
      { id: 'campaign', label: 'Campagne', type: 'String' },
      { id: 'order', label: 'Numéro de commande', type: 'String' },
      { id: 'isMembership', label: 'Adhésion HelloAsso', type: 'Boolean' },
    ],
  },
  {
    type: 'OnHelloAssoGoal',
    label: 'Objectif de collecte atteint',
    category: 'trigger',
    description: 'Quand un objectif de collecte est atteint. Se règle dans Extensions, HelloAsso.',
    event: 'helloasso:goal',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'amount', label: 'Montant (€)', type: 'Number' },
      { id: 'campaign', label: 'Campagne', type: 'String' },
      { id: 'order', label: 'Numéro de commande', type: 'String' },
    ],
  },
  {
    type: 'OnHelloAssoExpiring',
    label: 'Adhésion bientôt expirée',
    category: 'trigger',
    description: 'Quand une adhésion HelloAsso arrive à sa fin. Se règle dans Extensions, HelloAsso.',
    event: 'helloasso:expiring',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'daysLeft', label: 'Jours restants', type: 'Number' },
      { id: 'campaign', label: 'Campagne', type: 'String' },
    ],
  },
  {
    type: 'OnHelloAssoUnknown',
    label: 'Paiement HelloAsso non reconnu',
    category: 'trigger',
    description: 'Quand un paiement HelloAsso n’est relié à personne. Se règle dans Extensions, HelloAsso.',
    event: 'helloasso:unknown',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'amount', label: 'Montant (€)', type: 'Number' },
      { id: 'campaign', label: 'Campagne', type: 'String' },
      { id: 'order', label: 'Numéro de commande', type: 'String' },
    ],
  },
  {
    type: 'OnHelloAssoPayment',
    label: 'Paiement HelloAsso',
    category: 'trigger',
    description:
      "Se déclenche une fois par commande HelloAsso payée, quand le membre est identifié : par le nom d'utilisateur Discord saisi sur le formulaire, ou avec la commande /adhesion. Se règle dans Extensions, HelloAsso.",
    event: 'helloasso:paid',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'amount', label: 'Montant (€)', type: 'Number' },
      { id: 'campaign', label: 'Campagne', type: 'String' },
      { id: 'order', label: 'Numéro de commande', type: 'String' },
      { id: 'isMembership', label: 'Adhésion HelloAsso', type: 'Boolean' },
    ],
  },
  {
    type: 'OnShopOrderRefused',
    label: 'Commande refusée',
    category: 'trigger',
    description:
      "Se déclenche quand le staff refuse une commande de la boutique en attente de validation ; l'acheteur est remboursé. Une livraison impossible ne compte pas.",
    event: 'shop:order-refused',
    module: 'economy',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Bénéficiaire', type: 'Member' },
      { id: 'staff', label: 'Refusée par', type: 'Member' },
      { id: 'offer', label: 'Offre', type: 'String' },
      { id: 'price', label: 'Prix remboursé', type: 'Number' },
      { id: 'reason', label: 'Motif', type: 'String' },
    ],
  },
  {
    type: 'OnBanAppealSubmitted',
    label: 'Appel de sanction déposé',
    category: 'trigger',
    description:
      "Se déclenche quand un membre conteste une ou plusieurs sanctions depuis la page d'appel. Un membre banni n'est plus sur le serveur : seuls son nom et son identifiant sont connus.",
    event: 'ban-appeal:submitted',
    module: 'ban_appeals',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'sanctions', label: 'Sanctions contestées', type: 'Number' },
    ],
  },
  {
    /**
     * Les booléens servent aux conditions « l'appel est … » : comparer le libellé
     * à un texte fixe ne se relirait pas.
     */
    type: 'OnBanAppealDecided',
    label: 'Appel de sanction tranché',
    category: 'trigger',
    description:
      "Se déclenche quand le staff accepte ou refuse un appel de sanction. Un membre banni n'est plus sur le serveur : seuls son nom et son identifiant sont connus.",
    event: 'ban-appeal:decided',
    module: 'ban_appeals',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'staff', label: 'Tranché par', type: 'Member' },
      { id: 'decisionLabel', label: 'Décision', type: 'String' },
      { id: 'reason', label: 'Motif', type: 'String' },
      { id: 'isAccepted', label: 'Accepté', type: 'Boolean' },
      { id: 'isDenied', label: 'Refusé', type: 'Boolean' },
      { id: 'isPermanent', label: 'Refus définitif', type: 'Boolean' },
    ],
  },
  {
    type: 'OnCandidatureAccepted',
    label: 'Candidat recruté',
    category: 'trigger',
    description:
      "Se déclenche quand une candidature aboutit : le candidat entre dans l'annuaire du staff avec son grade. Les étapes intermédiaires (entretien, ticket) ne déclenchent rien.",
    event: 'recruitment:hired',
    module: 'recruitment',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Recrue', type: 'Member' },
      { id: 'staff', label: 'Traitée par', type: 'Member' },
      { id: 'grade', label: 'Grade', type: 'String' },
    ],
  },
  {
    type: 'OnCandidatureRejected',
    label: 'Candidature refusée',
    category: 'trigger',
    description:
      "Se déclenche quand le staff refuse une candidature, d'emblée ou après une étape non concluante. Un candidat absent du serveur ne déclenche rien ; un refus automatique non plus.",
    event: 'recruitment:rejected',
    module: 'recruitment',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Candidat', type: 'Member' },
      { id: 'staff', label: 'Refusée par', type: 'Member' },
      { id: 'reason', label: 'Motif', type: 'String' },
    ],
  },
  {
    type: 'OnStaffAbsenceApproved',
    label: 'Absence du staff validée',
    category: 'trigger',
    description:
      "Se déclenche quand une absence du staff est validée, ou dès sa déclaration quand le serveur ne demande pas de validation. L'absence peut commencer plus tard : ses dates sont fournies.",
    event: 'absence:approved',
    module: 'absences',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre du staff', type: 'Member' },
      { id: 'absenceType', label: "Type d'absence", type: 'String' },
      { id: 'reason', label: 'Motif', type: 'String' },
      { id: 'startDate', label: 'Début', type: 'String' },
      { id: 'endDate', label: 'Fin prévue', type: 'String' },
    ],
  },
  {
    type: 'OnStaffAbsenceEnded',
    label: 'Absence du staff terminée',
    category: 'trigger',
    description:
      "Se déclenche quand une absence du staff validée est close ou annulée. Une absence qui atteint simplement sa date de fin ne déclenche rien tant que personne ne la clôt.",
    event: 'absence:ended',
    module: 'absences',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre du staff', type: 'Member' },
      { id: 'absenceType', label: "Type d'absence", type: 'String' },
      { id: 'reason', label: 'Motif', type: 'String' },
    ],
  },
  {
    type: 'OnEventRegistered',
    label: 'Inscription à un événement',
    category: 'trigger',
    description:
      "Se déclenche quand un membre s'inscrit à un événement, par le bouton ou par le formulaire d'inscription. Une inscription refusée (complet, clos) ne déclenche rien.",
    event: 'event:registered',
    module: 'events',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'event', label: 'Événement', type: 'String' },
      { id: 'registrations', label: 'Inscrits', type: 'Number' },
      { id: 'maxEntries', label: 'Places (0 = sans limite)', type: 'Number' },
    ],
  },
  {
    type: 'OnEventPublished',
    label: 'Événement publié',
    category: 'trigger',
    description:
      "Se déclenche quand un événement personnalisé est publié, à la main ou à l'heure programmée. Sans annonce dans un salon, le salon est vide.",
    event: 'event:published',
    module: 'events',
    inputs: [],
    outputs: [
      EXEC_OUT,
      { id: 'event', label: 'Événement', type: 'String' },
      { id: 'channel', label: "Salon d'annonce", type: 'Channel' },
    ],
  },
];

// ============================================================================
// CONTRÔLE DE FLUX
// ============================================================================

const FLOW: NodeDef[] = [
  {
    type: 'If',
    label: 'Si',
    category: 'flow',
    description: 'Oriente l\'exécution selon une condition booléenne.',
    inputs: [EXEC_IN, { id: 'condition', label: 'Condition', type: 'Boolean' }],
    outputs: [
      { id: 'true', label: 'Vrai', type: 'Exec' },
      { id: 'false', label: 'Faux', type: 'Exec' },
    ],
  },
  {
    type: 'Switch',
    label: 'Aiguillage',
    category: 'flow',
    description: 'Compare une valeur texte à une liste de cas et suit la sortie correspondante.',
    inputs: [EXEC_IN, { id: 'value', label: 'Valeur', type: 'String' }],
    // Les sorties par cas sont générées à partir de la configuration ;
    // « Sinon » est toujours présent.
    outputs: [{ id: 'default', label: 'Sinon', type: 'Exec' }],
    config: [
      { key: 'cases', label: 'Cas', type: 'cases', defaultValue: [] },
    ],
  },
  {
    type: 'ForEach',
    label: 'Pour chaque',
    category: 'flow',
    description: 'Parcourt une liste et exécute le corps de boucle pour chaque élément.',
    inputs: [EXEC_IN, { id: 'list', label: 'Liste', type: 'List' }],
    outputs: [
      { id: 'body', label: 'Corps', type: 'Exec' },
      { id: 'done', label: 'Terminé', type: 'Exec' },
      { id: 'item', label: 'Élément', type: 'String' },
      { id: 'index', label: 'Index', type: 'Number' },
    ],
  },
  {
    type: 'Delay',
    label: 'Attendre',
    category: 'flow',
    description: 'Suspend l\'exécution ; elle reprend même après un redémarrage du bot.',
    inputs: [EXEC_IN, { id: 'seconds', label: 'Secondes', type: 'Number', optional: true }],
    outputs: [EXEC_OUT],
    config: [
      { key: 'seconds', label: 'Secondes', type: 'number', defaultValue: 60, min: 1, max: 2_592_000 },
    ],
  },
  {
    type: 'Cooldown',
    label: 'Délai de récupération',
    category: 'flow',
    description:
      "Ne laisse passer qu'une fois par période, pour le membre, le salon ou tout le serveur. Les passages suivants sortent par « En attente » jusqu'à la fin du délai.",
    inputs: [EXEC_IN],
    outputs: [
      { id: 'next', label: 'Disponible', type: 'Exec' },
      { id: 'blocked', label: 'En attente', type: 'Exec' },
    ],
    config: [
      { key: 'seconds', label: 'Durée (secondes)', type: 'number', defaultValue: 3600, min: 1, max: MAX_COOLDOWN_SECONDS },
      {
        key: 'scope',
        label: 'Pour',
        type: 'select',
        defaultValue: 'member',
        options: COOLDOWN_SCOPES.map((scope) => ({ value: scope, label: COOLDOWN_SCOPE_LABELS[scope] })),
      },
    ],
  },
];

// ============================================================================
// ACTIONS
// ============================================================================

const ACTIONS: NodeDef[] = [
  {
    type: 'SendMessage',
    label: 'Envoyer un message',
    category: 'action',
    description:
      "Poste un message texte dans un salon. Les boutons s'écrivent un par ligne, « Libellé | clé | réponse privée », 5 au plus ; un clic lance les automatisations « Clic sur un bouton », puis montre la réponse privée si elles ont réussi.",
    inputs: [
      EXEC_IN,
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'text', label: 'Texte', type: 'String' },
    ],
    outputs: [EXEC_OUT],
    config: [BUTTONS_FIELD],
  },
  {
    type: 'SendEmbed',
    label: 'Envoyer un embed',
    category: 'action',
    description:
      "Poste un message enrichi dans un salon. Une mention dans l'embed ne notifie personne : le texte au-dessus sert à pinger un membre ou un rôle (jamais @everyone ni @here). Le menu d'informations ajoute un menu déroulant : une entrée par ligne, « Libellé | Texte », 25 au plus ; le texte s'affiche en privé à celui qui choisit. Les boutons s'écrivent un par ligne, « Libellé | clé | réponse privée », 5 au plus ; un clic lance les automatisations « Clic sur un bouton », puis montre la réponse privée si elles ont réussi.",
    inputs: [
      EXEC_IN,
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'title', label: 'Titre', type: 'String' },
      { id: 'description', label: 'Description', type: 'String' },
      { id: 'content', label: "Texte au-dessus de l'embed", type: 'String', optional: true },
      ...EMBED_EXTRA_INPUTS,
    ],
    outputs: [EXEC_OUT],
    config: [
      { key: 'color', label: 'Couleur', type: 'text', placeholder: '#5865F2', defaultValue: '#5865F2' },
      {
        key: 'infoMenu',
        label: "Menu d'informations",
        type: 'textarea',
        placeholder: 'Règlement | Lis le règlement dans #règlement\nRecrutement | Les candidatures sont ouvertes',
        defaultValue: '',
      },
      BUTTONS_FIELD,
    ],
  },
  {
    type: 'SendDM',
    label: 'Envoyer un message privé',
    category: 'action',
    description: 'Envoie un message privé à un membre, en texte et/ou en embed (titre ou description renseignés). Sans effet si ses MP sont fermés.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'text', label: 'Texte', type: 'String', optional: true },
      { id: 'title', label: "Titre de l'embed", type: 'String', optional: true },
      { id: 'description', label: "Description de l'embed", type: 'String', optional: true },
      ...EMBED_EXTRA_INPUTS,
    ],
    outputs: [EXEC_OUT],
    config: [
      { key: 'color', label: "Couleur de l'embed", type: 'text', placeholder: '#5865F2', defaultValue: '#5865F2' },
    ],
  },
  {
    type: 'AddRole',
    label: 'Ajouter un rôle',
    category: 'action',
    description: 'Attribue un rôle à un membre.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'role', label: 'Rôle', type: 'Role' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'RemoveRole',
    label: 'Retirer un rôle',
    category: 'action',
    description: 'Retire un rôle à un membre.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'role', label: 'Rôle', type: 'Role' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'SetNickname',
    label: 'Changer le surnom',
    category: 'action',
    description: 'Modifie le surnom d\'un membre sur le serveur.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'nickname', label: 'Surnom', type: 'String' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'TimeoutMember',
    label: 'Exclure temporairement',
    category: 'action',
    description: 'Applique une exclusion temporaire à un membre.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'minutes', label: 'Minutes', type: 'Number' },
      { id: 'reason', label: 'Motif', type: 'String', optional: true },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'KickMember',
    label: 'Expulser',
    category: 'action',
    description: 'Expulse un membre du serveur.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'reason', label: 'Motif', type: 'String', optional: true },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'DeleteMessage',
    label: 'Supprimer un message',
    category: 'action',
    description: 'Supprime un message existant.',
    inputs: [
      EXEC_IN,
      { id: 'message', label: 'Message', type: 'Message' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'AddReaction',
    label: 'Réagir à un message',
    category: 'action',
    description: 'Ajoute une réaction à un message.',
    inputs: [
      EXEC_IN,
      { id: 'message', label: 'Message', type: 'Message' },
      { id: 'emoji', label: 'Émoji', type: 'String' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'PinMessage',
    label: 'Épingler un message',
    category: 'action',
    description: 'Épingle un message dans son salon.',
    inputs: [
      EXEC_IN,
      { id: 'message', label: 'Message', type: 'Message' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'LockChannel',
    label: 'Verrouiller un salon',
    category: 'action',
    description: 'Retire à tout le monde le droit d\'écrire dans un salon. Les rôles autorisés explicitement continuent d\'écrire.',
    inputs: [EXEC_IN, { id: 'channel', label: 'Salon', type: 'Channel' }],
    outputs: [EXEC_OUT],
  },
  {
    type: 'UnlockChannel',
    label: 'Déverrouiller un salon',
    category: 'action',
    description: 'Lève l\'interdiction d\'écrire posée sur tout le monde, y compris si elle ne venait pas d\'une automatisation.',
    inputs: [EXEC_IN, { id: 'channel', label: 'Salon', type: 'Channel' }],
    outputs: [EXEC_OUT],
  },
  {
    type: 'SetSlowmode',
    label: 'Régler le mode lent',
    category: 'action',
    description: 'Impose un délai entre deux messages d\'un même membre. 0 le désactive.',
    inputs: [
      EXEC_IN,
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'seconds', label: 'Délai (secondes)', type: 'Number' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'CreateThread',
    label: 'Ouvrir un fil',
    category: 'action',
    description: 'Ouvre un fil de discussion dans un salon, ou sous un message de ce salon quand il est indiqué.',
    inputs: [
      EXEC_IN,
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'name', label: 'Nom du fil', type: 'String' },
      { id: 'message', label: 'Sous le message', type: 'Message', optional: true },
    ],
    outputs: [EXEC_OUT, { id: 'thread', label: 'Fil créé', type: 'Channel' }],
  },
  {
    type: 'BanMember',
    label: 'Bannir',
    category: 'action',
    description: 'Bannit un membre du serveur, définitivement ou pour une durée donnée.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'days', label: 'Jours', type: 'Number', optional: true },
      { id: 'reason', label: 'Motif', type: 'String', optional: true },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'CreateTicket',
    label: 'Ouvrir un ticket',
    category: 'action',
    description: 'Ouvre un ticket au nom d\'un membre. Le type (son nom ou son identifiant) choisit la catégorie et le rôle staff ; sans type, ceux du serveur. Le nom du salon accepte les variables.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'subject', label: 'Sujet', type: 'String' },
      { id: 'type', label: 'Type de ticket', type: 'String', optional: true },
      { id: 'name', label: 'Nom du salon', type: 'String', optional: true },
    ],
    outputs: [EXEC_OUT, { id: 'channel', label: 'Salon créé', type: 'Channel' }],
  },
  {
    type: 'RenameChannel',
    label: 'Renommer un salon',
    category: 'action',
    description: 'Renomme un salon, par exemple pour marquer l\'état d\'un ticket (pris en charge, en attente, validé). Discord limite à deux renommages par salon toutes les dix minutes.',
    inputs: [
      EXEC_IN,
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'name', label: 'Nouveau nom', type: 'String' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'ReplyToMessage',
    label: 'Répondre à un message',
    category: 'action',
    description: 'Répond à un message dans son salon. Si le message a été supprimé entre-temps, la réponse est postée sans citation.',
    inputs: [
      EXEC_IN,
      { id: 'message', label: 'Message', type: 'Message' },
      { id: 'text', label: 'Texte', type: 'String' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'AddTemporaryRole',
    label: 'Donner un rôle temporaire',
    category: 'action',
    description: 'Attribue un rôle et le retire à l\'échéance. Un membre qui avait déjà le rôle le garde : seul un rôle donné par cette action est retiré.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'role', label: 'Rôle', type: 'Role' },
      { id: 'minutes', label: 'Durée (minutes)', type: 'Number' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'GiveCoins',
    label: 'Donner des pièces',
    category: 'action',
    description: 'Crédite des pièces sur le solde d\'un membre. Échoue si le module Économie est désactivé.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'amount', label: 'Montant', type: 'Number' },
    ],
    outputs: [EXEC_OUT, { id: 'balance', label: 'Nouveau solde', type: 'Number' }],
  },
  {
    type: 'RemoveCoins',
    label: 'Retirer des pièces',
    category: 'action',
    description: 'Retire des pièces du solde d\'un membre, sans descendre sous zéro. Échoue si le module Économie est désactivé.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'amount', label: 'Montant', type: 'Number' },
    ],
    outputs: [EXEC_OUT, { id: 'balance', label: 'Nouveau solde', type: 'Number' }],
  },
  {
    type: 'GiveXp',
    label: 'Donner de l\'XP',
    category: 'action',
    description: 'Crédite de l\'XP de niveau à un membre, avec passage de niveau et rôles de récompense. Échoue si le module Leveling est désactivé.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'amount', label: 'XP', type: 'Number' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'AddMemberNote',
    label: 'Ajouter une note au membre',
    category: 'action',
    description: 'Ajoute une ligne datée à la note de modération du membre. Au-delà de 1000 caractères, les plus anciennes lignes automatiques sont retirées ; le texte du staff n\'est jamais effacé, et l\'action échoue si lui seul remplit la note.',
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'text', label: 'Note', type: 'String' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'KeepMessage',
    label: 'Tenir un message à jour',
    category: 'action',
    description:
      "Publie un message au premier passage, puis le modifie à chaque passage suivant au lieu d'en envoyer un nouveau. Idéal pour un compteur ou un classement. S'il est supprimé ou si le salon change, un nouveau message est publié.",
    inputs: [
      EXEC_IN,
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'text', label: 'Texte', type: 'String' },
    ],
    outputs: [EXEC_OUT, { id: 'message', label: 'Message', type: 'Message' }],
  },
  {
    type: 'SendLogMessage',
    label: 'Écrire dans les logs',
    category: 'action',
    description: 'Poste un message dans le salon de logs du serveur. Échoue si aucun salon de logs n\'est configuré.',
    inputs: [
      EXEC_IN,
      { id: 'text', label: 'Texte', type: 'String' },
    ],
    outputs: [EXEC_OUT],
  },
  {
    type: 'AddToVariable',
    label: 'Ajouter à une variable',
    category: 'action',
    description:
      "Ajoute un nombre (négatif pour retirer) à une variable du serveur, partagée par toutes ses automatisations. Avec un membre, la variable lui est propre ; sans, elle vaut pour tout le serveur.",
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member', optional: true },
      { id: 'amount', label: 'Nombre', type: 'Number' },
    ],
    outputs: [EXEC_OUT, { id: 'value', label: 'Nouvelle valeur', type: 'Number' }],
    config: [{ key: 'name', label: 'Nom de la variable', type: 'text', defaultValue: '', placeholder: 'points' }],
  },
  {
    type: 'SetVariable',
    label: 'Définir une variable',
    category: 'action',
    description:
      "Remplace la valeur d'une variable du serveur. Avec un membre, la variable lui est propre ; sans, elle vaut pour tout le serveur.",
    inputs: [
      EXEC_IN,
      { id: 'member', label: 'Membre', type: 'Member', optional: true },
      { id: 'amount', label: 'Valeur', type: 'Number' },
    ],
    outputs: [EXEC_OUT, { id: 'value', label: 'Nouvelle valeur', type: 'Number' }],
    config: [{ key: 'name', label: 'Nom de la variable', type: 'text', defaultValue: '', placeholder: 'points' }],
  },
];

// ============================================================================
// DONNÉES - constantes, sélecteurs et accesseurs
// ============================================================================

const DATA: NodeDef[] = [
  {
    type: 'ConstText',
    label: 'Texte',
    category: 'data',
    description: 'Une valeur texte fixe.',
    inputs: [],
    outputs: [{ id: 'value', label: 'Valeur', type: 'String' }],
    config: [{ key: 'value', label: 'Texte', type: 'textarea', defaultValue: '' }],
  },
  {
    type: 'ConstNumber',
    label: 'Nombre',
    category: 'data',
    description: 'Une valeur numérique fixe.',
    inputs: [],
    outputs: [{ id: 'value', label: 'Valeur', type: 'Number' }],
    config: [{ key: 'value', label: 'Nombre', type: 'number', defaultValue: 0 }],
  },
  {
    type: 'ConstBoolean',
    label: 'Booléen',
    category: 'data',
    description: 'Vrai ou faux.',
    inputs: [],
    outputs: [{ id: 'value', label: 'Valeur', type: 'Boolean' }],
    config: [{ key: 'value', label: 'Vrai ?', type: 'boolean', defaultValue: false }],
  },
  {
    type: 'FormatText',
    label: 'Texte composé',
    category: 'data',
    description: 'Un texte dans lequel des valeurs du contexte viennent s\'insérer.',
    // Les entrées sont dérivées des emplacements déclarés en configuration :
    // un texte « Bienvenue {slot0} » n'a qu'une entrée, deux jetons en créent
    // deux. Passer par `resolveNodeInputs` est donc obligatoire pour ce nœud.
    inputs: [],
    outputs: [{ id: 'value', label: 'Valeur', type: 'String' }],
    config: [
      { key: 'template', label: 'Texte', type: 'textarea', defaultValue: '' },
      { key: 'slots', label: 'Emplacements', type: 'slots', defaultValue: [] },
    ],
  },
  {
    type: 'SelectRole',
    label: 'Un rôle',
    category: 'data',
    description: 'Un rôle choisi parmi ceux du serveur.',
    inputs: [],
    outputs: [{ id: 'role', label: 'Rôle', type: 'Role' }],
    config: [{ key: 'roleId', label: 'Rôle', type: 'role' }],
  },
  {
    type: 'SelectChannel',
    label: 'Un salon',
    category: 'data',
    description: 'Un salon choisi parmi ceux du serveur.',
    inputs: [],
    outputs: [{ id: 'channel', label: 'Salon', type: 'Channel' }],
    config: [{ key: 'channelId', label: 'Salon', type: 'channel' }],
  },
  {
    type: 'MemberInfo',
    label: 'Infos du membre',
    category: 'data',
    description: 'Expose les propriétés d\'un membre.',
    inputs: [{ id: 'member', label: 'Membre', type: 'Member' }],
    outputs: [
      { id: 'displayName', label: 'Pseudo', type: 'String' },
      { id: 'tag', label: 'Tag', type: 'String' },
      { id: 'id', label: 'Identifiant', type: 'String' },
      { id: 'accountAgeDays', label: 'Âge du compte (j)', type: 'Number' },
      { id: 'joinedDaysAgo', label: 'Arrivé il y a (j)', type: 'Number' },
      { id: 'isBot', label: 'Est un bot', type: 'Boolean' },
      { id: 'hasAvatar', label: 'A une photo de profil', type: 'Boolean' },
      { id: 'riskScore', label: 'Score de risque (0-100)', type: 'Number' },
      { id: 'roles', label: 'Rôles', type: 'List', itemType: 'Role' },
      { id: 'serverTag', label: 'Tag de serveur affiché', type: 'String' },
      { id: 'hasServerTag', label: 'Porte le tag du serveur', type: 'Boolean' },
      { id: 'isBooster', label: 'Booste le serveur', type: 'Boolean' },
      { id: 'isAdmin', label: 'Est administrateur', type: 'Boolean' },
      { id: 'roleCount', label: 'Nombre de rôles', type: 'Number' },
      { id: 'level', label: "Niveau d'XP", type: 'Number' },
    ],
  },
  {
    type: 'MessageInfo',
    label: 'Infos du message',
    category: 'data',
    description: 'Expose les propriétés d\'un message.',
    inputs: [{ id: 'message', label: 'Message', type: 'Message' }],
    outputs: [
      { id: 'content', label: 'Contenu', type: 'String' },
      { id: 'author', label: 'Auteur', type: 'Member' },
      { id: 'channel', label: 'Salon', type: 'Channel' },
      { id: 'length', label: 'Longueur', type: 'Number' },
      { id: 'hasLink', label: 'Contient un lien', type: 'Boolean' },
      { id: 'hasAttachment', label: 'A une pièce jointe', type: 'Boolean' },
      { id: 'hasMention', label: 'Contient une mention', type: 'Boolean' },
    ],
  },
  {
    type: 'ChannelInfo',
    label: 'Infos du salon',
    category: 'data',
    description: 'Expose les propriétés d\'un salon.',
    inputs: [{ id: 'channel', label: 'Salon', type: 'Channel' }],
    outputs: [
      { id: 'name', label: 'Nom', type: 'String' },
      { id: 'id', label: 'Identifiant', type: 'String' },
      { id: 'categoryName', label: 'Catégorie', type: 'String' },
    ],
  },
  {
    /**
     * Valeurs calculées au déclenchement et transportées avec l'exécution : une
     * reprise après « Attendre » relit les mêmes, sans recompter.
     */
    type: 'RunInfo',
    label: 'Fréquence du membre',
    category: 'data',
    description: 'Nombre de déclenchements de cette automatisation pour le membre du déclencheur, celui en cours compris. Vaut 0 sans membre.',
    inputs: [],
    outputs: [
      { id: 'memberToday', label: 'Déclenchements aujourd\'hui', type: 'Number' },
      { id: 'memberThisHour', label: 'Déclenchements cette heure-ci', type: 'Number' },
    ],
  },
  {
    type: 'GetVariable',
    label: "Valeur d'une variable",
    category: 'data',
    description:
      "Lit une variable du serveur. Avec un membre branché, sa variable à lui ; sans, celle de tout le serveur. Vaut 0 tant qu'elle n'a jamais été écrite.",
    inputs: [{ id: 'member', label: 'Membre', type: 'Member', optional: true }],
    outputs: [{ id: 'value', label: 'Valeur', type: 'Number' }],
    config: [{ key: 'name', label: 'Nom de la variable', type: 'text', defaultValue: '', placeholder: 'points' }],
  },
  {
    type: 'RankingInfo',
    label: 'Classements du serveur',
    category: 'data',
    description: "Les trois premiers membres du mois (messages, vocal, remerciements) et du classement d'XP, prêts à insérer dans un texte. Vide quand personne n'est classé.",
    inputs: [],
    outputs: [
      { id: 'topMessagesMonth', label: 'Top 3 messages du mois', type: 'String' },
      { id: 'topVoiceMonth', label: 'Top 3 vocal du mois', type: 'String' },
      { id: 'topThanksMonth', label: 'Top 3 remerciements du mois', type: 'String' },
      { id: 'topXp', label: 'Top 3 XP', type: 'String' },
    ],
  },
  {
    type: 'GuildInfo',
    label: 'Infos du serveur',
    category: 'data',
    description: 'Expose les propriétés du serveur.',
    inputs: [],
    outputs: [
      { id: 'name', label: 'Nom', type: 'String' },
      { id: 'memberCount', label: 'Nombre de membres', type: 'Number' },
      { id: 'hour', label: 'Heure (0-23)', type: 'Number' },
      { id: 'weekday', label: 'Jour de la semaine', type: 'String' },
      { id: 'isWeekend', label: 'Est le week-end', type: 'Boolean' },
    ],
  },
];

// ============================================================================
// LOGIQUE - opérateurs et conditions
// ============================================================================

const LOGIC: NodeDef[] = [
  {
    type: 'HasRole',
    label: 'Possède le rôle',
    category: 'logic',
    description: 'Vrai si le membre possède le rôle indiqué.',
    inputs: [
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'role', label: 'Rôle', type: 'Role' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
  },
  {
    type: 'HasAnyRole',
    label: 'Possède un des rôles',
    category: 'logic',
    description: 'Vrai si le membre possède au moins un des rôles, donnés par leurs identifiants séparés par des virgules.',
    inputs: [
      { id: 'member', label: 'Membre', type: 'Member' },
      { id: 'roles', label: 'Identifiants des rôles', type: 'String' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
  },
  {
    type: 'TextStartsWith',
    label: 'Texte commence par',
    category: 'logic',
    description: 'Vrai si le texte commence par le fragment, sans tenir compte de la casse.',
    inputs: [
      { id: 'text', label: 'Texte', type: 'String' },
      { id: 'search', label: 'Début', type: 'String' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
  },
  {
    type: 'ChannelEquals',
    label: 'Salon est',
    category: 'logic',
    description: 'Vrai si les deux salons sont le même.',
    inputs: [
      { id: 'a', label: 'Salon', type: 'Channel' },
      { id: 'b', label: 'Comparé à', type: 'Channel' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
  },
  {
    type: 'TextContains',
    label: 'Texte contient',
    category: 'logic',
    description: 'Vrai si le texte contient le fragment recherché.',
    inputs: [
      { id: 'text', label: 'Texte', type: 'String' },
      { id: 'search', label: 'Recherche', type: 'String' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
    config: [{ key: 'caseSensitive', label: 'Sensible à la casse', type: 'boolean', defaultValue: false }],
  },
  {
    type: 'TextEquals',
    label: 'Texte est égal à',
    category: 'logic',
    description: 'Vrai si les deux textes sont identiques.',
    inputs: [
      { id: 'a', label: 'Texte', type: 'String' },
      { id: 'b', label: 'Comparé à', type: 'String' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
    config: [{ key: 'caseSensitive', label: 'Sensible à la casse', type: 'boolean', defaultValue: false }],
  },
  {
    type: 'Compare',
    label: 'Comparer',
    category: 'logic',
    description: 'Compare deux nombres.',
    inputs: [
      { id: 'a', label: 'A', type: 'Number' },
      { id: 'b', label: 'B', type: 'Number' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
    config: [{
      key: 'operator',
      label: 'Opérateur',
      type: 'select',
      defaultValue: 'gt',
      options: [
        { value: 'gt', label: 'A > B' },
        { value: 'gte', label: 'A ≥ B' },
        { value: 'lt', label: 'A < B' },
        { value: 'lte', label: 'A ≤ B' },
        { value: 'eq', label: 'A = B' },
        { value: 'neq', label: 'A ≠ B' },
      ],
    }],
  },
  {
    type: 'Logic',
    label: 'ET / OU',
    category: 'logic',
    description: 'Combine deux booléens.',
    inputs: [
      { id: 'a', label: 'A', type: 'Boolean' },
      { id: 'b', label: 'B', type: 'Boolean' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
    config: [{
      key: 'operator',
      label: 'Opérateur',
      type: 'select',
      defaultValue: 'and',
      options: [{ value: 'and', label: 'ET' }, { value: 'or', label: 'OU' }],
    }],
  },
  {
    type: 'Not',
    label: 'NON',
    category: 'logic',
    description: 'Inverse un booléen.',
    inputs: [{ id: 'value', label: 'Valeur', type: 'Boolean' }],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Boolean' }],
  },
  {
    type: 'Concat',
    label: 'Concaténer',
    category: 'logic',
    description: 'Assemble deux textes.',
    inputs: [
      { id: 'a', label: 'A', type: 'String' },
      { id: 'b', label: 'B', type: 'String' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'String' }],
    config: [{ key: 'separator', label: 'Séparateur', type: 'text', defaultValue: '' }],
  },
  {
    type: 'TextLength',
    label: 'Longueur du texte',
    category: 'logic',
    description: 'Nombre de caractères d\'un texte.',
    inputs: [{ id: 'text', label: 'Texte', type: 'String' }],
    outputs: [{ id: 'result', label: 'Longueur', type: 'Number' }],
  },
  {
    type: 'Math',
    label: 'Calcul',
    category: 'logic',
    description: 'Opération arithmétique entre deux nombres.',
    inputs: [
      { id: 'a', label: 'A', type: 'Number' },
      { id: 'b', label: 'B', type: 'Number' },
    ],
    outputs: [{ id: 'result', label: 'Résultat', type: 'Number' }],
    config: [{
      key: 'operator',
      label: 'Opération',
      type: 'select',
      defaultValue: 'add',
      options: [
        { value: 'add', label: 'A + B' },
        { value: 'sub', label: 'A − B' },
        { value: 'mul', label: 'A × B' },
        { value: 'div', label: 'A ÷ B' },
      ],
    }],
  },
  {
    type: 'ListLength',
    label: 'Taille de la liste',
    category: 'logic',
    description: 'Nombre d\'éléments d\'une liste.',
    inputs: [{ id: 'list', label: 'Liste', type: 'List' }],
    outputs: [{ id: 'result', label: 'Taille', type: 'Number' }],
  },
];

// ============================================================================
// REGISTRE
// ============================================================================

/**
 * Nombre de jours d'un déclencheur d'ancienneté ou d'inactivité, `null` s'il
 * manque ou sort des bornes.
 */
export function readMemberDays(graph: WorkflowGraph): number | null {
  const trigger = graph.nodes.find((node) => isMemberDaysTrigger(node.type));
  if (!trigger) return null;
  const days = Number(trigger.config?.days);
  return Number.isInteger(days) && days >= 1 && days <= MAX_MEMBER_DAYS ? days : null;
}

/**
 * Palier réglé sur le déclencheur d'un graphe, ramené dans ses bornes ; la
 * valeur par défaut quand il n'est pas un nombre. `null` pour un déclencheur
 * sans palier.
 */
export function readTriggerThreshold(graph: WorkflowGraph): number | null {
  const trigger = graph.nodes.find((node) => getNodeDef(node.type)?.category === 'trigger');
  const field = trigger ? getNodeDef(trigger.type)?.config?.find((entry) => entry.key === TRIGGER_THRESHOLD_KEY) : undefined;
  if (!trigger || !field) return null;
  const min = field.min ?? 1;
  const max = field.max ?? Number.MAX_SAFE_INTEGER;
  const raw = trigger.config?.[TRIGGER_THRESHOLD_KEY];
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : Number(field.defaultValue);
  return Math.min(max, Math.max(min, Math.round(value)));
}

/**
 * Salons retenus par le filtre du déclencheur d'un graphe. Vide quand le
 * déclencheur n'en propose pas : une valeur restée dans la configuration après
 * un changement de déclencheur ne filtre rien.
 */
export function readTriggerChannelFilter(graph: WorkflowGraph): string[] {
  const trigger = graph.nodes.find((node) => getNodeDef(node.type)?.category === 'trigger');
  if (!trigger) return [];
  if (!getNodeDef(trigger.type)?.config?.some((field) => field.key === TRIGGER_CHANNEL_FILTER_KEY)) return [];

  const raw = trigger.config?.[TRIGGER_CHANNEL_FILTER_KEY];
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string' && id !== '') : [];
}

/**
 * Rôles retenus par le filtre du déclencheur d'un graphe, avec les mêmes
 * garde-fous que le filtre de salons.
 */
export function readTriggerRoleFilter(graph: WorkflowGraph): string[] {
  const trigger = graph.nodes.find((node) => getNodeDef(node.type)?.category === 'trigger');
  if (!trigger) return [];
  if (!getNodeDef(trigger.type)?.config?.some((field) => field.key === TRIGGER_ROLE_FILTER_KEY)) return [];

  const raw = trigger.config?.[TRIGGER_ROLE_FILTER_KEY];
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string' && id !== '') : [];
}

/** Texte d'un filtre du déclencheur, vide quand le déclencheur ne le propose pas. */
function readTriggerTextFilter(graph: WorkflowGraph, key: string): string {
  const trigger = graph.nodes.find((node) => getNodeDef(node.type)?.category === 'trigger');
  if (!trigger) return '';
  if (!getNodeDef(trigger.type)?.config?.some((field) => field.key === key)) return '';

  const raw = trigger.config?.[key];
  return typeof raw === 'string' ? raw : '';
}

const SNOWFLAKE = /\d{17,20}/g;

/**
 * Identifiants de messages d'un filtre saisi à la main. Un lien de message
 * contient aussi le serveur et le salon : seul le dernier identifiant de
 * chaque lien est le message.
 */
export function parseMessageFilter(text: string): string[] {
  const ids = text
    .split(/[\s,;]+/)
    .map((token) => token.match(SNOWFLAKE)?.at(-1))
    .filter((id): id is string => Boolean(id));
  return [...new Set(ids)];
}

/**
 * Forme comparable d'un émoji. Discord ne transmet que le nom d'un émoji
 * personnalisé, alors que l'admin colle souvent `<:kekw:123>` ou tape
 * `:kekw:`. Le sélecteur de variante (U+FE0F) est retiré des deux côtés :
 * un cœur collé depuis un clavier le porte souvent, celui renvoyé par
 * Discord non, et ils ne se différencient que par lui.
 */
export function normalizeEmoji(raw: string): string {
  const trimmed = raw.trim();
  const custom = trimmed.match(/^<a?:(\w+):\d+>$/) ?? trimmed.match(/^:(\w+):$/);
  return (custom ? custom[1] : trimmed).replace(/\uFE0F/g, '');
}

/**
 * Émojis d'un filtre saisi à la main. Des émojis Unicode collés sans espace
 * sont découpés en caractères visibles ; un nom sans deux-points
 * désigne un émoji personnalisé.
 */
export function parseEmojiFilter(text: string): string[] {
  const spaced = text.replace(/<a?:\w+:\d+>/g, (custom) => ` ${custom} `);
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const emojis: string[] = [];

  for (const token of spaced.split(/[\s,;]+/)) {
    if (!token) continue;
    if (/^<a?:\w+:\d+>$/.test(token) || /^:?\w+:?$/.test(token)) {
      emojis.push(normalizeEmoji(token.replace(/^:?(\w+):?$/, ':$1:')));
      continue;
    }
    for (const { segment } of segmenter.segment(token)) emojis.push(normalizeEmoji(segment));
  }

  return [...new Set(emojis.filter(Boolean))];
}

export function readTriggerMessageFilter(graph: WorkflowGraph): string[] {
  return parseMessageFilter(readTriggerTextFilter(graph, TRIGGER_MESSAGE_FILTER_KEY));
}

export function readTriggerEmojiFilter(graph: WorkflowGraph): string[] {
  return parseEmojiFilter(readTriggerTextFilter(graph, TRIGGER_EMOJI_FILTER_KEY));
}

export function readTriggerButtonFilter(graph: WorkflowGraph): string[] {
  return parseButtonKeyFilter(readTriggerTextFilter(graph, TRIGGER_BUTTON_FILTER_KEY));
}

export const NODE_CATALOG: NodeDef[] = [...TRIGGERS, ...FLOW, ...ACTIONS, ...DATA, ...LOGIC];

const BY_TYPE = new Map(NODE_CATALOG.map((def) => [def.type, def]));

export function getNodeDef(type: string): NodeDef | undefined {
  return BY_TYPE.get(type);
}

/**
 * Un nœud n'est disponible que si le module dont il dépend n'est pas retiré du
 * produit. Le test de pause est passé en paramètre : ce paquet ne dépend pas
 * du registre des modules, que le bot comme le dashboard importent déjà.
 */
export function isNodeAvailable(type: string, isModulePaused: (key: string | undefined) => boolean): boolean {
  return !isModulePaused(getNodeDef(type)?.module);
}

export function isTriggerNode(type: string): boolean {
  return getNodeDef(type)?.category === 'trigger';
}

/** Types d'événements du bus effectivement utilisés par au moins un déclencheur. */
export function triggerEventNames(): string[] {
  return [...new Set(TRIGGERS.map((def) => def.event).filter((e): e is string => Boolean(e)))];
}

/**
 * Sorties d'exécution d'un nœud, configuration comprise.
 *
 * Le nœud Switch fait exception : ses sorties dépendent des cas saisis par
 * l'utilisateur, elles ne peuvent donc pas être déclarées statiquement.
 */
export function resolveExecOutputs(type: string, config?: Record<string, unknown>): PortDef[] {
  const def = getNodeDef(type);
  if (!def) return [];

  if (type === 'Switch') {
    const cases = Array.isArray(config?.cases) ? (config.cases as unknown[]) : [];
    const caseOutputs: PortDef[] = cases
      .filter((value): value is string => typeof value === 'string' && value.length > 0)
      .map((value, index) => ({ id: `case-${index}`, label: value, type: 'Exec' as const }));
    return [...caseOutputs, { id: 'default', label: 'Sinon', type: 'Exec' }];
  }

  return def.outputs.filter((port) => port.type === 'Exec');
}

/**
 * Ports d'entrée effectifs d'un nœud, une fois sa configuration prise en compte.
 *
 * Seul `FormatText` a des entrées variables : une par emplacement de son texte.
 * L'éditeur, la validation et le moteur doivent passer par ici plutôt que par
 * `def.inputs`, sinon un texte composé apparaîtrait sans aucune entrée.
 */
export function resolveNodeInputs(node: WorkflowNode): PortDef[] {
  const def = getNodeDef(node.type);
  if (!def) return [];

  if (node.type === 'FormatText') {
    const slots = Array.isArray(node.config?.slots) ? (node.config.slots as TextSlot[]) : [];
    return [
      ...def.inputs,
      ...slots
        .filter((slot) => slot && typeof slot.id === 'string')
        .map((slot) => ({ id: slot.id, label: slot.label || slot.id, type: 'String' as const })),
    ];
  }

  return def.inputs;
}

/**
 * Type effectif du port « Élément » d'un ForEach, déduit de la liste branchée
 * sur son entrée.
 *
 * Sans cette résolution, itérer sur les rôles d'un membre ne servirait à rien :
 * l'élément sortirait en texte et ne pourrait pas alimenter un « Retirer un
 * rôle ». On remonte donc le fil jusqu'au port source pour lire son `itemType`.
 */
function resolveForEachItemType(node: WorkflowNode, graph: WorkflowGraph): PortDataType {
  const listEdge = graph.edges.find((e) => e.target === node.id && e.targetHandle === 'list');
  if (!listEdge) return 'String';

  const sourceNode = graph.nodes.find((n) => n.id === listEdge.source);
  const sourceDef = sourceNode ? getNodeDef(sourceNode.type) : undefined;
  const sourcePort = sourceDef?.outputs.find((p) => p.id === listEdge.sourceHandle);

  return sourcePort?.itemType ?? 'String';
}

/**
 * Ports de sortie effectifs d'un nœud, une fois sa configuration et son
 * câblage pris en compte. C'est cette fonction que doivent utiliser l'éditeur
 * et la validation, jamais `def.outputs` directement.
 */
export function resolveNodeOutputs(node: WorkflowNode, graph?: WorkflowGraph): PortDef[] {
  const def = getNodeDef(node.type);
  if (!def) return [];

  if (node.type === 'Switch') {
    return [
      ...def.outputs.filter((port) => port.type !== 'Exec'),
      ...resolveExecOutputs(node.type, node.config),
    ];
  }

  if (node.type === 'ForEach' && graph) {
    const itemType = resolveForEachItemType(node, graph);
    return def.outputs.map((port) => (port.id === 'item' ? { ...port, type: itemType } : port));
  }

  return def.outputs;
}
