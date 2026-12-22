/**
 * Cadrage de la carte : une image qui remplit son cadre, agrandie puis déplacée sans jamais en
 * sortir. Tout est en fraction du cadre : la vue reste juste si la fenêtre change de taille.
 */
export type ChartView = { zoom: number; x: number; y: number };
type Point = { x: number; y: number };

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 5;
export const WHOLE_CHART: ChartView = { zoom: ZOOM_MIN, x: 0, y: 0 };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Déplace la carte ; ses bords s'arrêtent à ceux du cadre. */
export function pan({ zoom, x, y }: ChartView, dx: number, dy: number): ChartView {
  return { zoom, x: clamp(x + dx, 1 - zoom, 0), y: clamp(y + dy, 1 - zoom, 0) };
}

/** Agrandit autour d'un point du cadre, qui reste sous le curseur. */
export function zoomAt(view: ChartView, factor: number, point: Point): ChartView {
  const zoom = clamp(view.zoom * factor, ZOOM_MIN, ZOOM_MAX);
  const ratio = zoom / view.zoom;
  return pan({ zoom, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio }, 0, 0);
}
