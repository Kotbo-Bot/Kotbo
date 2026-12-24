/**
 * Cadrage de la carte : une image qui remplit son cadre, agrandie puis déplacée sans jamais en
 * sortir. Tout est en fraction du cadre : la vue reste juste si la fenêtre change de taille.
 */
import { ARCHIPELAGO_ZOOM_MAX, type ArchipelagoChartArea } from '@kotbo/shared';

export type ChartView = { zoom: number; x: number; y: number };
type Point = { x: number; y: number };

export const ZOOM_MIN = 1;
export const ZOOM_MAX = ARCHIPELAGO_ZOOM_MAX;
export const WHOLE_CHART: ChartView = { zoom: ZOOM_MIN, x: 0, y: 0 };

/** En deçà, le fond de la carte entière est aussi fin qu'un détail. */
const DETAIL_FROM = 2;
/** Le détail déborde de la vue : un petit déplacement n'en redemande pas. */
const DETAIL_OVERSCAN = 1.3;
/** Agrandi au-delà, un détail redevient flou. */
const DETAIL_STRETCH = 1.3;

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

/** Part de la carte à redessiner finement pour cette vue, ou `null` si le fond suffit. */
export function detailArea(view: ChartView): ArchipelagoChartArea | null {
  if (view.zoom < DETAIL_FROM) return null;
  const zoom = Math.max(ZOOM_MIN, view.zoom / DETAIL_OVERSCAN);
  const start = (offset: number) => clamp((0.5 - offset) / view.zoom - 0.5 / zoom, 0, 1 - 1 / zoom);
  return { x: start(view.x), y: start(view.y), zoom };
}

/** Ce détail suffit-il encore à la vue ? */
export function coversView(area: ArchipelagoChartArea, view: ChartView): boolean {
  if (view.zoom > area.zoom * DETAIL_OVERSCAN * DETAIL_STRETCH) return false;
  const holds = (start: number, offset: number) => -offset / view.zoom >= start - 1e-6 && (1 - offset) / view.zoom <= start + 1 / area.zoom + 1e-6;
  return holds(area.x, view.x) && holds(area.y, view.y);
}
