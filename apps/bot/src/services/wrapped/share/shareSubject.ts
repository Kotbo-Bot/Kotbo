/**
 * Ce qu'une image ou une page de partage du Wrapped a le droit de montrer.
 *
 * Tout passe par ce module : un snapshot (déjà expurgé par la lecture publique, ou serveur pour l'annonce) devient
 * un `ShareSubject` de chiffres et de libellés, jamais de contenu de message. Le sujet « générique » est ce que voit
 * quelqu'un qui ouvre un lien privé, révoqué ou inconnu : aucun nom, aucun chiffre, et surtout le même rendu dans
 * les trois cas, pour qu'on ne puisse pas deviner si un jeton a existé.
 */
import {
  WRAPPED_ARCHETYPES,
  WRAPPED_SCHEMA_VERSION,
  WRAPPED_YEAR,
  type WrappedMemberSnapshot,
  type WrappedServerSnapshot,
} from '@kotbo/contracts';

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

/** Espaces fines et insécables : absentes des polices du dépôt, elles s'afficheraient en carré. */
export const formatNumber = (value: number): string =>
  new Intl.NumberFormat('fr-FR').format(Math.round(value)).replace(/\s/g, ' ');

const hours = (value: number): string => `${formatNumber(value)} h`;

export const GENERIC_SUBJECT: ShareSubject = {
  kind: 'generic',
  version: `generic-${WRAPPED_SCHEMA_VERSION}`,
  accent: SHARE_ACCENT.generic,
  name: '',
  guildName: '',
  avatarUrl: null,
  guildIconUrl: null,
  bannerUrl: null,
  headline: null,
  archetype: null,
  summary: 'Ce Wrapped est privé. Lance le tien depuis ton serveur Discord.',
  figures: [],
  slides: [],
};

type MemberSlide = WrappedMemberSnapshot['slides'][number];
type ServerSlide = WrappedServerSnapshot['slides'][number];

function pick<T extends { id: string }, K extends T['id']>(slides: T[], id: K) {
  return slides.find((slide) => slide.id === id) as Extract<T, { id: K }> | undefined;
}

const kicker = (text: string) => text.toUpperCase();

function memberSlideImage(slide: MemberSlide): ShareSlideImage | null {
  switch (slide.id) {
    case 'messages': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Messages'), big: formatNumber(d.total), label: 'messages cette année', lines: [`Top ${formatNumber(d.topPercent)} % du serveur`, `${formatNumber(d.rank)}e sur ${formatNumber(d.ofMembers)}`] };
    }
    case 'voice': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Vocal'), big: hours(d.hours), label: 'de vocal', lines: d.topChannel ? [`Salon favori : ${d.topChannel.name}`] : [] };
    }
    case 'streak': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Série'), big: formatNumber(d.longestDays), label: 'jours d’affilée', lines: [`${formatNumber(d.activeDays)} jours actifs dans l’année`] };
    }
    case 'peak': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Rythme'), big: `${d.peakHour} h`, label: 'ton heure de pointe', lines: [`${formatNumber(d.nightPercent)} % de tes messages la nuit`] };
    }
    case 'favoriteChannel': {
      const d = slide.data.top;
      return { id: slide.id, kicker: kicker('Salon favori'), big: `#${d.name}`, label: `${formatNumber(d.percent)} % de tes messages`, lines: [] };
    }
    case 'markdown':
      return { id: slide.id, kicker: kicker('Mise en forme'), big: `${formatNumber(slide.data.percent)} %`, label: 'de messages mis en forme', lines: [] };
    case 'emojis': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Réactions'), big: formatNumber(d.reactionsGiven), label: 'réactions données', lines: d.reactionsReceived === null ? [] : [`${formatNumber(d.reactionsReceived)} reçues`] };
    }
    case 'levels': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Niveaux'), big: `Niv. ${d.toLevel}`, label: `parti du niveau ${d.fromLevel}`, lines: [`${formatNumber(d.xpGained)} XP gagnés`] };
    }
    case 'roles':
      return { id: slide.id, kicker: kicker('Rôles'), big: formatNumber(slide.data.total), label: 'rôles obtenus', lines: [] };
    case 'eventsGiveaways': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Évènements'), big: formatNumber(d.events), label: 'évènements', lines: [`${formatNumber(d.giveawaysEntered)} giveaways tentés`, `${formatNumber(d.giveawaysWon)} gagnés`] };
    }
    case 'rpg': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('RPG'), big: `Niv. ${d.level}`, label: 'ton aventurier', lines: [`${formatNumber(d.battles)} combats`, `${formatNumber(d.dungeons)} donjons`] };
    }
    case 'personality': {
      const meta = WRAPPED_ARCHETYPES[slide.data.archetype.id];
      return { id: slide.id, kicker: kicker('Ton archétype'), big: meta.label, label: meta.phrase, lines: [] };
    }
    // `intro`, `end`, `accomplices` et `staff` n'ont pas de chiffre à montrer (les deux derniers nomment d'autres personnes).
    default:
      return null;
  }
}

function serverSlideImage(slide: ServerSlide): ShareSlideImage | null {
  switch (slide.id) {
    case 'intro':
      return { id: slide.id, kicker: kicker('Membres'), big: formatNumber(slide.data.members), label: 'membres', lines: [] };
    case 'activity': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Activité'), big: formatNumber(d.messages), label: 'messages cette année', lines: [`${hours(d.voiceHours)} de vocal`, `${formatNumber(d.joined)} arrivées`] };
    }
    case 'recordDay':
      return { id: slide.id, kicker: kicker('Jour record'), big: formatNumber(slide.data.messages), label: 'messages en un jour', lines: [slide.data.date] };
    case 'eventsGiveaways': {
      const d = slide.data;
      return { id: slide.id, kicker: kicker('Évènements'), big: formatNumber(d.events), label: 'évènements', lines: [`${formatNumber(d.giveaways)} giveaways`, `${formatNumber(d.eventParticipations)} participations`] };
    }
    case 'rpg':
      return { id: slide.id, kicker: kicker('RPG'), big: formatNumber(slide.data.adventurers), label: 'aventuriers', lines: [`${formatNumber(slide.data.battles)} combats`] };
    case 'reactions':
      return { id: slide.id, kicker: kicker('Réactions'), big: formatNumber(slide.data.total), label: 'réactions', lines: [] };
    case 'markdown':
      return { id: slide.id, kicker: kicker('Mise en forme'), big: `${formatNumber(slide.data.percent)} %`, label: 'de messages mis en forme', lines: [] };
    case 'climate':
      if (slide.data.pulseAverage === null) return null;
      return { id: slide.id, kicker: kicker('Climat'), big: formatNumber(slide.data.pulseAverage), label: 'Pulse moyen', lines: [] };
    case 'staffSummary':
      return { id: slide.id, kicker: kicker('Équipe'), big: formatNumber(slide.data.ticketsResolved), label: 'tickets résolus', lines: [`${formatNumber(slide.data.staffCount)} membres du staff`] };
    // `podium` nomme des membres : jamais sur une image publique.
    default:
      return null;
  }
}

const version = (meta: { computedAt: string; schemaVersion: number }, tag: string) =>
  `${tag}-${meta.schemaVersion}-${Date.parse(meta.computedAt) || 0}`;

/** Wrapped membre partagé. À appeler avec le snapshot de `readPublicShared` (autres membres déjà retirés). */
export function memberSubject(snapshot: WrappedMemberSnapshot): ShareSubject {
  const slides = snapshot.slides;
  const messages = pick(slides, 'messages')?.data;
  const voice = pick(slides, 'voice')?.data;
  const meta = WRAPPED_ARCHETYPES[snapshot.archetype.id];
  const name = snapshot.subject.displayName ?? 'Un membre';

  const headline: ShareFigure | null = messages
    ? { value: formatNumber(messages.total), label: `messages · top ${formatNumber(messages.topPercent)} % du serveur` }
    : voice ? { value: hours(voice.hours), label: 'de vocal' } : null;
  const parts = [messages && `${formatNumber(messages.total)} messages`, voice && `${hours(voice.hours)} de vocal`].filter(Boolean);

  return {
    kind: 'member',
    version: version(snapshot.meta, 'm'),
    accent: SHARE_ACCENT.member,
    name,
    guildName: snapshot.guild.name,
    avatarUrl: snapshot.subject.avatarUrl,
    guildIconUrl: snapshot.guild.iconUrl,
    bannerUrl: snapshot.guild.bannerUrl,
    headline,
    archetype: meta,
    summary: `${parts.length ? `${parts.join(', ')}. ` : ''}Archétype : ${meta.label.toLowerCase()}.`,
    figures: [],
    slides: slides.map((slide) => memberSlideImage(slide)).filter((s): s is ShareSlideImage => s !== null),
  };
}

/** Wrapped serveur public, ou serveur lu par l'annonce du bot. */
export function serverSubject(snapshot: WrappedServerSnapshot): ShareSubject {
  const activity = pick(snapshot.slides, 'activity')?.data;
  const members = pick(snapshot.slides, 'intro')?.data.members;
  const record = pick(snapshot.slides, 'recordDay')?.data;
  const events = pick(snapshot.slides, 'eventsGiveaways')?.data;
  const reactions = pick(snapshot.slides, 'reactions')?.data;

  const candidates: Array<ShareFigure | null> = [
    activity ? { value: formatNumber(activity.messages), label: 'messages' } : null,
    activity ? { value: hours(activity.voiceHours), label: 'de vocal' } : null,
    members ? { value: formatNumber(members), label: 'membres' } : null,
    events ? { value: formatNumber(events.events), label: 'évènements' } : null,
    record ? { value: formatNumber(record.messages), label: 'messages en un jour' } : null,
    reactions ? { value: formatNumber(reactions.total), label: 'réactions' } : null,
  ];
  const figures = candidates.filter((f): f is ShareFigure => f !== null && f.value !== '0' && f.value !== '0 h');
  const parts = [activity && `${formatNumber(activity.messages)} messages`, activity && `${hours(activity.voiceHours)} de vocal`, events && events.events > 0 && `${formatNumber(events.events)} évènements`].filter(Boolean);

  return {
    kind: 'server',
    version: version(snapshot.meta, 's'),
    accent: SHARE_ACCENT.server,
    name: snapshot.guild.name,
    guildName: snapshot.guild.name,
    avatarUrl: null,
    guildIconUrl: snapshot.guild.iconUrl,
    bannerUrl: snapshot.guild.bannerUrl,
    headline: activity && activity.messages > 0 ? { value: formatNumber(activity.messages), label: 'messages cette année' } : figures[0] ?? null,
    archetype: null,
    summary: `${parts.length ? `${parts.join(', ')}. ` : ''}Revis l’année du serveur en stories.`,
    figures,
    slides: snapshot.slides.map((slide) => serverSlideImage(slide)).filter((s): s is ShareSlideImage => s !== null),
  };
}

export const shareTitle = (subject: ShareSubject): string => {
  if (subject.kind === 'member') return `Le Wrapped ${WRAPPED_YEAR} de ${subject.name}`;
  if (subject.kind === 'server') return `Wrapped ${WRAPPED_YEAR} de ${subject.name}`;
  return `Kotbo Wrapped ${WRAPPED_YEAR}`;
};
