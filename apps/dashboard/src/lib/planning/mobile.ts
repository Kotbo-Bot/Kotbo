/** Calculs purs du planning sur téléphone : gestes et barres de journée. */
import { clamp, daySpan, isBanner, lanes, visibleRange, type Span } from './grid';
import type { PlanningBlock } from './types';

export const HOUR_PX = 52;
/** En minutes : sous cette durée un bloc descendrait sous les 44 px d'une cible tactile. */
const TOUCH_SPAN = 56;

/** +1 jour suivant, -1 précédent, 0 si le geste est trop court. Tirer vers la gauche avance. */
export function swipeDirection(dx: number, threshold: number): -1 | 0 | 1 {
  return Math.abs(dx) <= threshold ? 0 : dx < 0 ? 1 : -1;
}

/** Une feuille se ferme sur un long tiré vers le bas, ou sur un coup sec. */
export function dismisses(distance: number, elapsed: number) {
  return distance > 90 || (distance > 30 && distance / Math.max(elapsed, 1) > 0.6);
}

/** Les jours affichés côte à côte, sur une même plage horaire pour que les heures restent alignées. */
export function dayPanels(blocks: PlanningBlock[], days: Date[]) {
  const split = days.map((day) => {
    const shown = blocks.flatMap((block) => {
      const span = daySpan(block, day);
      return span ? [{ block, span }] : [];
    });
    return {
      day,
      banners: shown.filter((x) => isBanner(x.block)).map((x) => x.block),
      timed: shown.filter((x) => !isBanner(x.block)),
    };
  });
  const range = visibleRange(split.flatMap((d) => d.timed.map((x) => x.span)));
  return {
    range,
    bannerCount: Math.max(0, ...split.map((d) => d.banners.length)),
    panels: split.map(({ day, banners, timed }) => {
      const items = timed.map(({ block, span }) => ({
        key: block.key,
        block,
        start: span.start,
        end: Math.max(span.end, span.start + TOUCH_SPAN),
      }));
      const layout = lanes(items);
      return {
        day,
        banners,
        timed: items.map((item) => ({ ...item, ...(layout.get(item.key) ?? { col: 0, cols: 1 }) })),
      };
    }),
  };
}

/** Position d'un créneau sur la barre d'une personne, en pourcentage. */
export function barStyle(span: Span, range: Span) {
  const total = range.end - range.start;
  const left = clamp((span.start - range.start) / total, 0, 1) * 100;
  const right = clamp((span.end - range.start) / total, 0, 1) * 100;
  return `left:${left}%;width:${Math.max(2, right - left)}%`;
}
