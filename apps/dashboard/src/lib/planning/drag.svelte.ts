/**
 * Glisser partagé du planning, à base d'événements pointeur : un bloc d'une
 * grille se lâche sur le volet latéral, une tâche du volet se lâche sur une grille.
 */
import type { DragPayload } from './types';

/** Renvoie vrai si la cible a pris le lâcher. */
export type DropTarget = (payload: DragPayload, x: number, y: number) => boolean;

export type DragHandlers = {
  /** Minutes entre le début du bloc et l'endroit saisi. */
  grab?: number;
  /** Lâché sur un élément `data-planning-remove`. */
  onRemove?: () => void;
};

/** Avale le clic que le navigateur émet après un glisser. */
function suppressNextClick() {
  const stop = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, true));
}

/**
 * Suit un pointeur jusqu'au relâchement. `move` ne part qu'au-delà du seuil ;
 * `end` reçoit null si le geste est annulé (défilement tactile, Échap).
 */
export function trackPointer(
  event: PointerEvent,
  handlers: { move?: (e: PointerEvent) => void; end: (e: PointerEvent | null, moved: boolean) => void },
  threshold = 4,
) {
  let moved = false;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== event.pointerId) return;
    if (!moved && Math.hypot(e.clientX - event.clientX, e.clientY - event.clientY) < threshold) return;
    moved = true;
    handlers.move?.(e);
  };
  const finish = (e: PointerEvent | null) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    if (e && moved) suppressNextClick();
    handlers.end(e, moved);
  };
  const up = (e: PointerEvent) => e.pointerId === event.pointerId && finish(e);
  const cancel = (e: PointerEvent) => e.pointerId === event.pointerId && finish(null);
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    finish(null);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
}

const overZone = (e: PointerEvent) => !!document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-planning-remove]');

class PlanningDrag {
  /** Non nul seulement une fois le seuil de 4 px franchi. */
  payload = $state.raw<DragPayload | null>(null);
  x = $state(0);
  y = $state(0);
  overRemoveZone = $state(false);
  grab = 0;
  #busy = false;
  #targets = new Set<DropTarget>();

  addTarget(target: DropTarget) {
    this.#targets.add(target);
    return () => void this.#targets.delete(target);
  }

  start(payload: DragPayload, event: PointerEvent, handlers: DragHandlers = {}) {
    // Au doigt, le geste reste au défilement.
    if (event.pointerType === 'touch' || event.button !== 0 || this.#busy) return;
    event.preventDefault();
    this.#busy = true;
    trackPointer(event, {
      move: (e) => {
        this.grab = handlers.grab ?? 0;
        this.x = e.clientX;
        this.y = e.clientY;
        this.payload = payload;
        this.overRemoveZone = payload.kind === 'block' && overZone(e);
        document.body.style.cursor = 'grabbing';
      },
      end: (e, moved) => {
        if (e && moved) {
          if (payload.kind === 'block' && overZone(e)) handlers.onRemove?.();
          else [...this.#targets].some((drop) => drop(payload, e.clientX, e.clientY));
        }
        this.#busy = false;
        this.payload = null;
        this.overRemoveZone = false;
        document.body.style.cursor = '';
      },
    });
  }
}

export const planningDrag = new PlanningDrag();
