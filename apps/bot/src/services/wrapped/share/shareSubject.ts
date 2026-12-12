/**
 * Ce qu'une image ou une page de partage du Wrapped a le droit de montrer.
 *
 * Tout passe par ce module : un snapshot (déjà expurgé par la lecture publique, ou serveur pour l'annonce) devient
 * un `ShareSubject` de chiffres et de libellés, jamais de contenu de message. Le sujet « générique » est ce que voit
 * quelqu'un qui ouvre un lien privé, révoqué ou inconnu : aucun nom, aucun chiffre, et surtout le même rendu dans
 * les trois cas, pour qu'on ne puisse pas deviner si un jeton a existé.
 */
import {
  WRAPPED_SCHEMA_VERSION,
  WRAPPED_YEAR,
  type WrappedMemberSnapshot,
  type WrappedServerSnapshot,
} from '@kotbo/contracts';
import { DEFAULT_SHARE_LOCALE, formatShareNumber, shareText, type ShareLocale, type ShareText } from './shareText.js';

export type ShareKind = 'member' | 'server' | 'generic';

export const SHARE_ACCENT = { member: '#a78bfa', server: '#34d399', generic: '#a78bfa' } as const;

export interface ShareFigure {
  value: string;
  label: string;
}

/** Une slide mise en image 1080 x 1920 : un kicker, un gros chiffre, une légende et jusqu'à trois lignes. */
export interface ShareSlideImage {
  id: string;
  kicker: string;
  big: string;
  label: string;
  lines: string[];
}

export interface ShareSubject {
  kind: ShareKind;
  /** Langue des textes de l'image et de la page. */
  locale: ShareLocale;
  /** Identifie le contenu : change dès que le snapshot est recalculé. Sert d'ETag et de clé de cache. */
  version: string;
  accent: string;
  /** Membre ou serveur nommé ; vide pour le générique. */
  name: string;
  guildName: string;
  avatarUrl: string | null;
  guildIconUrl: string | null;
  bannerUrl: string | null;
  /** Le gros chiffre de l'affiche. */
  headline: ShareFigure | null;
  /** Archétype du membre (libellé + phrase). */
  archetype: { label: string; phrase: string } | null;
  /** Description sans donnée privée, pour og:description. */
  summary: string;
  /** Chiffres de la mosaïque (quatre quand c'est possible). */
  figures: ShareFigure[];
  slides: ShareSlideImage[];
}

const GENERIC_BASE = {
  kind: 'generic', accent: SHARE_ACCENT.generic, name: '', guildName: '', avatarUrl: null, guildIconUrl: null,
  bannerUrl: null, headline: null, archetype: null, figures: [], slides: [],
} as const;

const buildGeneric = (locale: ShareLocale): ShareSubject => {
  const t = shareText(locale);
  return { ...GENERIC_BASE, locale, version: `generic-${WRAPPED_SCHEMA_VERSION}${locale === 'fr' ? '' : `-${locale}`}`, summary: `${t.private} ${t.startYours}`, figures: [], slides: [] };
};

/** Ce que voit quelqu'un qui ouvre un lien privé, révoqué ou inconnu : identique dans les trois cas, par langue. */
export const GENERIC_SUBJECT: ShareSubject = buildGeneric('fr');
const GENERIC_EN = buildGeneric('en');
export const genericSubject = (locale: ShareLocale = DEFAULT_SHARE_LOCALE): ShareSubject => (locale === 'en' ? GENERIC_EN : GENERIC_SUBJECT);

type MemberSlide = WrappedMemberSnapshot['slides'][number];
type ServerSlide = WrappedServerSnapshot['slides'][number];

function pick<T extends { id: string }, K extends T['id']>(slides: T[], id: K) {
  return slides.find((slide) => slide.id === id) as Extract<T, { id: K }> | undefined;
}

const kicker = (text: string) => text.toUpperCase();

function memberSlideImage(slide: MemberSlide, locale: ShareLocale): ShareSlideImage | null {
  const t = shareText(locale).slide;
  const n = (value: number) => formatShareNumber(value, locale);
  const h = (value: number) => `${n(value)} h`;
  switch (slide.id) {
    case 'messages': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kMessages), big: n(d.total), label: t.messagesYear, lines: [t.topOfServer(n(d.topPercent)), t.rank(n(d.rank), n(d.ofMembers))] };
    }
    case 'voice': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kVoice), big: h(d.hours), label: t.inVoice, lines: d.topChannel ? [t.favChannel(d.topChannel.name)] : [] };
    }
    case 'streak': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kStreak), big: n(d.longestDays), label: t.daysInARow, lines: [t.activeDays(n(d.activeDays))] };
    }
    case 'peak': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kRhythm), big: t.peakHour(d.peakHour), label: t.yourPeak, lines: [t.atNight(n(d.nightPercent))] };
    }
    case 'favoriteChannel': {
      const d = slide.data.top;
      return { id: slide.id, kicker: kicker(t.kFavChannel), big: `#${d.name}`, label: t.ofMessages(n(d.percent)), lines: [] };
    }
    case 'markdown':
      return { id: slide.id, kicker: kicker(t.kMarkdown), big: `${n(slide.data.percent)} %`, label: t.formatted, lines: [] };
    case 'emojis': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kReactions), big: n(d.reactionsGiven), label: t.reactionsGiven, lines: d.reactionsReceived === null ? [] : [t.received(n(d.reactionsReceived))] };
    }
    case 'levels': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kLevels), big: t.level(d.toLevel), label: t.fromLevel(d.fromLevel), lines: [t.xpGained(n(d.xpGained))] };
    }
    case 'roles':
      return { id: slide.id, kicker: kicker(t.kRoles), big: n(slide.data.total), label: t.rolesEarned, lines: [] };
    case 'eventsGiveaways': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kEvents), big: n(d.events), label: t.events, lines: [t.giveawaysEntered(n(d.giveawaysEntered)), t.won(n(d.giveawaysWon))] };
    }
    case 'rpg': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kRpg), big: t.level(d.level), label: t.yourAdventurer, lines: [t.battles(n(d.battles)), t.dungeons(n(d.dungeons))] };
    }
    case 'personality': {
      const meta = shareText(locale).archetypes[slide.data.archetype.id];
      return { id: slide.id, kicker: kicker(t.kArchetype), big: meta.label, label: meta.phrase, lines: [] };
    }
    // `intro`, `end`, `accomplices` et `staff` n'ont pas de chiffre à montrer (les deux derniers nomment d'autres personnes).
    default:
      return null;
  }
}

function serverSlideImage(slide: ServerSlide, locale: ShareLocale): ShareSlideImage | null {
  const t = shareText(locale).slide;
  const n = (value: number) => formatShareNumber(value, locale);
  const h = (value: number) => `${n(value)} h`;
  switch (slide.id) {
    case 'intro':
      return { id: slide.id, kicker: kicker(t.kMembers), big: n(slide.data.members), label: t.members, lines: [] };
    case 'activity': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kActivity), big: n(d.messages), label: t.messagesYear, lines: [t.voiceOf(h(d.voiceHours)), t.joins(n(d.joined))] };
    }
    case 'recordDay':
      return { id: slide.id, kicker: kicker(t.kRecord), big: n(slide.data.messages), label: t.messagesOneDay, lines: [slide.data.date] };
    case 'eventsGiveaways': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker(t.kEvents), big: n(d.events), label: t.events, lines: [t.giveaways(n(d.giveaways)), t.participations(n(d.eventParticipations))] };
    }
    case 'rpg':
      return { id: slide.id, kicker: kicker(t.kRpg), big: n(slide.data.adventurers), label: t.adventurers, lines: [t.battles(n(slide.data.battles))] };
    case 'reactions':
      return { id: slide.id, kicker: kicker(t.kReactions), big: n(slide.data.total), label: t.reactions, lines: [] };
    case 'markdown':
      return { id: slide.id, kicker: kicker(t.kMarkdown), big: `${n(slide.data.percent)} %`, label: t.formatted, lines: [] };
    case 'climate':
      if (slide.data.pulseAverage === null) return null;
      return { id: slide.id, kicker: kicker(t.kClimate), big: n(slide.data.pulseAverage), label: t.avgPulse, lines: [] };
    case 'staffSummary':
      return { id: slide.id, kicker: kicker(t.kTeam), big: n(slide.data.ticketsResolved), label: t.ticketsResolved, lines: [t.staffCount(n(slide.data.staffCount))] };
    // `podium` nomme des membres : jamais sur une image publique.
    default:
      return null;
  }
}

const version = (meta: { computedAt: string; schemaVersion: number }, tag: string, locale: ShareLocale) =>
  `${tag}-${meta.schemaVersion}-${Date.parse(meta.computedAt) || 0}${locale === 'fr' ? '' : `-${locale}`}`;

/** Wrapped membre partagé. À appeler avec le snapshot de `readPublicShared` (autres membres déjà retirés). */
export function memberSubject(snapshot: WrappedMemberSnapshot, locale: ShareLocale = DEFAULT_SHARE_LOCALE): ShareSubject {
  const t = shareText(locale);
  const n = (value: number) => formatShareNumber(value, locale);
  const slides = snapshot.slides;
  const messages = pick(slides, 'messages')?.data;
  const voice = pick(slides, 'voice')?.data;
  const meta = t.archetypes[snapshot.archetype.id];
  const name = snapshot.subject.displayName ?? t.aMember;

  const headline: ShareFigure | null = messages
    ? { value: n(messages.total), label: t.memberHeadline(n(messages.topPercent)) }
    : voice ? { value: `${n(voice.hours)} h`, label: t.voiceSuffix } : null;
  const parts = [messages && `${n(messages.total)} ${t.messagesWord}`, voice && `${n(voice.hours)} h ${t.voiceSuffix}`].filter(Boolean);

  return {
    kind: 'member',
    locale,
    version: version(snapshot.meta, 'm', locale),
    accent: SHARE_ACCENT.member,
    name,
    guildName: snapshot.guild.name,
    avatarUrl: snapshot.subject.avatarUrl,
    guildIconUrl: snapshot.guild.iconUrl,
    bannerUrl: snapshot.guild.bannerUrl,
    headline,
    archetype: meta,
    summary: `${parts.length ? `${parts.join(', ')}. ` : ''}${t.archetypeSummary(locale === 'fr' ? meta.label.toLowerCase() : meta.label)}`,
    figures: [],
    slides: slides.map((slide) => memberSlideImage(slide, locale)).filter((s): s is ShareSlideImage => s !== null),
  };
}

/** Wrapped serveur public, ou serveur lu par l'annonce du bot. */
export function serverSubject(snapshot: WrappedServerSnapshot, locale: ShareLocale = DEFAULT_SHARE_LOCALE): ShareSubject {
  const t = shareText(locale);
  const n = (value: number) => formatShareNumber(value, locale);
  const hours = (value: number) => `${n(value)} h`;
  const activity = pick(snapshot.slides, 'activity')?.data;
  const members = pick(snapshot.slides, 'intro')?.data.members;
  const record = pick(snapshot.slides, 'recordDay')?.data;
  const events = pick(snapshot.slides, 'eventsGiveaways')?.data;
  const reactions = pick(snapshot.slides, 'reactions')?.data;

  const candidates: Array<ShareFigure | null> = [
    activity ? { value: n(activity.messages), label: t.messagesWord } : null,
    activity ? { value: hours(activity.voiceHours), label: t.voiceSuffix } : null,
    members ? { value: n(members), label: t.slide.members } : null,
    events ? { value: n(events.events), label: t.eventsWord } : null,
    record ? { value: n(record.messages), label: t.slide.messagesOneDay } : null,
    reactions ? { value: n(reactions.total), label: t.slide.reactions } : null,
  ];
  const figures = candidates.filter((f): f is ShareFigure => f !== null && f.value !== '0' && f.value !== '0 h');
  const parts = [activity && `${n(activity.messages)} ${t.messagesWord}`, activity && `${hours(activity.voiceHours)} ${t.voiceSuffix}`, events && events.events > 0 && `${n(events.events)} ${t.eventsWord}`].filter(Boolean);

  return {
    kind: 'server',
    locale,
    version: version(snapshot.meta, 's', locale),
    accent: SHARE_ACCENT.server,
    name: snapshot.guild.name,
    guildName: snapshot.guild.name,
    avatarUrl: null,
    guildIconUrl: snapshot.guild.iconUrl,
    bannerUrl: snapshot.guild.bannerUrl,
    headline: activity && activity.messages > 0 ? { value: n(activity.messages), label: t.slide.messagesYear } : figures[0] ?? null,
    archetype: null,
    summary: `${parts.length ? `${parts.join(', ')}. ` : ''}${t.relive}`,
    figures,
    slides: snapshot.slides.map((slide) => serverSlideImage(slide, locale)).filter((s): s is ShareSlideImage => s !== null),
  };
}

export const shareTitle = (subject: ShareSubject): string => {
  const t: ShareText = shareText(subject.locale);
  if (subject.kind === 'member') return t.titleMember(subject.name, WRAPPED_YEAR);
  if (subject.kind === 'server') return t.titleServer(subject.name, WRAPPED_YEAR);
  return `Kotbo Wrapped ${WRAPPED_YEAR}`;
};
