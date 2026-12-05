/** Crans d'une fiche aimantée sur téléphone. Hauteurs en pixels, vitesse en px/ms (positive vers le bas). */
export type Detent = 'full' | 'half' | 'closed';

/** Cran le plus proche de là où le geste aurait emmené la feuille. */
export function nextDetent(height: number, velocity: number, full: number, half: number): Detent {
  const goal = height - velocity * 220;
  const stops: [Detent, number][] = [['full', full], ['half', half], ['closed', 0]];
  return stops.reduce((best, stop) => (Math.abs(stop[1] - goal) < Math.abs(best[1] - goal) ? stop : best))[0];
}

/** Un geste vertical déplace la feuille, ou reste au défilement du contenu. */
export function sheetClaims(detent: Detent, dx: number, dy: number, fromHandle: boolean, scrolled: boolean): boolean {
  if (Math.abs(dx) > Math.abs(dy)) return false;
  if (fromHandle || detent === 'half') return true;
  return dy > 0 && !scrolled;
}

const sizes = () => ({ full: window.innerHeight - 40, half: Math.round(window.innerHeight * 0.58) });

/** Hauteur de la feuille : à son cran, ou sous le doigt. */
export function sheetStyle(detent: Detent, dragHeight: number | null): string {
  if (dragHeight === null) return detent === 'half' ? 'height: 58dvh' : 'height: calc(100dvh - 2.5rem)';
  const { half } = sizes();
  return `height: ${Math.max(dragHeight, half)}px; transform: translateY(${Math.max(0, half - dragHeight)}px); transition: none`;
}

type Magnet = { detent: () => Detent; drag: (height: number | null) => void; release: (next: Detent) => void };

/** La feuille suit le doigt (ou la souris) puis s'aimante au cran le plus proche. */
export function magnet(node: HTMLElement, sheet: Magnet) {
  let dragged = 0;
  let start: { x: number; y: number; base: number; handle: boolean; scrolled: boolean; claimed: boolean; last: number; at: number; v: number } | null = null;

  function begin(x: number, y: number, target: EventTarget | null, time: number) {
    const el = target as HTMLElement;
    if (el.closest('input, textarea, select, [contenteditable="true"], [data-no-swipe]')) return;
    let scrolled = false;
    for (let up: HTMLElement | null = el; up && up !== node; up = up.parentElement) if (up.scrollTop > 0) scrolled = true;
    start = { x, y, base: node.getBoundingClientRect().height, handle: !!el.closest('[data-grab]'), scrolled, claimed: false, last: y, at: time, v: 0 };
  }

  function follow(x: number, y: number, time: number, event: Event) {
    if (!start) return;
    const dx = x - start.x;
    const dy = y - start.y;
    if (!start.claimed) {
      if (Math.hypot(dx, dy) < 6) return;
      if (!sheetClaims(sheet.detent(), dx, dy, start.handle, start.scrolled)) {
        start = null;
        return;
      }
      start.claimed = true;
    }
    if (event.cancelable) event.preventDefault();
    start.v = (y - start.last) / Math.max(1, time - start.at);
    start.last = y;
    start.at = time;
    const { full } = sizes();
    const height = start.base - dy;
    dragged = height > full ? full + (height - full) / 5 : Math.max(0, height);
    sheet.drag(dragged);
  }

  function end(time: number) {
    if (start?.claimed) {
      const { full, half } = sizes();
      sheet.drag(null);
      sheet.release(nextDetent(dragged, time - start.at > 90 ? 0 : start.v, full, half));
    }
    start = null;
  }

  const touchstart = (e: TouchEvent) => (e.touches.length === 1 ? begin(e.touches[0]!.clientX, e.touches[0]!.clientY, e.target, e.timeStamp) : (start = null));
  // Non passif : sans preventDefault au premier mouvement, le navigateur garde le geste pour son défilement.
  const touchmove = (e: TouchEvent) => follow(e.touches[0]!.clientX, e.touches[0]!.clientY, e.timeStamp, e);
  const touchend = (e: TouchEvent) => end(e.timeStamp);

  function mousedown(e: PointerEvent) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !(e.target as HTMLElement).closest('[data-grab]')) return;
    begin(e.clientX, e.clientY, e.target, e.timeStamp);
    const move = (ev: PointerEvent) => follow(ev.clientX, ev.clientY, ev.timeStamp, ev);
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      // Le clic qui suit un tiré ne doit rien activer.
      if (start?.claimed) node.addEventListener('click', swallow, { capture: true, once: true });
      end(ev.timeStamp);
      setTimeout(() => node.removeEventListener('click', swallow, { capture: true }));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };

  node.addEventListener('touchstart', touchstart, { passive: true });
  node.addEventListener('touchmove', touchmove, { passive: false });
  node.addEventListener('touchend', touchend);
  node.addEventListener('touchcancel', touchend);
  node.addEventListener('pointerdown', mousedown);
  return {
    destroy() {
      node.removeEventListener('touchstart', touchstart);
      node.removeEventListener('touchmove', touchmove);
      node.removeEventListener('touchend', touchend);
      node.removeEventListener('touchcancel', touchend);
      node.removeEventListener('pointerdown', mousedown);
    },
  };
}
