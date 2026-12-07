/**
 * Textes des images et pages de partage du Wrapped, en français et en anglais. Les routes publiques n'ont pas de
 * session : la langue vient de `?lang=` (validé ici) ou, à défaut, de la langue du serveur.
 */
import { WRAPPED_ARCHETYPES, type WrappedArchetypeId } from '@kotbo/contracts';

export type ShareLocale = 'fr' | 'en';
export const DEFAULT_SHARE_LOCALE: ShareLocale = 'fr';

/** `?lang=` : seules `fr` et `en` sont acceptées, tout le reste est ignoré. */
export const parseShareLang = (value: unknown): ShareLocale | undefined =>
  value === 'fr' || value === 'en' ? value : undefined;

export interface ShareText {
  htmlLang: string;
  ogLocale: string;
  numberLocale: string;
  aMember: string;
  private: string;
  startYours: string;
  yourArchetype: string;
  serverIn2026: string;
  recap: string;
  viewWrapped: string;
  addKotbo: string;
  herYear: string;
  relive: string;
  titleMember: (name: string, year: number) => string;
  titleServer: (name: string, year: number) => string;
  memberHeadline: (top: string) => string;
  archetypeSummary: (label: string) => string;
  voiceSuffix: string;
  messagesWord: string;
  eventsWord: string;
  /** Lien `/wrapped` partagé : affiche et aperçu qui invitent à lancer le sien. */
  launch: { heading: string; description: string; open: string; title: [string, string]; sub: string; tiles: [string, string, string] };
  slide: {
    kMessages: string; kVoice: string; kStreak: string; kRhythm: string; kFavChannel: string; kMarkdown: string;
    kReactions: string; kLevels: string; kRoles: string; kEvents: string; kRpg: string; kArchetype: string;
    kMembers: string; kActivity: string; kRecord: string; kClimate: string; kTeam: string;
    messagesYear: string; topOfServer: (n: string) => string; rank: (rank: string, of: string) => string;
    inVoice: string; favChannel: (name: string) => string; daysInARow: string; activeDays: (n: string) => string;
    peakHour: (h: number) => string; yourPeak: string; atNight: (n: string) => string; ofMessages: (n: string) => string;
    formatted: string; reactionsGiven: string; received: (n: string) => string; level: (n: number) => string;
    fromLevel: (n: number) => string; xpGained: (n: string) => string; rolesEarned: string; events: string;
    giveawaysEntered: (n: string) => string; won: (n: string) => string; yourAdventurer: string;
    battles: (n: string) => string; dungeons: (n: string) => string; members: string; voiceOf: (h: string) => string;
    joins: (n: string) => string; messagesOneDay: string; giveaways: (n: string) => string; participations: (n: string) => string;
    adventurers: string; reactions: string; avgPulse: string; ticketsResolved: string; staffCount: (n: string) => string;
  };
  archetypes: Record<WrappedArchetypeId, { label: string; phrase: string }>;
}

const FR: ShareText = {
  htmlLang: 'fr', ogLocale: 'fr_FR', numberLocale: 'fr-FR',
  aMember: 'Un membre',
  private: 'Ce Wrapped est privé.',
  startYours: 'Lance le tien depuis ton serveur Discord.',
  yourArchetype: 'TON ARCHÉTYPE',
  serverIn2026: 'Le serveur en 2026',
  recap: 'RÉCAP',
  viewWrapped: 'Voir le Wrapped',
  addKotbo: 'Ajouter Kotbo',
  herYear: 'son année en stories',
  relive: 'Revis l’année du serveur en stories.',
  titleMember: (name, year) => `Le Wrapped ${year} de ${name}`,
  titleServer: (name, year) => `Wrapped ${year} de ${name}`,
  memberHeadline: (top) => `messages · top ${top} % du serveur`,
  archetypeSummary: (label) => `Archétype : ${label}.`,
  voiceSuffix: 'de vocal',
  messagesWord: 'messages',
  eventsWord: 'évènements',
  launch: {
    heading: 'Kotbo Wrapped 2026 : ton année sur Discord',
    description: 'Tes messages, ton vocal, ton archétype et les moments forts de ton serveur, racontés en stories. Gratuit avec Kotbo.',
    open: 'Voir mon Wrapped',
    title: ['Ton année', 'sur Discord.'],
    sub: 'En stories, avec le son. Gratuit avec Kotbo.',
    tiles: ['Messages', 'Vocal', 'Archétype'],
  },
  slide: {
    kMessages: 'Messages', kVoice: 'Vocal', kStreak: 'Série', kRhythm: 'Rythme', kFavChannel: 'Salon favori',
    kMarkdown: 'Mise en forme', kReactions: 'Réactions', kLevels: 'Niveaux', kRoles: 'Rôles', kEvents: 'Évènements',
    kRpg: 'RPG', kArchetype: 'Ton archétype', kMembers: 'Membres', kActivity: 'Activité', kRecord: 'Jour record',
    kClimate: 'Climat', kTeam: 'Équipe',
    messagesYear: 'messages cette année', topOfServer: (n) => `Top ${n} % du serveur`, rank: (r, of) => `${r}e sur ${of}`,
    inVoice: 'de vocal', favChannel: (name) => `Salon favori : ${name}`, daysInARow: 'jours d’affilée',
    activeDays: (n) => `${n} jours actifs dans l’année`, peakHour: (h) => `${h} h`, yourPeak: 'ton heure de pointe',
    atNight: (n) => `${n} % de tes messages la nuit`, ofMessages: (n) => `${n} % de tes messages`,
    formatted: 'de messages mis en forme', reactionsGiven: 'réactions données', received: (n) => `${n} reçues`,
    level: (n) => `Niv. ${n}`, fromLevel: (n) => `parti du niveau ${n}`, xpGained: (n) => `${n} XP gagnés`,
    rolesEarned: 'rôles obtenus', events: 'évènements', giveawaysEntered: (n) => `${n} giveaways tentés`,
    won: (n) => `${n} gagnés`, yourAdventurer: 'ton aventurier', battles: (n) => `${n} combats`, dungeons: (n) => `${n} donjons`,
    members: 'membres', voiceOf: (h) => `${h} de vocal`, joins: (n) => `${n} arrivées`, messagesOneDay: 'messages en un jour',
    giveaways: (n) => `${n} giveaways`, participations: (n) => `${n} participations`, adventurers: 'aventuriers',
    reactions: 'réactions', avgPulse: 'Pulse moyen', ticketsResolved: 'tickets résolus', staffCount: (n) => `${n} membres du staff`,
  },
  archetypes: WRAPPED_ARCHETYPES,
};

const EN: ShareText = {
  htmlLang: 'en', ogLocale: 'en_US', numberLocale: 'en-US',
  aMember: 'A member',
  private: 'This Wrapped is private.',
  startYours: 'Start yours from your Discord server.',
  yourArchetype: 'YOUR ARCHETYPE',
  serverIn2026: 'The server in 2026',
  recap: 'RECAP',
  viewWrapped: 'View the Wrapped',
  addKotbo: 'Add Kotbo',
  herYear: 'their year in stories',
  relive: 'Relive the server’s year in stories.',
  titleMember: (name, year) => `${name}’s ${year} Wrapped`,
  titleServer: (name, year) => `${name}’s ${year} Wrapped`,
  memberHeadline: (top) => `messages · top ${top}% of the server`,
  archetypeSummary: (label) => `Archetype: ${label}.`,
  voiceSuffix: 'in voice',
  messagesWord: 'messages',
  eventsWord: 'events',
  launch: {
    heading: 'Kotbo Wrapped 2026: your year on Discord',
    description: 'Your messages, voice time, archetype and your server’s best moments, told as stories. Free with Kotbo.',
    open: 'See my Wrapped',
    title: ['Your year', 'on Discord.'],
    sub: 'In stories, with sound. Free with Kotbo.',
    tiles: ['Messages', 'Voice', 'Archetype'],
  },
  slide: {
    kMessages: 'Messages', kVoice: 'Voice', kStreak: 'Streak', kRhythm: 'Rhythm', kFavChannel: 'Favorite channel',
    kMarkdown: 'Formatting', kReactions: 'Reactions', kLevels: 'Levels', kRoles: 'Roles', kEvents: 'Events',
    kRpg: 'RPG', kArchetype: 'Your archetype', kMembers: 'Members', kActivity: 'Activity', kRecord: 'Record day',
    kClimate: 'Climate', kTeam: 'Team',
    messagesYear: 'messages this year', topOfServer: (n) => `Top ${n}% of the server`, rank: (r, of) => `#${r} of ${of}`,
    inVoice: 'in voice', favChannel: (name) => `Favorite channel: ${name}`, daysInARow: 'days in a row',
    activeDays: (n) => `${n} active days this year`, peakHour: (h) => `${h}:00`, yourPeak: 'your peak hour',
    atNight: (n) => `${n}% of your messages at night`, ofMessages: (n) => `${n}% of your messages`,
    formatted: 'of messages formatted', reactionsGiven: 'reactions given', received: (n) => `${n} received`,
    level: (n) => `Lvl ${n}`, fromLevel: (n) => `up from level ${n}`, xpGained: (n) => `${n} XP earned`,
    rolesEarned: 'roles earned', events: 'events', giveawaysEntered: (n) => `${n} giveaways entered`,
    won: (n) => `${n} won`, yourAdventurer: 'your adventurer', battles: (n) => `${n} battles`, dungeons: (n) => `${n} dungeons`,
    members: 'members', voiceOf: (h) => `${h} in voice`, joins: (n) => `${n} joins`, messagesOneDay: 'messages in one day',
    giveaways: (n) => `${n} giveaways`, participations: (n) => `${n} participations`, adventurers: 'adventurers',
    reactions: 'reactions', avgPulse: 'Average Pulse', ticketsResolved: 'tickets resolved', staffCount: (n) => `${n} staff members`,
  },
  archetypes: {
    night_owl: { label: 'The night owl', phrase: 'The server sleeps, you don’t.' },
    early_bird: { label: 'The early bird', phrase: 'First coffee, first message.' },
    voice_pillar: { label: 'The voice pillar', phrase: 'Always a mic on somewhere.' },
    marathoner: { label: 'The marathoner', phrase: 'Never a day without.' },
    connector: { label: 'The connector', phrase: 'Everybody knows you.' },
    vibe_maker: { label: 'The vibe maker', phrase: 'A reaction is worth a thousand words.' },
    explorer: { label: 'The explorer', phrase: 'A foot in every channel.' },
    regular: { label: 'The regular', phrase: 'Your channel, your home.' },
    adventurer: { label: 'The adventurer', phrase: 'Always a quest underway.' },
    giveaway_hunter: { label: 'The giveaway hunter', phrase: 'Always in the draw.' },
    habitue: { label: 'The faithful', phrase: 'Always at your post.' },
  },
};

export const shareText = (locale: ShareLocale): ShareText => (locale === 'en' ? EN : FR);

/** Espaces fines et insécables : absentes des polices du dépôt, elles s'afficheraient en carré. */
export const formatShareNumber = (value: number, locale: ShareLocale): string =>
  new Intl.NumberFormat(shareText(locale).numberLocale).format(Math.round(value)).replace(/\s/g, ' ');
