/**
 * Balayage horizontal au doigt, façon pages iOS : le contenu suit le doigt, la
 * voisine arrive collée à côté, et les deux glissent ensemble au lâcher. Le
 * défilement vertical reste au navigateur ; la souris n'est pas concernée.
 */

/** Direction d'un geste naissant : null tant qu'il est trop court pour trancher. */
export function swipeAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return null;
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
}

/** Rang atteint au lâcher : un quart de largeur, ou un coup sec ; sinon on reste. */
export function swipeTarget(dx: number, ms: number, width: number, index: number, count: number): number | null {
  const fast = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, ms) > 0.4;
  if (!fast && Math.abs(dx) < width / 4) return null;
  const next = index + (dx < 0 ? 1 : -1);
  return next >= 0 && next < count ? next : null;
}

export interface SwipeOptions {
  index: number;
  count: number;
  onselect: (index: number) => void;
  /** Nom affiché sur la voisine pendant le geste. */
  label?: (index: number) => string;
  /** Fourni : la voisine est rendue par l'appelant (`null` quand le geste retombe), sans fantôme. */
  peek?: (side: 1 | -1 | null) => void;
}

const DURATION = 300;
/** Zones qui gardent leur propre geste : saisies, graphiques à parcourir, tableaux à défiler. */
const OWN_GESTURE = 'input, textarea, select, canvas, [data-no-swipe], .table-wrap';

function scrollsSideways(target: Element, root: Element): boolean {
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/** Gestes déjà pris par une zone intérieure. On ne coupe pas la propagation : les menus ferment sur ce même événement. */
const claimed = new WeakSet<Event>();

export function swipeable(node: HTMLElement, options: SwipeOptions) {
  let current = options;
  let start: { x: number; y: number; t: number; id: number; locked: boolean } | null = null;
  let ghost: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const style = node.style;
  style.touchAction = 'pan-y';

  function reset() {
    style.transition = '';
    style.translate = '';
    style.position = '';
    ghost?.remove();
    ghost = null;
    current.peek?.(null);
  }

  function neighbour(side: 1 | -1) {
    const index = current.index + side;
    if (current.peek) {
      current.peek(index < 0 || index >= current.count ? null : side);
      return;
    }
    if (index < 0 || index >= current.count || !current.label) {
      ghost?.remove();
      ghost = null;
      return;
    }
    if (!ghost) {
      style.position = 'relative';
      ghost = node.appendChild(document.createElement('div'));
      ghost.className = 'swipe-ghost';
      ghost.setAttribute('aria-hidden', 'true');
    }
    ghost.style.left = `${side * 100}%`;
    ghost.dataset.label = current.label(index);
  }

  function down(event: PointerEvent) {
    // Une zone balayable imbriquée, servie la première, garde le geste pour elle.
    if (event.pointerType !== 'touch' || current.count < 2 || claimed.has(event)) return;
    claimed.add(event);
    const target = event.target as Element;
    if (target.closest(OWN_GESTURE) || scrollsSideways(target, node)) return;
    clearTimeout(timer);
    reset();
    start = { x: event.clientX, y: event.clientY, t: event.timeStamp, id: event.pointerId, locked: false };
  }

  function move(event: PointerEvent) {
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    if (!start.locked) {
      const axis = swipeAxis(dx, event.clientY - start.y);
      if (!axis) return;
      if (axis === 'y') {
        start = null;
        return;
      }
      start.locked = true;
      // La capture évite que le bouton d'où part le geste reçoive un clic.
      node.setPointerCapture(event.pointerId);
    }
    const blocked = (dx > 0 && current.index === 0) || (dx < 0 && current.index === current.count - 1);
    style.transition = 'none';
    style.translate = `${blocked ? dx * 0.2 : dx}px`;
    neighbour(dx < 0 ? 1 : -1);
  }

  function up(event: PointerEvent) {
    if (!start || event.pointerId !== start.id) return;
    const { locked, x, t } = start;
    start = null;
    if (!locked) return;
    const dx = event.clientX - x;
    const width = node.clientWidth || window.innerWidth;
    const target = event.type === 'pointercancel' ? null : swipeTarget(dx, event.timeStamp - t, width, current.index, current.count);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    style.transition = reduced ? 'none' : `translate ${DURATION}ms cubic-bezier(0.32, 0.72, 0, 1)`;
    style.translate = target === null ? '0px' : `${dx < 0 ? -width : width}px`;
    timer = setTimeout(() => {
      reset();
      if (target !== null) current.onselect(target);
    }, reduced ? 0 : DURATION);
  }

  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', up);
  node.addEventListener('pointercancel', up);

  return {
    update(next: SwipeOptions) {
      current = next;
    },
    destroy() {
      clearTimeout(timer);
      node.removeEventListener('pointerdown', down);
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', up);
    },
  };
}
