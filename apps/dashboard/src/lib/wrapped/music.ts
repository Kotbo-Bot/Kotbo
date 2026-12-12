/**
 * Bande-son du Wrapped : catalogue des pistes (toutes sous licence libre) et plan d'écoute par parcours.
 *
 * Les fichiers audio sont dans apps/dashboard/public/wrapped-audio/<slug>.mp3 (branche feat/wrapped-audio),
 * servis avec le dashboard sous `/wrapped-audio`. `VITE_WRAPPED_AUDIO_BASE` peut les rediriger vers un CDN.
 * Un fichier absent ou illisible ne lève aucune erreur : le Wrapped se joue en silence.
 *
 * Règles du plan : une piste par segment d'ambiance, prise dans la réserve du parcours ; aucune piste n'est
 * partagée entre deux parcours, aucune ne revient dans un même parcours.
 */
import type { StoryMood, StoryRoute } from './stories';

export interface WrappedTrack {
  title: string;
  artist: string;
  album: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  /** Ambiance de la pochette et du plan. */
  mood: StoryMood;
}

const CC4 = ['CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'] as const;
const CC0 = ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'] as const;
const CC2 = ['CC BY 2.0 FR', 'https://creativecommons.org/licenses/by/2.0/fr/'] as const;
const INC = 'incompetech.com';
const IA = 'https://archive.org/details/';
const km = (title: string, isrc: string, mood: StoryMood): WrappedTrack => ({
  title, artist: 'Kevin MacLeod', album: INC, license: CC4[0], licenseUrl: CC4[1],
  sourceUrl: `https://incompetech.com/music/royalty-free/index.html?isrc=${isrc}`, mood,
});
const lf = (title: string, album: string, ia: string, mood: StoryMood): WrappedTrack => ({
  title, artist: 'Loyalty Freak Music', album, license: CC0[0], licenseUrl: CC0[1], sourceUrl: IA + ia, mood,
});
const up = (title: string, artist: string, slug: string, code: string, mood: StoryMood): WrappedTrack => ({
  title, artist, album: 'Uppbeat', license: `Uppbeat (licence ${code})`, licenseUrl: 'https://uppbeat.io/terms-of-use',
  sourceUrl: `https://uppbeat.io/track/${slug}`, mood,
});
const jn = (title: string, mood: StoryMood): WrappedTrack => ({
  title, artist: 'Juanitos', album: 'Exotica', license: CC2[0], licenseUrl: CC2[1], sourceUrl: `${IA}Exotica-5081`, mood,
});
const ROBOT = 'ROBOTDANCE';
const ROLLER = 'LoyaltyFreakMusic-ROLLERDISCODANCEDANCE';
const RNB = 'LoyaltyFreakMusic-INSTRUMENTALRBBEATSTOSINGORRAPON';
const POSITIVE = 'LoyaltyFreakMusicPOSITIVEATTITUDE20170920175908839';

export const TRACKS: Record<string, WrappedTrack> = {
  funkorama: km('Funkorama', 'USUAN1100474', 'douce'),
  'getting-it-done': km('Getting it Done', 'USUAN1800004', 'douce'),
  'voxel-revolution': km('Voxel Revolution', 'USUAN2000025', 'chill'),
  pamgaea: km('Pamgaea', 'USUAN1300036', 'epique'),
  'rollin-at-5': km('Rollin at 5', 'USUAN1400029', 'epique'),
  'so-alive': lf('Everyone is so alive', 'ROBOT DANCE !', ROBOT, 'relais'),
  'after-party': lf('After Party', 'ROBOT DANCE !', ROBOT, 'chill'),
  'feels-good': lf('It feels good to be alive too', 'ROBOT DANCE !', ROBOT, 'chill'),
  'sweat-time': lf('Sweat Time !', 'ROLLER DISCO DANCE DANCE', ROLLER, 'relais'),
  'dance-robot': lf('Dance Robot ACTIVATE', 'ROLLER DISCO DANCE DANCE', ROLLER, 'relais'),
  sunglasses: lf('Sunglasses', 'Instrumental R&B beats to sing or rap on', RNB, 'epique'),
  'walking-shoes': lf('Walking Shoes', 'Instrumental R&B beats to sing or rap on', RNB, 'epique'),
  'summer-pride': lf('Summer Pride', 'Instrumental R&B beats to sing or rap on', RNB, 'epique'),
  'go-to-the-picnic': lf('Go to the Picnic', 'POSITIVE ATTITUDE !', POSITIVE, 'douce'),
  'hug-convoy': lf('Hug Convoy', 'POSITIVE ATTITUDE !', POSITIVE, 'douce'),
  'sweet-sun': lf('Sweet Sun', 'POSITIVE ATTITUDE !', POSITIVE, 'relais'),
  funkula: jn('Funkula', 'douce'),
  sambarama: jn('Sambarama', 'fete'),
  fade: up('Fade', 'Qube', 'qube/fade', '4O6QWE67QGPDGHUN', 'fete'),
  'neon-tears': up('Neon Tears', 'Hartzmann', 'hartzmann/neon-tears', '45UARE6EDTE85DS1', 'fete'),
  dreamflux: up('Dreamflux', 'Trinity', 'trinity/dreamflux', 'OUAYX4N8YTPVML0B', 'relais'),
  exotica: jn('Exotica', 'douce'),
  'la-course': jn('La Course', 'fete'),
  'love-got-you': up('Love Got You', 'Pecan Pie', 'pecan-pie/love-got-you', 'LFBFLMGG1PCBNKAN', 'relais'),
  'en-croisiere': jn('En Croisière', 'relais'),
  'show-your-moves': km('Show Your Moves', 'USUAN1100751', 'intro'),
  'happy-bee-surf': km('Happy Bee - Surf', 'USUAN1300015', 'chill'),
  motivator: km('Motivator', 'USUAN1100803', 'epique'),
  'raving-energy-faster': km('Raving Energy (faster)', 'USUAN1900012', 'intro'),
  'montauk-point': km('Montauk Point', 'USUAN1400013', 'intro'),
  'disco-con-tutti': km('Disco con Tutti', 'USUAN1200091', 'chill'),
  realizer: km('Realizer', 'USUAN1900024', 'epique'),
  'bit-shift': km('Bit Shift', 'USUAN1600045', 'intro'),
  nonstop: km('Nonstop', 'USUAN1600042', 'epique'),
};

export type MusicRoute = Exclude<StoryRoute, 'small'> | 'small';
type Pool = Partial<Record<StoryMood, string[]>>;

/** Réserve de chaque parcours : ambiance -> pistes dans l'ordre d'écoute. */
export const PLAYLISTS: Record<StoryRoute, Pool> = {
  member: {
    intro: ['show-your-moves'], chill: ['happy-bee-surf'], douce: ['funkorama', 'getting-it-done'],
    epique: ['sunglasses', 'motivator'], fete: ['sambarama'], relais: ['love-got-you', 'sweat-time'],
  },
  server: {
    intro: ['bit-shift'], chill: ['after-party', 'voxel-revolution'], epique: ['walking-shoes', 'pamgaea'],
    douce: ['funkula', 'go-to-the-picnic'], fete: ['fade'], relais: ['en-croisiere', 'nonstop'],
  },
  global: { intro: ['montauk-point'], epique: ['rollin-at-5'], fete: ['neon-tears'], relais: ['so-alive', 'dreamflux'] },
  staff: {
    chill: ['disco-con-tutti', 'feels-good'], epique: ['summer-pride', 'realizer'], douce: ['exotica'],
    fete: ['la-course'], relais: ['dance-robot'],
  },
  trailer: { intro: ['raving-energy-faster'] },
  small: { douce: ['hug-convoy'], relais: ['sweet-sun'] },
};

export interface ListeningPlan {
  /** Pour chaque slide, l'indice du segment sonore. */
  segment: number[];
  /** Une piste par segment (`null` : la réserve de l'ambiance est vide). */
  tracks: Array<string | null>;
  /** Pistes de rechange, pour une pause longue ou un récap laissé ouvert. */
  spare: string[];
}

/** Une piste par segment d'ambiance, prise dans la réserve du parcours, jamais rejouée. */
export function listeningPlan(route: StoryRoute, moods: readonly StoryMood[], playlists: Record<StoryRoute, Pool> = PLAYLISTS): ListeningPlan {
  const pool: Record<string, string[]> = {};
  for (const [mood, list] of Object.entries(playlists[route] ?? {})) pool[mood] = [...(list ?? [])];
  const segment: number[] = [];
  const tracks: Array<string | null> = [];
  let last: StoryMood | null = null;
  for (const mood of moods) {
    if (mood !== last) {
      const queue = pool[mood] ?? [];
      tracks.push(queue.length ? (queue.shift() as string) : null);
      last = mood;
    }
    segment.push(tracks.length - 1);
  }
  const spare = [...(pool.relais ?? []), ...Object.entries(pool).filter(([mood]) => mood !== 'relais').flatMap(([, list]) => list)];
  return { segment, tracks, spare };
}

/** Base par défaut : les pistes sont servies avec le dashboard (même origine, pas de CORS). */
export const DEFAULT_AUDIO_BASE = '/wrapped-audio';

/** Base des fichiers audio ; `VITE_WRAPPED_AUDIO_BASE` la remplace (CDN futur), `off` coupe le son. */
export function audioBase(): string {
  const env = String(import.meta.env?.VITE_WRAPPED_AUDIO_BASE ?? '').trim().replace(/\/+$/, '');
  if (env === 'off') return '';
  return env || DEFAULT_AUDIO_BASE;
}

export function trackUrl(slug: string, base: string = audioBase()): string | null {
  return base ? `${base}/${slug}.mp3` : null;
}

/** Les pistes d'un parcours, dans l'ordre d'écoute, pour les crédits du récap (CC BY exige l'attribution). */
export function creditsOf(route: StoryRoute, playlists: Record<StoryRoute, Pool> = PLAYLISTS): Array<{ slug: string; mood: StoryMood; track: WrappedTrack }> {
  return Object.entries(playlists[route] ?? {}).flatMap(([mood, list]) =>
    (list ?? []).map((slug) => ({ slug, mood: mood as StoryMood, track: TRACKS[slug] })),
  );
}
