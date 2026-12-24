/**
 * Moteur de stories du Kotbo Wrapped : transforme un snapshot du contrat en liste de
 * slides prêtes à jouer (couleur, ambiance sonore, durée), dans l'ordre du récit.
 *
 * Le serveur a déjà filtré les slides sans données et appliqué le plafond ; on rejoue
 * le plafond ici par sécurité (un snapshot ancien, un test admin) avec la même règle que
 * la maquette : on retire d'abord la priorité la plus faible (le plus grand nombre).
 */
import {
  WRAPPED_SLIDE_PRIORITY,
  WRAPPED_THRESHOLDS,
  type WrappedGlobalSnapshot,
  type WrappedMemberSnapshot,
  type WrappedServerSnapshot,
  type WrappedSlideOf,
  type WrappedStaffSheet,
  type WrappedStaffSnapshot,
} from '@kotbo/contracts';

export type StoryAccent = 'violet' | 'blue' | 'green' | 'rose' | 'orange' | 'cyan';
/** Segment sonore : une piste par changement d'ambiance. */
export type StoryMood = 'intro' | 'chill' | 'douce' | 'epique' | 'fete' | 'relais';
export type StoryRoute = 'member' | 'server' | 'global' | 'staff' | 'trailer' | 'small';

export interface StoryStyle {
  accent: StoryAccent;
  mood: StoryMood;
  /** Contenu aligné en haut (listes longues). */
  up?: boolean;
  /** Fond « cinéma » de la bande-annonce. */
  cine?: boolean;
  /** Durée en ms ; 0 : la slide n'avance jamais seule. */
  dur?: number;
  /** Bloquée tant que l'action attendue (quiz) n'a pas eu lieu. */
  locked?: boolean;
}

export const DEFAULT_SLIDE_MS = 7000;

export interface StoryItem<D = unknown> extends StoryStyle {
  /** Identifiant unique dans le parcours (clé du rendu). */
  key: string;
  id: string;
  priority: number;
  data: D;
}

const S = (accent: StoryAccent, mood: StoryMood, extra: Partial<StoryStyle> = {}): StoryStyle => ({ accent, mood, ...extra });

export const MEMBER_STYLE: Record<keyof typeof WRAPPED_SLIDE_PRIORITY.member, StoryStyle> = {
  intro: S('violet', 'intro'),
  messages: S('violet', 'intro'),
  voice: S('cyan', 'intro'),
  streak: S('orange', 'chill'),
  peak: S('blue', 'chill'),
  favoriteChannel: S('orange', 'chill', { locked: true }),
  markdown: S('green', 'chill'),
  emojis: S('rose', 'chill'),
  accomplices: S('rose', 'douce', { up: true }),
  levels: S('blue', 'epique'),
  roles: S('violet', 'epique'),
  eventsGiveaways: S('cyan', 'epique'),
  rpg: S('green', 'epique'),
  staff: S('orange', 'douce'),
  personality: S('violet', 'epique', { dur: 8500 }),
  end: S('green', 'fete'),
};

export const SERVER_STYLE: Record<keyof typeof WRAPPED_SLIDE_PRIORITY.server, StoryStyle> = {
  intro: S('violet', 'intro'),
  activity: S('green', 'intro'),
  recordDay: S('orange', 'chill'),
  podium: S('blue', 'epique'),
  highlights: S('cyan', 'epique', { up: true }),
  eventsGiveaways: S('rose', 'epique'),
  rpg: S('green', 'epique'),
  reactions: S('orange', 'chill'),
  markdown: S('blue', 'chill'),
  climate: S('green', 'douce'),
  roles: S('violet', 'douce'),
  trophiesTalk: S('orange', 'epique', { up: true }),
  trophiesShare: S('rose', 'epique', { up: true }),
  unusedAssets: S('cyan', 'chill'),
  staffSummary: S('rose', 'douce'),
  kotboMoved: S('violet', 'epique', { cine: true }),
  kotboUsed: S('cyan', 'douce', { cine: true, up: true }),
  end: S('violet', 'fete', { dur: 9000 }),
};

export const GLOBAL_STYLE: Record<keyof typeof WRAPPED_SLIDE_PRIORITY.global, StoryStyle> = {
  servers: S('blue', 'intro'),
  totals: S('green', 'epique'),
  topServer: S('orange', 'epique'),
  personality: S('violet', 'fete'),
};

export const STAFF_STYLE: Record<keyof typeof WRAPPED_SLIDE_PRIORITY.staff, StoryStyle> = {
  teamReport: S('cyan', 'chill'),
  firstResponse: S('green', 'chill'),
  promotions: S('violet', 'epique', { up: true }),
  absences: S('blue', 'douce'),
  arrivals: S('rose', 'douce'),
  meetingsTasks: S('orange', 'chill'),
  mvp: S('orange', 'epique'),
};

/** La fiche perso du staff, ajoutée en dernier : priorité 0, jamais écartée. */
export const STAFF_SHEET_STYLE: StoryStyle = S('violet', 'fete', { up: true });

type Prioritised = { id: string; priority: number };

/**
 * Plafond de longueur : tant qu'il reste plus de `max` slides, on retire celle dont la
 * priorité est la plus faible (nombre le plus grand, la plus tardive en cas d'égalité).
 * La priorité 0 reste toujours. L'ordre du récit est conservé.
 */
export function capByPriority<T extends { priority: number }>(slides: readonly T[], max: number = WRAPPED_THRESHOLDS.maxSlides): { kept: T[]; dropped: T[] } {
  const kept = slides.slice();
  const dropped: T[] = [];
  while (kept.length > max) {
    let worst = -1;
    kept.forEach((slide, i) => {
      if (slide.priority && (worst < 0 || slide.priority >= kept[worst].priority)) worst = i;
    });
    if (worst < 0) break;
    dropped.push(kept.splice(worst, 1)[0]);
  }
  return { kept, dropped };
}

function toItems<M extends Record<string, unknown>>(
  slides: ReadonlyArray<WrappedSlideOf<M> | Prioritised & { data: unknown }>,
  styles: Record<string, StoryStyle>,
  priorities: Record<string, number>,
): StoryItem[] {
  const seen = new Set<string>();
  const items: StoryItem[] = [];
  for (const slide of slides) {
    const style = styles[slide.id];
    // Un type inconnu (contrat plus récent que ce front) est ignoré, jamais rendu à moitié.
    if (!style || seen.has(slide.id)) continue;
    seen.add(slide.id);
    items.push({ key: slide.id, id: slide.id, priority: priorities[slide.id] ?? slide.priority, data: slide.data, ...style });
  }
  return capByPriority(items).kept;
}

/** Les slides d'un Wrapped membre ; le parcours « petit serveur » n'a qu'un écran. */
export function memberStory(snapshot: WrappedMemberSnapshot): { route: StoryRoute; items: StoryItem[] } {
  if (snapshot.small) return smallStory();
  return { route: 'member', items: toItems(snapshot.slides, MEMBER_STYLE, WRAPPED_SLIDE_PRIORITY.member) };
}

export function serverStory(snapshot: WrappedServerSnapshot): { route: StoryRoute; items: StoryItem[] } {
  if (snapshot.small) return smallStory();
  return { route: 'server', items: toItems(snapshot.slides, SERVER_STYLE, WRAPPED_SLIDE_PRIORITY.server) };
}

export function globalStory(snapshot: WrappedGlobalSnapshot): { route: StoryRoute; items: StoryItem[] } {
  const items = toItems(snapshot.slides, GLOBAL_STYLE, WRAPPED_SLIDE_PRIORITY.global);
  // Aucun serveur au-dessus du seuil : l'écran « pas assez de données » plutôt qu'un lecteur vide.
  return items.length ? { route: 'global', items } : smallStory();
}

/** Bilan d'équipe puis, si on en a une, la fiche du demandeur (visible par lui et les admins). */
export function staffStory(snapshot: WrappedStaffSnapshot, viewerId: string | null): { route: StoryRoute; items: StoryItem[]; sheet: WrappedStaffSheet | null } {
  const items = toItems(snapshot.slides, STAFF_STYLE, WRAPPED_SLIDE_PRIORITY.staff);
  const sheet = (viewerId && snapshot.sheets[viewerId]) || null;
  if (sheet) items.push({ key: 'sheet', id: 'sheet', priority: 0, data: sheet, ...STAFF_SHEET_STYLE });
  return { route: 'staff', items, sheet };
}

/** Un seul écran, sans compte à rebours : le serveur n'a pas assez de données. */
export function smallStory(): { route: StoryRoute; items: StoryItem[] } {
  return { route: 'small', items: [{ key: 'small', id: 'small', priority: 0, data: null, ...S('violet', 'douce', { dur: 0 }) }] };
}

/** Durée d'une slide en ms (0 : elle reste jusqu'au geste). */
export function slideDuration(item: Pick<StoryItem, 'dur'>): number {
  return item.dur ?? DEFAULT_SLIDE_MS;
}

/** Indice de la slide suivante ; `null` quand on a dépassé la dernière. */
export function nextIndex(index: number, count: number): number | null {
  return index + 1 >= count ? null : index + 1;
}

export const prevIndex = (index: number): number => Math.max(0, index - 1);

/** Progression 0..1 de la barre d'une slide. */
export function barProgress(barIndex: number, current: number, elapsed: number, duration: number): number {
  if (barIndex < current) return 1;
  if (barIndex > current) return 0;
  return duration > 0 ? Math.min(1, elapsed / duration) : 0;
}

/** Tap gauche (premier tiers) : recule ; sinon avance. */
export function tapDirection(x: number, left: number, width: number): 'prev' | 'next' {
  return x - left < width * 0.33 ? 'prev' : 'next';
}

/** Glissement vers le bas qui ferme la story : assez long, ou un coup sec. */
export function swipeCloses(dy: number, ms: number): boolean {
  return dy > 120 || (dy > 40 && dy / ms > 0.5);
}

/** Tempo de la bande-annonce (134 bpm) : huit temps = 3 582 ms. */
export const BEAT_MS = 60000 / 134;

/** « Kotbo en 2026 » : bande-annonce statique, uniquement des releases publiées (`WRAPPED_RELEASES`). */
export function trailerStory(): { route: StoryRoute; items: StoryItem[] } {
  const t = (id: string, accent: StoryAccent, beats: number): StoryItem => ({
    key: id, id, priority: 0, data: null, accent, mood: 'intro', cine: true, dur: Math.round(BEAT_MS * beats),
  });
  return {
    route: 'trailer',
    items: [t('hook', 'violet', 12), t('shield', 'rose', 8), t('site', 'cyan', 8), t('ident', 'violet', 8), t('tickets', 'blue', 8), t('dash', 'green', 8), t('tournaments', 'rose', 8), t('end', 'orange', 20)],
  };
}
