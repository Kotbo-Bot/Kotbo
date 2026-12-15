/**
 * Kotbo Wrapped 2026 : contrat partagé entre le bot (calcul, API) et le dashboard (front).
 *
 * VERSION DU CONTRAT : `WRAPPED_SCHEMA_VERSION`. Tout changement incompatible d'une forme ci-dessous
 * l'incrémente ; le front lit `meta.schemaVersion` et ignore (ou recalcule) une version qu'il ne connaît pas.
 *
 * Lecture rapide
 * - Quatre snapshots stockés en base, un par `WrappedKind` : `member` (par serveur et par membre), `server`,
 *   `global` (par utilisateur, tous ses serveurs Kotbo) et `staff` (par serveur). « Kotbo en 2026 » est
 *   statique (`WRAPPED_RELEASES`), le parcours « petit serveur » est un snapshot `route: 'small'`.
 * - Un snapshot porte `meta`, ses `slides` dans l'ordre du récit, déjà filtrées par condition et plafonnées à
 *   `WRAPPED_THRESHOLDS.maxSlides`, et `dropped` (les slides écartées par le plafond). Une slide est absente
 *   quand ses données sont insuffisantes : le front n'a rien à tester, il rend `slides` dans l'ordre.
 * - Les slides RPG sont filtrées à la lecture (module éteint depuis le calcul) : voir `WRAPPED_RPG_SLIDES`.
 * - `meta.since` dit, pour chaque donnée collectée seulement depuis le déploiement des collectes, à partir de
 *   quand elle couvre le serveur (`YYYY-MM-DD`) : le front écrit « depuis le 12 février » au lieu d'inventer.
 * - Les heures sont converties dans `meta.timezone` (fuseau du serveur) ; les dates sont `YYYY-MM-DD` ou ISO.
 * - Aucun contenu de message, jamais : uniquement des compteurs.
 *
 * Vie privée : un Wrapped membre est privé par défaut. `WrappedShareState` décrit le lien public (jeton
 * révocable) ; la lecture publique (`WrappedPublicResponse`) retire les autres membres nommés.
 */

export const WRAPPED_SCHEMA_VERSION = 1;
export const WRAPPED_YEAR = 2026;

/** Seuils du Wrapped : sous le plancher, le serveur a le parcours « petit serveur ». */
export const WRAPPED_THRESHOLDS = {
  minActiveMembers: 30,
  minMessages: 5000,
  maxSlides: 15,
  /** Archétypes : en dessous, « L'habitué ». */
  archetypeMinMessages: 300,
  archetypeMinVoiceHours: 20,
} as const;

export type WrappedKind = 'member' | 'server' | 'global' | 'staff';
export type WrappedRoute = 'full' | 'small';

// ---------------------------------------------------------------------------
// Archétypes (règles fixes, premier qui passe gagne, dans cet ordre)
// ---------------------------------------------------------------------------

export type WrappedArchetypeId =
  | 'night_owl' | 'early_bird' | 'voice_pillar' | 'marathoner' | 'connector' | 'vibe_maker'
  | 'explorer' | 'regular' | 'adventurer' | 'giveaway_hunter' | 'habitue';

export const WRAPPED_ARCHETYPES: Record<WrappedArchetypeId, { label: string; phrase: string }> = {
  night_owl: { label: 'Le noctambule', phrase: 'Le serveur dort, toi non.' },
  early_bird: { label: 'Le lève-tôt', phrase: 'Premier café, premier message.' },
  voice_pillar: { label: 'Le pilier du vocal', phrase: 'Toujours un micro allumé quelque part.' },
  marathoner: { label: 'Le marathonien', phrase: 'Jamais un jour sans.' },
  connector: { label: 'Le connecteur', phrase: 'Tout le monde te connaît.' },
  vibe_maker: { label: "L'ambianceur", phrase: 'Une réaction vaut mille mots.' },
  explorer: { label: "L'explorateur", phrase: 'Un pied dans chaque salon.' },
  regular: { label: "L'habitué du comptoir", phrase: 'Ton salon, ta maison.' },
  adventurer: { label: "L'aventurier", phrase: 'Toujours une quête en cours.' },
  giveaway_hunter: { label: 'Le chasseur de giveaways', phrase: 'Toujours dans le tirage.' },
  habitue: { label: "L'habitué", phrase: 'Fidèle au poste.' },
};

export interface WrappedArchetype {
  id: WrappedArchetypeId;
  /** Les chiffres qui ont fait passer la règle, pour la phrase sous l'illustration. */
  evidence: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Enveloppe commune
// ---------------------------------------------------------------------------

export interface WrappedMeta {
  schemaVersion: number;
  year: number;
  kind: WrappedKind;
  /** `null` pour le snapshot global. */
  guildId: string | null;
  /** `null` pour les snapshots de serveur et de staff. */
  userId: string | null;
  route: WrappedRoute;
  /** Dernier calcul. */
  computedAt: string;
  /** Les données s'arrêtent à cette date (`asOf` d'un test admin, sinon `computedAt`). */
  asOf: string;
  /** Figé après le 31 décembre : plus jamais recalculé, sauf action admin. */
  frozen: boolean;
  frozenAt: string | null;
  timezone: string;
  /** Donnée -> premier jour couvert (`YYYY-MM-DD`), pour celles qui n'existent pas sur toute l'année. */
  since: Record<string, string>;
}

export interface WrappedPerson {
  userId: string;
  /** `null` : membre parti ou données supprimées, il n'apparaît pas nommément. */
  displayName: string | null;
  avatarUrl: string | null;
}

export interface WrappedGuildInfo {
  id: string;
  name: string;
  iconUrl: string | null;
  bannerUrl: string | null;
}

export interface WrappedChannelCount {
  channelId: string;
  name: string;
  messages: number;
}

export interface WrappedSmallInfo {
  activeMembers: number;
  messages: number;
  minActiveMembers: number;
  minMessages: number;
}

export type WrappedSlideOf<M> = {
  [K in keyof M & string]: { id: K; priority: number; data: M[K] };
}[keyof M & string];

// ---------------------------------------------------------------------------
// Wrapped membre
// ---------------------------------------------------------------------------

export interface WrappedMemberSlides {
  intro: { joinedAt: string | null };
  messages: { total: number; rank: number; ofMembers: number; topPercent: number };
  voice: { hours: number; topChannel: { channelId: string; name: string; hours: number } | null };
  streak: {
    longestDays: number;
    from: string;
    to: string;
    activeDays: number;
    /** Un entier par jour de l'année : 0 inactif, 1 actif, 2 dans la plus longue série. */
    calendar: number[];
  };
  peak: {
    /** Messages par heure murale du fuseau du serveur (24 valeurs). */
    hourly: number[];
    peakHour: number;
    /** Part des messages entre 23 h et 4 h, en %. */
    nightPercent: number;
    /** Lundi = 0 … dimanche = 6. */
    strongestWeekday: number;
    weekdayPercent: number;
    weekdays: number[];
  };
  favoriteChannel: {
    /** Les trois salons du quiz, dans l'ordre d'affichage (le vrai n'est pas forcément en tête). */
    options: WrappedChannelCount[];
    top: WrappedChannelCount & { percent: number };
  };
  markdown: { percent: number; breakdown: { bold: number; code: number; quote: number; spoiler: number; heading: number } };
  emojis: {
    signature: { emoji: string; count: number; custom: boolean } | null;
    top: Array<{ emoji: string; count: number; custom: boolean }>;
    reactionsGiven: number;
    /** `null` : collecte absente (voir `meta.since.reactionsReceived`). */
    reactionsReceived: number | null;
  };
  accomplices: { top: Array<WrappedPerson & { exchanges: number }>; mentionsGiven: number; mentionsReceived: number };
  levels: {
    fromLevel: number;
    toLevel: number;
    xpGained: number;
    coinsGained: number;
  };
  roles: { total: number; gained: Array<{ roleId: string; name: string; color: string; date: string }> };
  eventsGiveaways: { events: number; giveawaysEntered: number; giveawaysWon: number; giveawaysOfYear: number };
  rpg: { level: number; battles: number; dungeons: number; fish: number };
  staff: { ticketsHandled: number; promotions: Array<{ date: string; toGrade: string }>; absences: { count: number; days: number } };
  personality: { archetype: WrappedArchetype };
  end: Record<string, never>;
}

export interface WrappedMemberSnapshot {
  meta: WrappedMeta;
  guild: WrappedGuildInfo;
  subject: WrappedPerson;
  archetype: WrappedArchetype;
  /** Renseigné quand `meta.route === 'small'` : alors `slides` est vide. */
  small: WrappedSmallInfo | null;
  slides: Array<WrappedSlideOf<WrappedMemberSlides>>;
  dropped: string[];
}

// ---------------------------------------------------------------------------
// Wrapped serveur
// ---------------------------------------------------------------------------

export interface WrappedTrophy<K extends string> {
  key: K;
  person: WrappedPerson;
  count: number;
}

export interface WrappedUnusedKind {
  /** Éléments du serveur et part jamais utilisée sur l'année. */
  total: number;
  never: number;
  /** Quelques éléments jamais utilisés : `value` s'affiche comme un emoji ; `name` pour les stickers. */
  sample: Array<{ id: string; name: string }>;
  /** Le seul élément utilisé exactement une fois, s'il y en a un. */
  lonely: { id: string; name: string } | null;
}

export interface WrappedServerSlides {
  intro: { members: number };
  activity: {
    messages: number;
    voiceHours: number;
    joined: number;
    left: number;
    peakMembers: { count: number; date: string } | null;
  };
  recordDay: { date: string; messages: number };
  podium: { top: Array<WrappedPerson & { messages: number }>; channels: WrappedChannelCount[] };
  highlights: {
    raid: { refused: number; date: string } | null;
    giveaway: { participants: number } | null;
    /** Compteur de réactions du message le plus réagi, sans son contenu. */
    reactedMessage: { reactions: number } | null;
  };
  eventsGiveaways: {
    events: number;
    eventParticipations: number;
    giveaways: number;
    winners: number;
    topEvents: Array<{ title: string; participants: number }>;
  };
  rpg: { adventurers: number; battles: number; dungeons: number; topGuild: string | null };
  reactions: { total: number; mentions: number; top: Array<{ emoji: string; count: number; custom: boolean }>; monthly: number[] };
  markdown: {
    percent: number;
    topEmojis: Array<{ emoji: string; count: number; custom: boolean }>;
    breakdown: { bold: number; code: number; quote: number; spoiler: number };
  };
  /** `pulseAverage` null sans Pulse ; `emotions` null sans Kotbo × AegisAI actif (parts en %, plus fortes d'abord). */
  climate: {
    pulseAverage: number | null;
    trend: 'UP' | 'DOWN' | 'STABLE' | null;
    emotions: Array<{ key: 'joy' | 'neutral' | 'surprise' | 'sad' | 'anger' | 'fear'; percent: number }> | null;
  };
  roles: { top: Array<{ roleId: string; name: string; color: string; count: number }> };
  /** Trophées de la parole : un gagnant par catégorie, jamais de contenu, bots et anciens membres écartés. */
  trophiesTalk: { items: Array<WrappedTrophy<'markdown' | 'mentions' | 'replies' | 'commands'>> };
  /** Trophées du partage et des rôles. */
  trophiesShare: { items: Array<WrappedTrophy<'gifs' | 'links' | 'roleChanges' | 'mostRoles'>> };
  /** Emojis et stickers du serveur jamais utilisés, et le « solitaire » (utilisé une seule fois). */
  unusedAssets: {
    emojis: WrappedUnusedKind;
    stickers: WrappedUnusedKind;
  };
  staffSummary: { ticketsResolved: number; firstResponseMedianMinutes: number | null; staffCount: number; poles: number };
  kotboMoved: Record<string, never>;
  kotboUsed: { items: Array<{ key: 'shield' | 'quests' | 'tickets' | 'site' | 'giveaways'; count: number }> };
  end: Record<string, never>;
}

export interface WrappedServerSnapshot {
  meta: WrappedMeta;
  guild: WrappedGuildInfo;
  small: WrappedSmallInfo | null;
  slides: Array<WrappedSlideOf<WrappedServerSlides>>;
  dropped: string[];
}

// ---------------------------------------------------------------------------
// Wrapped global (tous les serveurs Kotbo de l'utilisateur)
// ---------------------------------------------------------------------------

export interface WrappedGlobalSlides {
  servers: { count: number; guilds: Array<{ guildId: string; name: string; iconUrl: string | null; messages: number; voiceHours: number }> };
  totals: { messages: number; voiceHours: number; activeDays: number; reactionsGiven: number };
  topServer: { guildId: string; name: string; iconUrl: string | null; messages: number; percent: number };
  personality: { archetype: WrappedArchetype };
}

export interface WrappedGlobalSnapshot {
  meta: WrappedMeta;
  subject: WrappedPerson;
  archetype: WrappedArchetype;
  slides: Array<WrappedSlideOf<WrappedGlobalSlides>>;
  dropped: string[];
}

// ---------------------------------------------------------------------------
// Wrapped staff
// ---------------------------------------------------------------------------

export interface WrappedStaffTeamSlides {
  teamReport: { ticketsResolved: number; sanctions: number; staffCount: number; poles: number };
  firstResponse: { medianMinutes: number; previousYearMedianMinutes: number | null; months: Array<number | null> };
  promotions: { items: Array<WrappedPerson & { grade: string; date: string }> };
  absences: { count: number; days: number; plannedPercent: number };
  arrivals: { people: WrappedPerson[]; tutoringsDone: number; missionsDone: number };
  meetingsTasks: { tasksDone: number; tasksOpen: number; meetings: number; attendancePercent: number | null };
  mvp: { person: WrappedPerson; tickets: number; firstResponseMedianMinutes: number | null };
}

export interface WrappedStaffSheet {
  person: WrappedPerson;
  ticketsHandled: number;
  firstResponseMedianMinutes: number | null;
  sanctions: number;
  /** Sanctions annulées en appel : visible par l'admin seulement. */
  sanctionsOverturned: number;
  promotion: { toGrade: string; date: string } | null;
  absences: { count: number; days: number };
  /** Détail des absences : pilotage admin seulement, retiré pour le reste. */
  absencesDetail: Array<{ from: string; to: string | null; type: string }>;
}

export interface WrappedStaffSnapshot {
  meta: WrappedMeta;
  guild: WrappedGuildInfo;
  slides: Array<WrappedSlideOf<WrappedStaffTeamSlides>>;
  dropped: string[];
  /** Par userId. Le serveur ne renvoie que la fiche du demandeur, ou toutes pour un admin. */
  sheets: Record<string, WrappedStaffSheet>;
}

// ---------------------------------------------------------------------------
// Kotbo en 2026 (statique) : releases publiées, date de publication
// ---------------------------------------------------------------------------

export const WRAPPED_RELEASES: ReadonlyArray<readonly [string, string]> = [
  ['1.0.0', '2026-04-02'], ['7.8', '2026-05-26'], ['7.18', '2026-05-31'], ['7.20', '2026-06-04'],
  ['9.0', '2026-07-22'], ['9.1', '2026-07-29'], ['9.2', '2026-08-14'], ['9.3', '2026-09-07'],
  ['9.3.1', '2026-09-13'], ['9.4', '2026-10-03'], ['9.5', '2026-10-24'], ['9.6', '2026-11-08'],
  ['10.0', '2026-11-20'], ['10.1', '2026-11-28'], ['10.1.1', '2026-11-29'], ['10.1.2', '2026-11-29'],
  ['10.1.3', '2026-11-30'], ['10.2', '2026-12-13'],
];

/** Slides qui n'existent que si le module Économie & RPG tourne : retirées à la lecture sinon. */
export const WRAPPED_RPG_SLIDES: ReadonlyArray<string> = ['rpg'];

/**
 * Priorité de chaque slide (0 = toujours affichée ; plus le nombre est grand, plus elle saute tôt quand il
 * y a plus de `maxSlides` slides). Tableau « Longueur adaptative » de la maquette.
 */
export const WRAPPED_SLIDE_PRIORITY = {
  member: {
    intro: 0, messages: 1, voice: 3, streak: 8, peak: 2, favoriteChannel: 2, markdown: 6, emojis: 4,
    accomplices: 3, levels: 4, roles: 7, eventsGiveaways: 5, rpg: 5, staff: 5, personality: 0, end: 0,
  },
  server: {
    intro: 0, activity: 1, recordDay: 3, podium: 2, highlights: 3, eventsGiveaways: 4, rpg: 5, reactions: 5,
    markdown: 6, climate: 4, roles: 6, trophiesTalk: 3, trophiesShare: 4, unusedAssets: 5, staffSummary: 4, kotboMoved: 7, kotboUsed: 8, end: 0,
  },
  global: { servers: 1, totals: 1, topServer: 2, personality: 0 },
  staff: { teamReport: 1, firstResponse: 2, promotions: 3, absences: 3, arrivals: 4, meetingsTasks: 4, mvp: 2 },
} as const;

// ---------------------------------------------------------------------------
// Accès, partage, publication
// ---------------------------------------------------------------------------

export interface WrappedPublication {
  /** Date d'ouverture publique (ISO). */
  publicFrom: string;
  /** Le demandeur peut lire : verrou ouvert, ou admin Kotbo. */
  open: boolean;
  /** Le verrou est ouvert pour ce serveur par un override admin (beta). */
  overridden: boolean;
}

export interface WrappedShareState {
  shared: boolean;
  /** Jeton et lien : seulement pour le propriétaire du Wrapped. */
  token: string | null;
  sharedAt: string | null;
}

export interface WrappedServerVisibility {
  /** Un admin a rendu la version publique du Wrapped serveur accessible. */
  publicEnabled: boolean;
}

export type WrappedViewerRole = 'owner' | 'member' | 'staff' | 'admin' | 'botAdmin';

export interface WrappedReadResponse<S> {
  snapshot: S;
  publication: WrappedPublication;
  viewer: WrappedViewerRole;
}

export interface WrappedMemberReadResponse extends WrappedReadResponse<WrappedMemberSnapshot> {
  share: WrappedShareState;
}

export interface WrappedServerReadResponse extends WrappedReadResponse<WrappedServerSnapshot> {
  visibility: WrappedServerVisibility;
  /** Ce que le demandeur a le droit de faire : activer la version publique. */
  canManageVisibility: boolean;
}

export type WrappedGlobalReadResponse = WrappedReadResponse<WrappedGlobalSnapshot>;
export type WrappedStaffReadResponse = WrappedReadResponse<WrappedStaffSnapshot>;

/** Lecture publique par jeton : un Wrapped membre sans les autres membres nommés. */
export interface WrappedPublicResponse {
  snapshot: WrappedMemberSnapshot;
}

/** Wrapped serveur public (activé par un admin). */
export interface WrappedPublicServerResponse {
  snapshot: WrappedServerSnapshot;
}

export interface WrappedShareResponse {
  share: WrappedShareState;
}

export interface WrappedVisibilityBody {
  publicEnabled: boolean;
}

// ---------------------------------------------------------------------------
// Console admin (beta) : /api/admin/wrapped/*
// ---------------------------------------------------------------------------

export interface WrappedGenerateBody {
  kind: WrappedKind;
  guildId?: string;
  userId?: string;
  /** Calcule comme si on était à cette date (ISO). Défaut : maintenant. */
  asOf?: string;
}

export interface WrappedGenerationState {
  kind: WrappedKind;
  guildId: string | null;
  userId: string | null;
  route: WrappedRoute;
  computedAt: string;
  frozenAt: string | null;
  durationMs: number | null;
  sizeBytes: number;
  schemaVersion: number;
  since: Record<string, string>;
}

export interface WrappedAdminSnapshotResponse {
  state: WrappedGenerationState;
  /** Le snapshot brut tel que stocké. */
  snapshot: unknown;
}

export interface WrappedAdminStatusResponse {
  publicFrom: string;
  publicOpen: boolean;
  freezeAfter: string;
  guildOverride: boolean | null;
  generations: WrappedGenerationState[];
}

export interface WrappedAdminLockBody {
  /** `true` ouvre le Wrapped à tous les membres de ce serveur de test, `false` referme, `null` retire l'override. */
  open: boolean | null;
}

export interface WrappedAdminPurgeResponse {
  deleted: number;
}

// ---------------------------------------------------------------------------
// Statut léger : GET /api/user/wrapped/guilds/:guildId/status et GET /api/user/wrapped/status
// Ne calcule rien : lit l'état de publication, l'existence du snapshot et les réglages.
// ---------------------------------------------------------------------------

/** `none` : pas de Wrapped sur ce serveur (statistiques coupées). `full` aussi quand le snapshot n'existe pas encore. */
export type WrappedStatusRoute = 'full' | 'small' | 'none';

export interface WrappedStatusResponse {
  /** Un Wrapped existe ou peut être calculé pour ce demandeur : statistiques actives et verrou ouvert pour lui. */
  available: boolean;
  /** Le verrou de publication est ouvert pour ce demandeur (admin Kotbo, override du serveur ou date passée). */
  open: boolean;
  /** Date d'ouverture publique (ISO). */
  publicFrom: string;
  route: WrappedStatusRoute;
  /** Le demandeur a déjà un snapshot membre sur ce serveur (ouverture instantanée, sans calcul). */
  hasMemberSnapshot: boolean;
  /** Réglage de l'annonce du serveur. */
  announce: { enabled: boolean; channelId: string | null };
}

export interface WrappedGlobalStatusEntry {
  guildId: string;
  /** Verrou ouvert pour ce serveur (override inclus). */
  open: boolean;
  hasMemberSnapshot: boolean;
}

/** Serveurs où l'utilisateur est actif en 2026 et dont les statistiques sont activées. */
export interface WrappedGlobalStatusResponse {
  publicFrom: string;
  open: boolean;
  guilds: WrappedGlobalStatusEntry[];
}

// ---------------------------------------------------------------------------
// Réactions emoji sur le Wrapped serveur : /api/user/wrapped/guilds/:guildId/reactions
// ---------------------------------------------------------------------------

/** Liste blanche fixe : tout autre emoji est refusé (400). */
export const WRAPPED_REACTION_EMOJIS = ['🔥', '😍', '😂', '😮', '👏', '💜'] as const;
export type WrappedReactionEmoji = (typeof WRAPPED_REACTION_EMOJIS)[number];

/** Écriture : `PUT` pose la réaction (idempotent), `DELETE` la retire (idempotent). */
export interface WrappedReactionBody {
  slideId: string;
  emoji: WrappedReactionEmoji;
}

export interface WrappedReactionsResponse {
  emojis: readonly WrappedReactionEmoji[];
  /** Compteurs par slide puis par emoji ; les zéros sont absents. Jamais de liste nominative. */
  counts: Record<string, Partial<Record<WrappedReactionEmoji, number>>>;
  /** Ce que le demandeur a posé : slide -> emojis. */
  mine: Record<string, WrappedReactionEmoji[]>;
}
