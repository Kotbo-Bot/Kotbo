/**
 * Retour par glissement façon iPhone : l'écran du dessus suit le doigt vers la
 * droite, celui du dessous se décale à mesure et réapparaît. Lâché assez loin ou
 * assez vite, l'écran part et `onback` change l'état ; sinon il revient en place.
 * Le tactile seul est concerné, et le défilement vertical reste au navigateur.
 */
import { dismisses } from '../planning/mobile';
import { swipeAxis } from '../components/analytics/swipe';

export interface SwipeBackOptions {
  /** Faux : le geste est ignoré (écran large, ou rien dessous à retrouver). */
  enabled: boolean;
  onback: () => void;
  /** Écran dessous, décalé pendant le geste. */
  under?: () => HTMLElement | null;
}

const DURATION = 300;
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';
/** Part de largeur dont l'écran du dessous est décalé au repos. */
const PARALLAX = 0.25;
/** Zones qui gardent leur propre geste : saisies, tableaux et rangées à défiler de côté. */
const OWN_GESTURE = 'input, textarea, select, canvas, [data-no-swipe]';

function scrollsSideways(target: Element, root: Element): boolean {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

export function swipeBack(node: HTMLElement, options: SwipeBackOptions) {
  let current = options;
  let start: { x: number; y: number; t: number; id: number; locked: boolean } | null = null;
  let under: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  node.style.touchAction = 'pan-y';

  function clear() {
    node.style.transition = '';
    node.style.transform = '';
    if (under) {
      under.style.transition = '';
      under.style.transform = '';
      under.style.filter = '';
    }
    under = null;
  }

  function follow(dx: number, width: number) {
    const p = Math.min(1, dx / width);
    node.style.transform = `translate3d(${dx}px, 0, 0)`;
    if (under) {
      under.style.transform = `translate3d(${-width * PARALLAX * (1 - p)}px, 0, 0)`;
      under.style.filter = `brightness(${0.7 + 0.3 * p})`;
    }
  }

  function down(event: PointerEvent) {
    if (event.pointerType !== 'touch' || !current.enabled) return;
    const target = event.target as Element;
    if (target.closest(OWN_GESTURE) || scrollsSideways(target, node)) return;
    clearTimeout(timer);
    clear();
    start = { x: event.clientX, y: event.clientY, t: event.timeStamp, id: event.pointerId, locked: false };
  }

  function move(event: PointerEvent) {
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    if (!start.locked) {
      const axis = swipeAxis(dx, event.clientY - start.y);
      if (!axis) return;
      // Vers la gauche ou à la verticale : ce n'est pas un retour.
      if (axis === 'y' || dx < 0) {
        start = null;
        return;
      }
      start.locked = true;
      node.setPointerCapture(event.pointerId);
      under = current.under?.() ?? null;
      node.style.transition = 'none';
      if (under) under.style.transition = 'none';
    }
    follow(Math.max(0, dx), node.clientWidth || window.innerWidth);
  }

  function up(event: PointerEvent) {
    if (!start || event.pointerId !== start.id) return;
    const { locked, x, t } = start;
    start = null;
    if (!locked) return;
    const dx = Math.max(0, event.clientX - x);
    const width = node.clientWidth || window.innerWidth;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ms = reduced ? 0 : DURATION;
    const leave = event.type !== 'pointercancel' && dismisses(dx, event.timeStamp - t);
    const transition = `transform ${ms}ms ${EASE}, filter ${ms}ms ${EASE}`;
    node.style.transition = transition;
    if (under) under.style.transition = transition;
    if (leave) {
      // L'écran finit sa course ; le changement d'état prend le relais sans saut.
      follow(width, width);
      timer = setTimeout(() => {
        current.onback();
        queueMicrotask(clear);
      }, ms);
    } else {
      follow(0, width);
      if (under) {
        under.style.transform = `translate3d(${-width * PARALLAX}px, 0, 0)`;
        under.style.filter = 'brightness(0.7)';
      }
      timer = setTimeout(clear, ms);
    }
  }

  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', up);

  return {
    update(next: SwipeBackOptions) {
      current = next;
    },
    destroy() {
      clearTimeout(timer);
      clear();
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', up);
    },
  };
}
