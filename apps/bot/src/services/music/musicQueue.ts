/**
 * File d'attente d'un serveur, sans Discord ni Lavalink : uniquement l'ordre
 * des pistes, l'historique et la boucle. Le lecteur (`musicService`) demande à
 * la file quelle piste jouer ensuite, ce qui garde cette logique testable.
 */

export type LoopMode = 'off' | 'track' | 'queue';

export interface QueuedTrack {
  encoded: string;
  title: string;
  author: string;
  /** Durée en millisecondes, 0 pour un flux en direct. */
  length: number;
  isStream: boolean;
  uri?: string;
  artworkUrl?: string;
  sourceName: string;
  requesterId: string;
}

/** Plafond d'historique : de quoi revenir en arrière, sans garder toute la soirée en mémoire. */
const HISTORY_LIMIT = 50;
/** Plafond de la file : un import de playlist énorme ne doit pas saturer la RAM du bot. */
export const QUEUE_LIMIT = 500;

export class MusicQueue {
  current: QueuedTrack | null = null;
  upcoming: QueuedTrack[] = [];
  history: QueuedTrack[] = [];
  loop: LoopMode = 'off';

  /** Ajoute des pistes en fin de file ; renvoie le nombre réellement ajouté. */
  add(tracks: QueuedTrack[]): number {
    const room = Math.max(0, QUEUE_LIMIT - this.upcoming.length);
    const accepted = tracks.slice(0, room);
    this.upcoming.push(...accepted);
    return accepted.length;
  }

  /**
   * Passe à la piste suivante et la renvoie (null : file terminée).
   * `skipped` : passage demandé par un membre, qui sort de la boucle d'un titre.
   */
  next(skipped = false): QueuedTrack | null {
    const previous = this.current;
    if (previous && this.loop === 'track' && !skipped) return previous;

    if (previous) {
      this.history.push(previous);
      if (this.history.length > HISTORY_LIMIT) this.history.shift();
      if (this.loop === 'queue') this.upcoming.push(previous);
    }
    this.current = this.upcoming.shift() ?? null;
    return this.current;
  }

  /** Saute `count` pistes d'un coup (1 = la suivante). */
  skip(count = 1): QueuedTrack | null {
    // Les pistes sautées sans être jouées ne vont pas dans l'historique.
    const dropped = this.upcoming.splice(0, Math.max(0, count - 1));
    if (this.loop === 'queue') this.upcoming.push(...dropped);
    return this.next(true);
  }

  /** Revient à la piste précédente ; la piste en cours repasse en tête de file. */
  back(): QueuedTrack | null {
    const previous = this.history.pop();
    if (!previous) return null;
    if (this.current) this.upcoming.unshift(this.current);
    this.current = previous;
    return previous;
  }

  /** Mélange Fisher-Yates des pistes à venir. */
  shuffle(random: () => number = Math.random): void {
    const list = this.upcoming;
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
  }

  /** Vide la file à venir, la piste en cours continue. */
  clear(): number {
    const count = this.upcoming.length;
    this.upcoming = [];
    return count;
  }

  /** Fait tourner la boucle : désactivée → titre → file → désactivée. */
  cycleLoop(): LoopMode {
    this.loop = this.loop === 'off' ? 'track' : this.loop === 'track' ? 'queue' : 'off';
    return this.loop;
  }

  /** Durée restante de la file à venir, en millisecondes (flux exclus). */
  remainingLength(): number {
    return this.upcoming.reduce((sum, t) => sum + (t.isStream ? 0 : t.length), 0);
  }
}
