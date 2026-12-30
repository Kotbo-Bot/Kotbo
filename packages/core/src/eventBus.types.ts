/**
 * Kotbo Internal Event Bus - Type definitions
 *
 * Each domain module publishes and subscribes to typed events.
 * Phase 1: in-process EventEmitter (same bot instance)
 * Phase 2: Redis Pub/Sub (multi-process, multi-bot split)
 */

// ── Message Events ──────────────────────────────────────────────
export interface MessageNewEvent {
  guildId: string;
  channelId: string;
  authorId: string;
  authorTag: string;
  content: string;
  isBot: boolean;
  isCommand: boolean;
  hasReference: boolean;
  messageId: string;
  attachmentCount: number;
  isInteraction: boolean;
  timestamp: number;
}

export interface MessageDeleteEvent {
  guildId: string;
  channelId: string;
  authorId: string | null;
  authorTag: string | null;
  messageId: string;
  content: string | null;
  timestamp: number;
}

export interface MessageUpdateEvent {
  guildId: string;
  channelId: string;
  authorId: string | null;
  messageId: string;
  oldContent: string | null;
  newContent: string | null;
  /**
   * Date de la dernière modification du texte. Discord publie aussi une mise à
   * jour quand il ajoute l'aperçu d'un lien ou qu'un message est épinglé : sans
   * modification récente, ce n'est pas une édition.
   */
  editedTimestamp?: number | null;
  timestamp: number;
}

// ── Voice Events ────────────────────────────────────────────────
export interface VoiceJoinEvent {
  guildId: string;
  userId: string;
  channelId: string;
  channelName: string | null;
  timestamp: number;
}

export interface VoiceLeaveEvent {
  guildId: string;
  userId: string;
  channelId: string;
  channelName: string | null;
  durationMs: number | null;
  joinTimestamp: number | null;
  timestamp: number;
}

export interface VoiceMoveEvent {
  guildId: string;
  userId: string;
  fromChannelId: string;
  fromChannelName: string | null;
  toChannelId: string;
  toChannelName: string | null;
  joinTimestamp: number | null;
  timestamp: number;
}

// ── Member Events ───────────────────────────────────────────────
export interface MemberJoinEvent {
  guildId: string;
  userId: string;
  userTag: string;
  isBot: boolean;
  timestamp: number;
}

/**
 * Arrivée dont l'invitation utilisée a pu être identifiée.
 *
 * Distinct de `member:join` parce que cette identification n'est pas gratuite :
 * elle se déduit d'un différentiel de compteurs d'invitations, et ce
 * différentiel se consomme. Un second détecteur qui rejouerait la comparaison
 * ne verrait plus rien. L'événement est donc publié par le seul endroit qui la
 * calcule, et tous ceux qui ont besoin de la provenance s'y abonnent.
 *
 * Publié après `member:join`, et seulement quand une invitation a été
 * identifiée : une arrivée par URL personnalisée ou par découverte n'en produit
 * pas.
 */
export interface MemberJoinInviteEvent {
  guildId: string;
  userId: string;
  userTag: string;
  isBot: boolean;
  inviteCode: string;
  inviterId: string | null;
  timestamp: number;
}

export interface MemberLeaveEvent {
  guildId: string;
  userId: string;
  userTag: string;
  isBot: boolean;
  timestamp: number;
}

export interface MemberUpdateEvent {
  guildId: string;
  userId: string;
  oldNickname: string | null;
  newNickname: string | null;
  addedRoles: string[];
  removedRoles: string[];
  isBoosting: boolean;
  timestamp: number;
}

export interface MemberTagEvent {
  guildId: string;
  userId: string;
  userTag: string;
  oldGuildId: string | null;
  oldTag: string | null;
  oldBadge: string | null;
  newGuildId: string | null;
  newTag: string | null;
  newBadge: string | null;
  isOwnGuild: boolean;
  timestamp: number;
}

// ── Moderation Events ───────────────────────────────────────────
export interface SanctionAppliedEvent {
  guildId: string;
  targetId: string;
  targetTag: string;
  moderatorId: string;
  moderatorTag: string;
  /** Reprend l'énumération Prisma `SanctionType` sans la traduire. */
  type: 'WARN' | 'KICK' | 'TIMEOUT' | 'TEMP_BAN' | 'BAN' | 'SOFTBAN' | 'JAIL';
  reason: string | null;
  duration: number | null;
  sanctionId: string | null;
  timestamp: number;
}

/**
 * Sanction levée. Publiée depuis les événements Discord (débannissement, fin
 * d'exclusion temporaire retirée à la main) : toutes les sources y passent,
 * dashboard, commandes ou Discord lui-même. Discord ne signale pas la fin
 * naturelle d'une exclusion temporaire, ni qui a levé la sanction.
 */
export interface SanctionRevokedEvent {
  guildId: string;
  targetId: string;
  targetTag?: string | null;
  moderatorId: string;
  type: 'UNBAN' | 'UNTIMEOUT' | 'UNMUTE' | 'UNWARN';
  sanctionId: string | null;
  timestamp: number;
}

export interface AutoModTriggeredEvent {
  guildId: string;
  userId: string;
  channelId: string;
  rule: string;
  matchedContent: string | null;
  /** CENSOR : passages masqués, message republié sous l'identité du membre. */
  action: 'DELETE' | 'WARN' | 'TIMEOUT' | 'LOG' | 'CENSOR';
  timestamp: number;
}

/** Vérification passée : parcours web de la vérification de sécurité, ou captcha d'arrivée. */
export interface VerificationPassedEvent {
  guildId: string;
  userId: string;
  method: 'SECURITY' | 'CAPTCHA';
  timestamp: number;
}

/** Détection AegisAI enregistrée, qu'elle ait été traitée seule ou laissée au staff. */
export interface AegisAlertEvent {
  guildId: string;
  detectionId: string;
  userId: string;
  channelId: string;
  category: 'TOXIC' | 'HARASSMENT' | 'CONFLICT' | 'DISTRESS';
  /** Score de 0 à 100 ; null quand la catégorie n'en a pas (harcèlement, conflit). */
  score: number | null;
  /** AUTO : AegisAI a agi seul ; PENDING : l'alerte attend le staff. */
  status: string;
  timestamp: number;
}

// ── Reaction / Thread Events ────────────────────────────────────
export interface ReactionAddEvent {
  guildId: string;
  channelId: string;
  userId: string;
  messageId: string;
  emoji: string;
  /** Message d'un bot (panneaux, rôles à réaction) ; faux si l'auteur n'est pas en cache. */
  messageAuthorIsBot?: boolean;
  messageAuthorId?: string;
  /**
   * Nombre de cette réaction sur le message avant et après l'ajout, pour le
   * déclencheur « Palier de réactions ». Absent au retrait.
   */
  before?: number;
  after?: number;
  timestamp: number;
}

export type ReactionRemoveEvent = ReactionAddEvent;

export interface ThreadCreateEvent {
  guildId: string;
  channelId: string;
  threadId: string;
  creatorId: string | null;
  timestamp: number;
}

/** Un membre cesse de booster le serveur. */
export interface MemberUnboostEvent {
  guildId: string;
  userId: string;
  timestamp: number;
}

/** Une exclusion temporaire vient d'être posée (pas prolongée). */
export interface MemberTimeoutEvent {
  guildId: string;
  userId: string;
  /** Échéance de l'exclusion, en millisecondes. */
  until: number;
  timestamp: number;
}

/** Un membre épingle un message : Discord publie alors un avis d'épingle dans le salon. */
export interface MessagePinnedEvent {
  guildId: string;
  channelId: string;
  /** Message épinglé. */
  messageId: string;
  /** Membre qui a épinglé (auteur de l'avis). */
  userId: string;
  timestamp: number;
}

/** Une invitation vers le serveur est créée par un membre. */
export interface InviteCreateEvent {
  guildId: string;
  channelId: string | null;
  code: string;
  inviterId: string;
  /** 0 pour une invitation sans limite d'utilisations. */
  maxUses: number;
  /** Durée de validité en secondes, 0 pour une invitation permanente. */
  maxAge: number;
  timestamp: number;
}

/**
 * Cumul de messages ou de secondes de vocal d'un membre, avant et après une
 * écriture de sa fiche. Les déclencheurs à palier partent quand leur palier
 * tombe entre les deux. Le vocal est publié en heures.
 */
export interface MemberActivityCountedEvent {
  guildId: string;
  userId: string;
  before: number;
  after: number;
  timestamp: number;
}

/** Alerte de santé des salons créée par l'analyse de la nuit. */
export interface ChannelHealthAlertEvent {
  guildId: string;
  channelId: string;
  status: 'OVERLOADED' | 'UNDERUSED' | 'DEAD';
  reason: string;
  messagesPerDay: number;
  /** Kotbo a déjà scindé ou archivé le salon de lui-même. */
  applied: boolean;
  timestamp: number;
}

/** Un membre est payé à la clôture d'un raid du jeu RPG. */
export interface RpgRaidRewardedEvent {
  guildId: string;
  userId: string;
  bossName: string;
  victory: boolean;
  xp: number;
  coins: number;
  timestamp: number;
}

/** Un membre vient à bout du dernier étage d'un donjon du jeu RPG. */
export interface RpgDungeonClearedEvent {
  guildId: string;
  userId: string;
  dungeonName: string;
  floors: number;
  xp: number;
  coins: number;
  firstClear: boolean;
  timestamp: number;
}

/** Prise de pêche du jeu RPG. */
export interface RpgFishCaughtEvent {
  guildId: string;
  userId: string;
  fishName: string;
  rarity: string;
  coins: number;
  xp: number;
  newSpecies: boolean;
  timestamp: number;
}

/** Étages de la tour franchis par un pas d'ascension, avant et après. */
export interface RpgTowerClimbedEvent {
  guildId: string;
  userId: string;
  before: number;
  after: number;
  timestamp: number;
}

/** Chapitre de campagne bouclé. */
export interface RpgCampaignChapterEvent {
  guildId: string;
  userId: string;
  chapterTitle: string;
  /** La campagne entière est terminée. */
  finished: boolean;
  timestamp: number;
}

/** Bâtiment du village de guilde construit ou amélioré. */
export interface RpgGuildBuildingEvent {
  guildId: string;
  userId: string;
  guildName: string;
  buildingName: string;
  level: number;
  cost: number;
  timestamp: number;
}

/** Duel d'arène joué, vu du challenger. */
export interface RpgArenaDuelEvent {
  guildId: string;
  userId: string;
  opponentId: string;
  victory: boolean;
  rating: number;
  streak: number;
  timestamp: number;
}

/** Nombre juste posté dans le salon de comptage, avant et après. */
export interface CountingCountedEvent {
  guildId: string;
  channelId: string;
  userId: string;
  before: number;
  after: number;
  timestamp: number;
}

/** Erreur qui remet le comptage à zéro. */
export interface CountingBrokenEvent {
  guildId: string;
  channelId: string;
  userId: string;
  /** Nombre atteint avant l'erreur. */
  count: number;
  timestamp: number;
}

/** Confession anonyme publiée. L'auteur n'est jamais transporté. */
export interface ConfessionPostedEvent {
  guildId: string;
  channelId: string;
  messageId: string;
  number: number;
  content: string;
  timestamp: number;
}

/** Salon vocal temporaire ouvert par un membre. */
export interface TempVoiceCreatedEvent {
  guildId: string;
  channelId: string;
  userId: string;
  timestamp: number;
}

/** Récompense d'un drop versée à un gagnant. */
export interface DropClaimedEvent {
  guildId: string;
  channelId: string;
  userId: string;
  dropType: string;
  amount: number;
  timestamp: number;
}

/** Tâche du planning passée à « Terminée ». */
export interface StaffTaskCompletedEvent {
  guildId: string;
  taskId: string;
  /** Compte Discord de la personne à qui la tâche était confiée. */
  userId: string;
  title: string;
  priority: string;
  timestamp: number;
}

// ── Channel Events ──────────────────────────────────────────────
export interface ChannelCreateEvent {
  guildId: string;
  channelId: string;
  channelName: string;
  channelType: number;
  timestamp: number;
}

export interface ChannelDeleteEvent {
  guildId: string;
  channelId: string;
  channelName: string;
  channelType: number;
  timestamp: number;
}

// ── Ticket Events ───────────────────────────────────────────────
export interface TicketCreatedEvent {
  /** Ticket anonyme : les webhooks sortants taisent son auteur. */
  anonymous?: boolean;
  guildId: string;
  ticketId: string;
  userId: string;
  userTag: string;
  /** Null en mode MP : la conversation ne vit dans aucun salon du serveur. */
  channelId: string | null;
  ticketTypeId: string | null;
  ticketTypeLabel: string | null;
  subject: string;
  timestamp: number;
}

export interface TicketClosedEvent {
  /** Ticket anonyme : les webhooks sortants taisent son auteur. */
  anonymous?: boolean;
  guildId: string;
  ticketId: string;
  userId: string;
  userTag: string;
  closedById: string;
  claimedById: string | null;
  /** Null quand la conversation ne vit pas dans un salon du serveur du ticket. */
  channelId: string | null;
  ticketTypeId: string | null;
  ticketTypeLabel: string | null;
  subject: string;
  openedAt: number;
  timestamp: number;
}

/** Changement d'état d'un ticket : prise en charge, réouverture, suppression, archivage. */
export interface TicketLifecycleEvent {
  /** Ticket anonyme : les webhooks sortants taisent son auteur. */
  anonymous?: boolean;
  guildId: string;
  ticketId: string;
  userId: string;
  userTag: string;
  /** Le membre du staff (ou le membre lui-même) à l'origine du changement. */
  actorId: string;
  claimedById: string | null;
  channelId: string | null;
  ticketTypeId: string | null;
  ticketTypeLabel: string | null;
  subject: string;
  priority?: string;
  tags?: string[];
  timestamp: number;
}

/** Message écrit dans un ticket. Le texte n'est jamais transporté. */
export interface TicketMessageEvent {
  guildId: string;
  ticketId: string;
  messageId: string;
  authorId: string;
  /** Auteur du ticket, pour savoir s'il a écrit le message. */
  userId: string;
  anonymous: boolean;
  channelId: string | null;
  timestamp: number;
}

export interface TicketParticipantEvent {
  guildId: string;
  ticketId: string;
  targetId: string;
  targetType: 'user' | 'role';
  actorId: string;
  channelId: string | null;
  timestamp: number;
}

/** Commande HelloAsso rattachée à un membre. L'email du payeur n'est jamais transporté. */
export interface HelloAssoPaidEvent {
  guildId: string;
  userId: string;
  orderId: string;
  amountCents: number;
  formSlug: string;
  isMembership: boolean;
  timestamp: number;
}

/** Première note laissée au sondage de satisfaction d'un ticket. */
export interface TicketRatedEvent {
  /** Ticket anonyme : les webhooks sortants taisent son auteur. */
  anonymous?: boolean;
  guildId: string;
  ticketId: string;
  userId: string;
  userTag: string;
  staffId: string | null;
  rating: number;
  channelId: string | null;
  ticketTypeLabel: string | null;
  subject: string;
  timestamp: number;
}

// ── Formulaires et suggestions ─────────────────────────────────

export interface FormSubmittedEvent {
  guildId: string;
  formId: string;
  formName: string;
  submissionId: string;
  /**
   * Null quand l'identité n'est pas garantie par Discord : une page publique
   * sans connexion laisse le navigateur déclarer l'identifiant qu'il veut.
   */
  userId: string | null;
  /** Nom saisi ou fourni par Discord, à afficher seulement. */
  authorName: string;
  /** Dans l'ordre du formulaire, les champs laissés vides en moins. */
  answers: Array<{ label: string; value: string }>;
  timestamp: number;
}

export interface SuggestionCreatedEvent {
  guildId: string;
  suggestionId: string;
  userId: string;
  username: string;
  /** Titre saisi dans la fenêtre de proposition, sinon null. */
  title: string | null;
  /** Catégorie choisie parmi celles du serveur, sinon null. */
  category: string | null;
  content: string;
  channelId: string;
  /** Null quand le bot n'a pas pu poster la suggestion. */
  messageId: string | null;
  timestamp: number;
}

/** Décision du staff : publiée à chaque changement de statut, jamais pour une remise en attente. */
export interface SuggestionResolvedEvent {
  guildId: string;
  suggestionId: string;
  userId: string;
  username: string;
  title: string | null;
  category: string | null;
  content: string;
  status: 'APPROVED' | 'IN_PROGRESS' | 'REJECTED' | 'IMPLEMENTED';
  /** Statut avant cette décision : `PENDING` pour une première décision. */
  previousStatus: 'PENDING' | 'APPROVED' | 'IN_PROGRESS' | 'REJECTED' | 'IMPLEMENTED';
  responseText: string;
  /** Null pour une réponse de l'assistant MCP. */
  respondedById: string | null;
  upvotes: number;
  downvotes: number;
  timestamp: number;
}

/** Une suggestion vient d'atteindre le seuil de votes « pour » du serveur, une seule fois. */
export interface SuggestionThresholdReachedEvent {
  guildId: string;
  suggestionId: string;
  userId: string;
  username: string;
  title: string | null;
  category: string | null;
  content: string;
  upvotes: number;
  downvotes: number;
  threshold: number;
  /** Message public de la suggestion, `null` si l'envoi a échoué. */
  channelId: string | null;
  messageId: string | null;
  timestamp: number;
}

/**
 * Un message vient de passer à la une pour la première fois (ou de nouveau
 * après un retrait du staff annulé). Ses suites pour l'auteur (gains, paliers)
 * sont déjà appliquées.
 */
export interface StarboardFeaturedEvent {
  guildId: string;
  entryId: string;
  authorId: string;
  /** Salon (ou fil) du message d'origine. */
  channelId: string;
  messageId: string;
  /** Republication dans le salon des messages à la une. */
  starChannelId: string;
  starMessageId: string;
  score: number;
  /** Messages de l'auteur passés à la une, celui-ci compris. */
  featuredCount: number;
  timestamp: number;
}

/** Un message affiché à la une vient d'en être retiré. */
export interface StarboardRemovedEvent {
  guildId: string;
  entryId: string;
  authorId: string;
  channelId: string;
  messageId: string;
  /** `BELOW_THRESHOLD`, `STAFF`, `GUARD` (auteur exclu, salon NSFW) ou `SOURCE_DELETED`. */
  reason: string;
  score: number;
  timestamp: number;
}

// ── Progression Events ──────────────────────────────────────────
export interface LevelUpEvent {
  guildId: string;
  userId: string;
  previousLevel: number;
  level: number;
  timestamp: number;
}

/** Anniversaire fêté : publié une fois par membre et par an, à l'heure de l'annonce. */
export interface MemberBirthdayEvent {
  guildId: string;
  userId: string;
  timestamp: number;
}

// ── Role Events ─────────────────────────────────────────────────
export interface RoleCreateEvent {
  guildId: string;
  roleId: string;
  roleName: string;
  timestamp: number;
}

export interface RoleDeleteEvent {
  guildId: string;
  roleId: string;
  roleName: string;
  timestamp: number;
}

// ── Paris en points de clan ─────────────────────────────────────

/**
 * Pari tranché par un arbitre.
 *
 * Le camp gagnant et les perdants sont transportés entiers : un abonné qui
 * n'aurait que les identifiants devrait relire la base pour savoir qui a gagné
 * quoi, alors que le règlement vient précisément de le calculer.
 */
export interface BetResolvedEvent {
  guildId: string;
  betId: string;
  subject: string;
  season: number;
  /** DUEL | POOL | TEAMS */
  shape: string;
  /** Enjeu total redistribué, crédit compris. */
  pot: number;
  winningSideLabel: string;
  /** Gain net de chacun : ce qu'il a touché moins ce qu'il avait engagé. */
  winners: Array<{ userId: string; netGain: number }>;
  losers: Array<{ userId: string; lost: number }>;
  resolvedById: string | null;
  timestamp: number;
}

/** Pari clos sans vainqueur : mises rendues. */
export interface BetRefundedEvent {
  guildId: string;
  betId: string;
  subject: string;
  season: number;
  /** REFUNDED | CANCELLED | EXPIRED | DECLINED */
  reason: string;
  refunded: Array<{ userId: string; amount: number }>;
  timestamp: number;
}

/**
 * Un membre vient d'engager plus de points qu'il n'en possède.
 *
 * `amount` est ce qui vient d'être creusé, `total` ce qu'il doit désormais :
 * un serveur qui alerte au franchissement d'un seuil a besoin du second, un
 * serveur qui journalise chaque emprunt a besoin du premier.
 */
export interface ClanDebtOpenedEvent {
  guildId: string;
  userId: string;
  amount: number;
  total: number;
  source: string;
  timestamp: number;
}

/** Dette entièrement remboursée sur les gains du membre. */
export interface ClanDebtClearedEvent {
  guildId: string;
  userId: string;
  repaid: number;
  timestamp: number;
}

/** Un membre vient de rejoindre un concours en cliquant sur le bouton. */
export interface GiveawayEntryEvent {
  guildId: string;
  giveawayId: string;
  userId: string;
  prize: string;
  channelId: string;
  /** Nombre d'inscrits après cette entrée. */
  participantCount: number;
  timestamp: number;
}

/**
 * Un membre a gagné, et son lot vient de lui être remis.
 *
 * Publié une fois par gagnant, et seulement quand le gain est acquis : un
 * tirage en attente de validation n'en publie pas, le staff pouvant encore
 * relancer.
 */
export interface GiveawayWinnerEvent {
  guildId: string;
  giveawayId: string;
  userId: string;
  prize: string;
  channelId: string;
  timestamp: number;
}

/** Mini-jeux des salons fun qui désignent un gagnant. */
export type FunGameKey = 'guess_number' | 'emoji_riddle';

/**
 * Un membre vient de gagner un mini-jeu d'un salon fun.
 *
 * Publié après l'enregistrement de la manche suivante : un workflow qui relit
 * l'état du jeu y trouve déjà le nouveau nombre ou le nouveau rébus. Une remise
 * à zéro depuis le dashboard ne publie rien, personne n'ayant gagné.
 */
export interface FunGameWonEvent {
  guildId: string;
  game: FunGameKey;
  userId: string;
  channelId: string;
  messageId: string;
  /** Texte du message gagnant, tel que le membre l'a écrit. */
  content: string;
  /** Réponse trouvée, telle qu'affichée aux joueurs : le nombre, ou le titre du rébus. */
  answer: string;
  timestamp: number;
}

/**
 * Un membre vient d'en remercier un autre (commande, menu contextuel ou
 * réaction), vote accepté. Les ajustements du staff ne sont pas publiés : ce
 * ne sont pas des remerciements.
 */
export interface ReputationGivenEvent {
  guildId: string;
  voteId: string;
  giverId: string;
  receiverId: string;
  reason: string | null;
  /** Salon du remerciement, `null` s'il est inconnu. */
  channelId: string | null;
  /** Message remercié, quand le vote en vient. */
  messageId: string | null;
  /** Réputation du membre remercié après ce vote. */
  total: number;
  /** Réputation avant et après ce vote, pour le déclencheur « Palier de réputation ». */
  before: number;
  after: number;
  timestamp: number;
}

/** Une saison de leveling vient de s'ouvrir (à la main, par le planning ou par enchaînement). */
export interface SeasonStartedEvent {
  guildId: string;
  seasonId: string;
  number: number;
  name: string;
  /** Fin prévue, ISO 8601. */
  endDate: string;
  timestamp: number;
}

/** Une saison de leveling vient d'être clôturée : classement figé, récompenses données. */
export interface SeasonEndedEvent {
  guildId: string;
  seasonId: string;
  number: number;
  name: string;
  /** Membres ayant gagné au moins 1 XP pendant la saison. */
  participants: number;
  /** Premier du classement, `null` si personne n'a gagné d'XP. */
  winnerId: string | null;
  winnerXp: number;
  timestamp: number;
}

/** Un tournoi du module Tournois est lancé : têtes de série figées, inscriptions closes. */
export interface TournamentStartedEvent {
  guildId: string;
  tournamentId: string;
  title: string;
  participantCount: number;
  /** Page publique du tableau. */
  url: string;
  timestamp: number;
}

/**
 * Premier résultat saisi pour un match d'un tournoi (une correction ne le republie pas).
 * Le vainqueur est le gagnant du duel ou la 1re place de la manche à points.
 */
export interface TournamentMatchPlayedEvent {
  guildId: string;
  tournamentId: string;
  title: string;
  matchNumber: number;
  /** null pour un nom libre (équipe, invité). */
  winnerUserId: string | null;
  winnerName: string;
  /** Les autres joueurs du match, dans son ordre. */
  opponentNames: string[];
  /** « 2-1 » pour un duel, vide pour une manche à points. */
  score: string;
  url: string;
  timestamp: number;
}

/** Un tournoi se termine avec un nouveau champion (une correction qui garde le même ne le republie pas). */
export interface TournamentFinishedEvent {
  guildId: string;
  tournamentId: string;
  title: string;
  /** null pour un nom libre (équipe, invité). */
  championUserId: string | null;
  championName: string;
  participantCount: number;
  url: string;
  timestamp: number;
}

/** Un membre prend des tickets d'une loterie, ou le staff accepte sa demande de billet libre. */
export interface LotteryTicketsBoughtEvent {
  guildId: string;
  lotteryId: string;
  title: string;
  userId: string;
  tickets: number;
  /** Tickets du membre après l'achat. */
  held: number;
  /** Tickets en jeu après l'achat. */
  total: number;
  timestamp: number;
}

/** Un rang d'une loterie a son gagnant : au tirage, ou à un nouveau tirage de ce rang. */
export interface LotteryWinnerEvent {
  guildId: string;
  lotteryId: string;
  title: string;
  userId: string;
  rank: number;
  /** Lot en clair, dans la langue du serveur. */
  prize: string;
  timestamp: number;
}

/** Une chaîne Twitch suivie passe en live (alerte publiée). */
export interface TwitchLiveStartedEvent {
  guildId: string;
  streamerName: string;
  title: string;
  game: string;
  url: string;
  timestamp: number;
}

/** La fin d'un live annoncé est confirmée. */
export interface TwitchLiveEndedEvent {
  guildId: string;
  streamerName: string;
  title: string;
  /** 0 quand le début du live est inconnu. */
  minutes: number;
  url: string;
  timestamp: number;
}

/** Une commande de la boutique est livrée, tout de suite ou après validation. */
export interface ShopOrderCompletedEvent {
  guildId: string;
  orderId: string;
  offerName: string;
  buyerId: string;
  recipientId: string;
  price: number;
  timestamp: number;
}

/** Le staff refuse une commande de la boutique en attente ; l'acheteur est remboursé. */
export interface ShopOrderRefusedEvent {
  guildId: string;
  orderId: string;
  offerName: string;
  buyerId: string;
  recipientId: string;
  staffId: string;
  price: number;
  reason: string;
  timestamp: number;
}

/** Un membre conteste une ou plusieurs sanctions. */
export interface BanAppealSubmittedEvent {
  guildId: string;
  appealId: string;
  userId: string;
  userTag: string;
  sanctionCount: number;
  timestamp: number;
}

/** Le staff tranche un appel de sanction. */
export interface BanAppealDecidedEvent {
  guildId: string;
  appealId: string;
  userId: string;
  userTag: string;
  staffId: string;
  decision: 'ACCEPTED' | 'DENIED' | 'DENIED_PERMANENT';
  reason: string;
  timestamp: number;
}

/** Une candidature aboutit : le candidat entre dans l'annuaire du staff. */
export interface RecruitmentHiredEvent {
  guildId: string;
  candidatureId: string;
  userId: string;
  /** Absent quand la recrue est faite sans décideur connu. */
  staffId: string | null;
  grade: string;
  timestamp: number;
}

/** Le staff refuse une candidature, d'emblée ou après une étape non concluante. */
export interface RecruitmentRejectedEvent {
  guildId: string;
  candidatureId: string;
  userId: string;
  staffId: string | null;
  reason: string;
  timestamp: number;
}

/** Une absence du staff est validée, ou déclarée sur un serveur qui ne demande pas de validation. */
export interface AbsenceApprovedEvent {
  guildId: string;
  absenceId: string;
  userId: string;
  absenceType: string;
  reason: string;
  startDate: string;
  /** null pour une absence sans date de fin. */
  endDate: string | null;
  timestamp: number;
}

/** Une absence du staff validée est close ou annulée. */
export interface AbsenceEndedEvent {
  guildId: string;
  absenceId: string;
  userId: string;
  absenceType: string;
  reason: string;
  timestamp: number;
}

/** Un membre s'inscrit à un événement. */
export interface EventRegisteredEvent {
  guildId: string;
  eventId: string;
  title: string;
  userId: string;
  registrations: number;
  /** 0 pour un événement sans limite de places. */
  maxEntries: number;
  timestamp: number;
}

/** Un événement personnalisé est publié. */
export interface EventPublishedEvent {
  guildId: string;
  eventId: string;
  title: string;
  /** null quand l'événement est publié sans annonce dans un salon. */
  channelId: string | null;
  timestamp: number;
}

/** Un membre vient d'être payé pour une quête personnelle. */
export interface QuestCompletedEvent {
  guildId: string;
  userId: string;
  questId: string;
  name: string;
  coins: number;
  xp: number;
  timestamp: number;
}

/** Un concours vient d'être clôturé, avec ou sans gagnant. */
export interface GiveawayEndedEvent {
  guildId: string;
  giveawayId: string;
  prize: string;
  channelId: string;
  participantCount: number;
  winnerCount: number;
  timestamp: number;
}

// ── Mapping type → payload ──────────────────────────────────────
export interface KotboEventMap {
  'message:new': MessageNewEvent;
  'message:delete': MessageDeleteEvent;
  'message:update': MessageUpdateEvent;
  'voice:join': VoiceJoinEvent;
  'voice:leave': VoiceLeaveEvent;
  'voice:move': VoiceMoveEvent;
  'member:join': MemberJoinEvent;
  'member:join:invite': MemberJoinInviteEvent;
  'member:leave': MemberLeaveEvent;
  'member:update': MemberUpdateEvent;
  'member:tag': MemberTagEvent;
  'sanction:applied': SanctionAppliedEvent;
  'sanction:revoked': SanctionRevokedEvent;
  'automod:triggered': AutoModTriggeredEvent;
  'verification:passed': VerificationPassedEvent;
  'aegis:alert': AegisAlertEvent;
  'reaction:add': ReactionAddEvent;
  'reaction:remove': ReactionRemoveEvent;
  'form:submitted': FormSubmittedEvent;
  'suggestion:created': SuggestionCreatedEvent;
  'suggestion:resolved': SuggestionResolvedEvent;
  'suggestion:threshold-reached': SuggestionThresholdReachedEvent;
  'ticket:created': TicketCreatedEvent;
  'ticket:closed': TicketClosedEvent;
  'ticket:rated': TicketRatedEvent;
  'helloasso:paid': HelloAssoPaidEvent;
  'helloasso:membership': HelloAssoPaidEvent;
  'helloasso:donation': HelloAssoPaidEvent;
  'helloasso:ticket': HelloAssoPaidEvent;
  'helloasso:expiring': HelloAssoPaidEvent & { daysLeft: number };
  // Sans membre : l'objectif est celui d'une campagne, le paiement n'est relié à personne.
  'helloasso:goal': Omit<HelloAssoPaidEvent, 'userId'>;
  'helloasso:unknown': Omit<HelloAssoPaidEvent, 'userId'>;
  'ticket:claimed': TicketLifecycleEvent;
  'ticket:reopened': TicketLifecycleEvent;
  'ticket:deleted': TicketLifecycleEvent;
  'ticket:archived': TicketLifecycleEvent;
  'ticket:unclaimed': TicketLifecycleEvent;
  'ticket:updated': TicketLifecycleEvent;
  'ticket:message': TicketMessageEvent;
  'ticket:participant_added': TicketParticipantEvent;
  'ticket:participant_removed': TicketParticipantEvent;
  'level:up': LevelUpEvent;
  'member:birthday': MemberBirthdayEvent;
  'thread:create': ThreadCreateEvent;
  'member:unboost': MemberUnboostEvent;
  'member:timeout': MemberTimeoutEvent;
  'message:pinned': MessagePinnedEvent;
  'invite:create': InviteCreateEvent;
  'member:messages-counted': MemberActivityCountedEvent;
  'member:voice-counted': MemberActivityCountedEvent;
  'channel:health-alert': ChannelHealthAlertEvent;
  'rpg:raid-rewarded': RpgRaidRewardedEvent;
  'rpg:dungeon-cleared': RpgDungeonClearedEvent;
  'rpg:fish-caught': RpgFishCaughtEvent;
  'rpg:tower-climbed': RpgTowerClimbedEvent;
  'rpg:campaign-chapter': RpgCampaignChapterEvent;
  'rpg:guild-building': RpgGuildBuildingEvent;
  'rpg:arena-duel': RpgArenaDuelEvent;
  'counting:counted': CountingCountedEvent;
  'counting:broken': CountingBrokenEvent;
  'confession:posted': ConfessionPostedEvent;
  'tempvoice:created': TempVoiceCreatedEvent;
  'drop:claimed': DropClaimedEvent;
  'staff:task-completed': StaffTaskCompletedEvent;
  'channel:create': ChannelCreateEvent;
  'channel:delete': ChannelDeleteEvent;
  'role:create': RoleCreateEvent;
  'role:delete': RoleDeleteEvent;
  'bet:resolved': BetResolvedEvent;
  'bet:refunded': BetRefundedEvent;
  'clan:debt-opened': ClanDebtOpenedEvent;
  'clan:debt-cleared': ClanDebtClearedEvent;
  'giveaway:entry': GiveawayEntryEvent;
  'giveaway:winner': GiveawayWinnerEvent;
  'giveaway:ended': GiveawayEndedEvent;
  'fun:game-won': FunGameWonEvent;
  'reputation:given': ReputationGivenEvent;
  'starboard:featured': StarboardFeaturedEvent;
  'starboard:removed': StarboardRemovedEvent;
  'season:started': SeasonStartedEvent;
  'season:ended': SeasonEndedEvent;
  'quest:completed': QuestCompletedEvent;
  'tournament:started': TournamentStartedEvent;
  'tournament:match-played': TournamentMatchPlayedEvent;
  'tournament:finished': TournamentFinishedEvent;
  'lottery:tickets-bought': LotteryTicketsBoughtEvent;
  'lottery:winner': LotteryWinnerEvent;
  'twitch:live-started': TwitchLiveStartedEvent;
  'twitch:live-ended': TwitchLiveEndedEvent;
  'shop:order-completed': ShopOrderCompletedEvent;
  'shop:order-refused': ShopOrderRefusedEvent;
  'ban-appeal:submitted': BanAppealSubmittedEvent;
  'ban-appeal:decided': BanAppealDecidedEvent;
  'recruitment:hired': RecruitmentHiredEvent;
  'recruitment:rejected': RecruitmentRejectedEvent;
  'absence:approved': AbsenceApprovedEvent;
  'absence:ended': AbsenceEndedEvent;
  'event:registered': EventRegisteredEvent;
  'event:published': EventPublishedEvent;
}

export type KotboEventName = keyof KotboEventMap;
