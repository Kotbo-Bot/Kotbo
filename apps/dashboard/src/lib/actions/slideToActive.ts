/**
 * Fait glisser la pastille du fil d'un menu jusqu'a la rangee de la page
 * courante (barre laterale du dashboard, navigation de la configuration des
 * tickets). Mesure au cadre suivant, une fois la classe active posee. Une
 * pastille qui vient d'apparaitre se pose sans glisser : elle n'a pas de
 * position de depart.
 *
 * Le conteneur porte une `.nav-slider` et des rangees `.nav-row[data-href]`.
 */
export type SlideOptions = {
  href: string | null;
  /** Rangee que la pastille couvre a cet instant (son icone suit le glissement). */
  ontrack: (href: string) => void;
};

/** Duree de `.nav-slider` (280 ms) et de son rebond, avec un peu de marge. */
const SLIDE_TRACK_MS = 360;

export function slideToActive(thread: HTMLElement, initial: SlideOptions) {
  let options = initial;
  let knob: HTMLElement | null = null;
  let frame = 0;
  let trackFrame = 0;
  let lastHref: string | null | undefined;

  // Suit la pastille image par image et retient la rangee qu'elle couvre.
  const track = (target: string, until: number) => {
    if (!knob) return;
    const box = knob.getBoundingClientRect();
    const y = box.top + box.height / 2;
    for (const row of thread.querySelectorAll<HTMLElement>('.nav-row[data-href]')) {
      const rect = row.getBoundingClientRect();
      if (y >= rect.top && y < rect.bottom) {
        options.ontrack(row.dataset.href ?? target);
        break;
      }
    }
    if (performance.now() < until) {
      trackFrame = requestAnimationFrame(() => track(target, until));
    } else {
      options.ontrack(target);
    }
  };

  const place = (target: string | null) => {
    lastHref = target;
    cancelAnimationFrame(frame);
    cancelAnimationFrame(trackFrame);
    frame = requestAnimationFrame(() => {
      const next = thread.querySelector<HTMLElement>('.nav-slider');
      const row = target ? thread.querySelector<HTMLElement>(`.nav-row[data-href="${CSS.escape(target)}"]`) : null;
      if (!next || !row || !target) return;
      const fresh = next !== knob;
      knob = next;
      if (fresh) next.style.transition = 'none';
      next.style.setProperty('--slider-y', `${row.offsetTop + row.offsetHeight / 2}px`);
      if (fresh) {
        next.getBoundingClientRect();
        next.style.transition = '';
        next.classList.add('is-placed');
        options.ontrack(target);
        return;
      }
      track(target, performance.now() + SLIDE_TRACK_MS);
    });
  };

  place(initial.href);
  return {
    update(next: SlideOptions) {
      options = next;
      if (next.href !== lastHref) place(next.href);
    },
    destroy() {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(trackFrame);
    },
  };
}
