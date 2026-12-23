// Une main refermée sur ce qu'elle tient : paume d'un côté, quatre doigts en travers.
import { el, rr, sh, type Sheet } from './ink.ts';

/** `angle` est celui de l'objet tenu, `side` le côté d'où vient le bras : 1 à gauche, -1 à droite. */
export const grasp = (s: Sheet, x: number, y: number, tone: string[], { angle = 0, side = 1, size = 1 }: { angle?: number; side?: 1 | -1; size?: number } = {}): void => {
  s.save();
  s.translate(x, y);
  s.rotate(angle);
  s.scale(side * size, size);
  sh(s, el(-9, 0, 12, 16), tone, 4);
  for (const v of [-15.5, -7.5, .5, 8.5]) sh(s, rr(-9, v, 20, 8, 4), tone, 2);
  s.restore();
};
