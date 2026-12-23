/** Zoom et déplacement d'une image centrée dans sa scène (repris du visualisateur du portfolio). */
export type ZoomView = { s: number; x: number; y: number };
export type Size = { width: number; height: number };

export const MAX_ZOOM = 6;

/** Garde l'image dans la scène : on ne peut pas la perdre hors champ. */
export function clampView({ s, x, y }: ZoomView, image: Size, stage: Size): ZoomView {
  const mx = Math.max(0, (image.width * s - stage.width) / 2);
  const my = Math.max(0, (image.height * s - stage.height) / 2);
  return { s, x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
}

/** Zoome vers un point (mesuré depuis le centre de la scène), qui reste sous le doigt ou le curseur. */
export function zoomAbout(view: ZoomView, next: number, px: number, py: number, image: Size, stage: Size): ZoomView {
  const s = Math.min(MAX_ZOOM, Math.max(1, next));
  const ratio = s / view.s;
  return clampView({ s, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio }, image, stage);
}
