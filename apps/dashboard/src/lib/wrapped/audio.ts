/**
 * Lecteur de la bande-son : Web Audio avec fondus, une piste à la fois.
 *
 * Sans base d'URL (`VITE_WRAPPED_AUDIO_BASE`), `available` est faux et tout est no-op : le Wrapped se joue
 * en silence, sans erreur. Les éléments sont créés à la demande : seules les pistes jouées sont téléchargées.
 */
import { audioBase, trackUrl } from './music';

interface Entry {
  el: HTMLAudioElement;
  gain: GainNode | null;
  volume: number;
  timer?: ReturnType<typeof setTimeout>;
}

export class WrappedAudio {
  readonly base: string;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private entries: Record<string, Entry> = {};
  private current: string | null = null;
  private ready = false;
  private enabled = true;
  /** Volume réglé par l'utilisateur (0..1), gardé d'une visite à l'autre. */
  private level = 1;
  /** Appelé quand la piste en cours se termine : renvoie la suivante (ou `null`). */
  onEnded: ((slug: string) => string | null) | null = null;

  constructor(base: string = audioBase()) {
    this.base = base;
    try {
      const saved = Number(localStorage.getItem('kotbo.wrapped.volume'));
      if (localStorage.getItem('kotbo.wrapped.volume') !== null && Number.isFinite(saved)) this.level = Math.max(0, Math.min(1, saved));
    } catch { /* stockage indisponible : volume par défaut */ }
  }

  private get sameOrigin(): boolean {
    try {
      return new URL(this.base, window.location.href).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  get available(): boolean {
    return this.base !== '';
  }

  /** À appeler dans un geste utilisateur (le bouton « Lancer ») : débloque la lecture automatique. */
  init(): void {
    if (this.ready || !this.available) return;
    this.ready = true;
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? this.level : 0;
      this.master.connect(this.ctx.destination);
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  private get(slug: string, preload: boolean): Entry | null {
    const url = trackUrl(slug, this.base);
    if (!url) return null;
    let entry = this.entries[slug];
    if (!entry) {
      const el = new Audio();
      el.preload = preload ? 'auto' : 'metadata';
      el.src = url;
      let gain: GainNode | null = null;
      // Web Audio rend du silence pour un média d'une autre origine sans CORS : on fond alors le volume de l'élément.
      if (this.ctx && this.master && this.sameOrigin) {
        try {
          const source = this.ctx.createMediaElementSource(el);
          gain = this.ctx.createGain();
          gain.gain.value = 0;
          source.connect(gain);
          gain.connect(this.master);
        } catch {
          gain = null;
        }
      }
      if (!gain) el.volume = 0;
      if (!this.enabled) el.muted = true;
      entry = this.entries[slug] = { el, gain, volume: 0 };
      el.addEventListener('ended', () => this.ended(slug));
    } else if (preload && entry.el.preload !== 'auto') {
      entry.el.preload = 'auto';
      entry.el.load();
    }
    return entry;
  }

  private fade(entry: Entry, to: number, seconds: number): void {
    entry.volume = to;
    clearTimeout(entry.timer);
    if (to === 0) entry.timer = setTimeout(() => { if (!entry.volume) entry.el.pause(); }, seconds * 1000 + 150);
    if (entry.gain && this.ctx) {
      const now = this.ctx.currentTime;
      entry.gain.gain.cancelScheduledValues(now);
      entry.gain.gain.setValueAtTime(entry.gain.gain.value, now);
      entry.gain.gain.linearRampToValueAtTime(to, now + seconds);
      return;
    }
    const from = entry.el.volume;
    const goal = to * this.level;
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / (seconds * 1000));
      entry.el.volume = Math.max(0, Math.min(1, from + (goal - from) * p));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  play(slug: string | null): void {
    if (!this.ready || slug === this.current) return;
    for (const [name, entry] of Object.entries(this.entries)) if (name !== slug && entry.volume) this.fade(entry, 0, 1.2);
    this.current = slug;
    if (!slug) return;
    const entry = this.get(slug, true);
    if (!entry) return;
    void entry.el.play().catch(() => {});
    this.fade(entry, 0.8, 0.5);
  }

  /** Précharge la piste du segment suivant. */
  preload(slug: string | null | undefined): void {
    if (this.ready && slug) this.get(slug, true);
  }

  private ended(slug: string): void {
    if (slug !== this.current) return;
    const entry = this.entries[slug];
    if (entry) entry.volume = 0;
    this.current = null;
    const next = this.onEnded?.(slug);
    if (next) this.play(next);
  }

  stop(): void {
    this.play(null);
  }

  /** Remet à zéro : coupe tout et détache les éléments (changement de parcours, fermeture). */
  dispose(): void {
    this.stop();
    for (const entry of Object.values(this.entries)) {
      clearTimeout(entry.timer);
      entry.el.pause();
      entry.el.removeAttribute('src');
    }
    this.entries = {};
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.master = null;
    this.ready = false;
  }

  get volume(): number {
    return this.level;
  }

  setVolume(value: number): void {
    this.level = Math.max(0, Math.min(1, value));
    try { localStorage.setItem('kotbo.wrapped.volume', String(this.level)); } catch { /* sans stockage, le réglage ne dure que la session */ }
    this.applyLevel();
  }

  private applyLevel(): void {
    if (this.master) this.master.gain.value = this.enabled ? this.level : 0;
    // Sans Web Audio, le volume de l'élément porte le réglage.
    for (const entry of Object.values(this.entries)) if (!entry.gain && entry.volume) entry.el.volume = Math.min(1, entry.volume * this.level);
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (this.master) this.master.gain.value = on ? this.level : 0;
    for (const entry of Object.values(this.entries)) entry.el.muted = !on;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }
}
