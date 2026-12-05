/** Actions différées « avec Annuler » : l'effet se voit tout de suite, l'écriture part à la fin du décompte. */
export interface DeferredAction {
  text: string;
  seconds: number;
  apply?: () => void;
  /** Lever ou rendre `false` remet l'état d'avant ; annoncer l'échec reste à l'appelant. */
  commit: () => unknown | Promise<unknown>;
  revert: () => void;
}

export interface DeferredView {
  id: number;
  text: string;
  seconds: number;
  held: boolean;
  leaving: boolean;
}

/** Durée de l'animation de sortie du bandeau. */
const LEAVE_MS = 260;

class Deferred {
  current = $state<DeferredView | null>(null);

  #pending: DeferredAction | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #leaveTimer: ReturnType<typeof setTimeout> | undefined;
  #left = 0;
  #since = 0;
  #held = false;
  #id = 0;

  /** Une seule action en attente : la précédente part avant que la nouvelle s'applique. */
  run(action: DeferredAction): void {
    void this.flush();
    action.apply?.();
    clearTimeout(this.#leaveTimer);
    this.#pending = action;
    this.#held = false;
    this.#left = action.seconds * 1000;
    this.current = { id: ++this.#id, text: action.text, seconds: action.seconds, held: false, leaving: false };
    this.#start();
  }

  /** Écrit tout de suite. `commit` est appelé de façon synchrone, pour `beforeunload`. */
  async flush(): Promise<void> {
    const action = this.#take();
    if (!action) return;
    try {
      if ((await action.commit()) === false) action.revert();
    } catch {
      action.revert();
    }
  }

  undo(): void {
    this.#take()?.revert();
  }

  hold(): void {
    if (!this.#pending || this.#held) return;
    clearTimeout(this.#timer);
    this.#left = Math.max(0, this.#left - (Date.now() - this.#since));
    this.#setHeld(true);
  }

  resume(): void {
    if (!this.#pending || !this.#held) return;
    this.#setHeld(false);
    this.#start();
  }

  #setHeld(held: boolean): void {
    this.#held = held;
    if (this.current) this.current.held = held;
  }

  #start(): void {
    this.#since = Date.now();
    this.#timer = setTimeout(() => void this.flush(), this.#left);
  }

  /** Retire l'action en attente et fait sortir le bandeau. */
  #take(): DeferredAction | null {
    const action = this.#pending;
    if (!action) return null;
    this.#pending = null;
    clearTimeout(this.#timer);
    if (this.current) this.current.leaving = true;
    this.#leaveTimer = setTimeout(() => { this.current = null; }, LEAVE_MS);
    return action;
  }
}

export const deferred = new Deferred();
