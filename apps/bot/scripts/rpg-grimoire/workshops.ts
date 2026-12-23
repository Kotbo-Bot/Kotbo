// Forge, établi et campagne : les pages vierges que le bot remplit de leurs objets et de leurs étapes.
import { cut, el, line, mix, P, rng, rr, sh, Sheet, wash } from './ink.ts';
import { border, halo, panel, vine } from './decor.ts';

export const STONE = ['#e4dccf', '#b3a797', '#5a5250'], DARK_STONE = ['#a59c92', '#746b66', '#352f32'];
export const WOOD = ['#c99a68', '#8a6240', '#432c1c'], IRON = ['#d5dbe4', '#848e9e', '#363c4a'];
const FLAME = ['#fff0a0', '#f39a34', '#b8341c'], EMBER = ['#f6a040', '#b8341c', '#4c1418'];
export const LEATHER = ['#d79a68', '#9a5a34', '#472416'];

/** Mur appareillé : chaque pierre a sa nuance, une assise sur deux est décalée. */
export function masonry(s: Sheet, x: number, y: number, w: number, h: number, seed: number, tone = STONE, bw = 62, bh = 30): void {
  const r = rng(seed);
  s.save();
  s.clip(rr(x, y, w, h, 0));
  for (let j = 0; j * bh < h; j++) {
    for (let i = 0; i * bw < w + bw; i++) {
      sh(s, rr(x + i * bw - (j % 2) * bw / 2 + 1, y + j * bh + 1, bw - 2, bh - 2, 4), tone.map((c) => mix(c, '#7a5238', r() * .2)), 4);
    }
  }
  s.restore();
}
/** Encadre une scène de page gauche. */
export function plate(s: Sheet, x: number, y: number, w: number, h: number, draw: () => void): void {
  s.save();
  s.clip(rr(x, y, w, h, 0));
  draw();
  s.restore();
  border(s, x, y, w, h);
}
const fire = (s: Sheet, x: number, y: number, k: number) => {
  s.save();
  s.translate(x, y);
  s.scale(k);
  sh(s, P('M-50 0 C-72 -40 -40 -52 -46 -92 C-26 -78 -24 -62 -20 -58 C-22 -92 -2 -106 2 -140 C22 -112 18 -92 22 -78 C32 -84 34 -94 34 -104 C56 -72 66 -34 48 0Z'), FLAME, 9);
  sh(s, P('M-24 0 C-34 -24 -14 -36 -14 -58 C-2 -48 0 -34 4 -36 C10 -42 12 -48 12 -54 C28 -32 30 -14 22 0Z'), ['#fffbe0', '#ffdc70', '#f39a34'], 5);
  s.restore();
};

/** Trois fiches d'équipement sur la page de droite. */
export function itemCards(s: Sheet): void {
  for (let j = 0; j < 3; j++) {
    const y = 160 + j * 164;
    panel(s, 640, y, 446, 152, j % 2 ? '#f6ecd0' : '#eadfbd');
    sh(s, rr(656, y + 16, 118, 120, 8), ['#ecd8a8', '#d8c08c', '#a07c50'], 6);
    line(s, rr(663, y + 23, 104, 106, 5), 1.3, '#8a5a1c');
  }
}

/** Forge : la fumée et le feu à gauche, trois fiches d'équipement à droite. */
export function forgePage(): Sheet {
  const s = new Sheet();
  plate(s, 96, 160, 446, 480, () => {
    masonry(s, 96, 160, 446, 400, 41, ['#cbbfae', '#94887c', '#463e3e'], 70, 34);
    // le foyer
    halo(s, 330, 430, 210, '#ffa840', 4);
    sh(s, P('M176 560 L176 330 L206 330 L240 170 L420 170 L454 330 L484 330 L484 560Z'), DARK_STONE, 14);
    for (const [y, a, b] of [[210, 232, 428], [250, 224, 436], [290, 214, 446]]) line(s, P(`M${a} ${y} L${b} ${y}`), 1.6);
    sh(s, P('M166 324 L494 324 L494 350 L166 350Z'), STONE, 6);
    const mouth = P('M212 520 L212 432 C212 366 448 366 448 432 L448 520Z');
    cut(s, mouth);
    wash(s, mouth, '#4c1a16');
    line(s, mouth, 2.6);
    s.save();
    s.clip(mouth);
    halo(s, 330, 480, 100, '#ff8a2a', 2);
    fire(s, 330, 520, 1);
    fire(s, 262, 522, .62);
    fire(s, 400, 522, .66);
    s.restore();
    sh(s, P('M196 516 L464 516 L464 542 L196 542Z'), STONE, 6);
    for (let i = 0; i < 9; i++) sh(s, el(226 + i * 26, 514, 13, 8), i % 2 ? EMBER : DARK_STONE, 3);
    // outils pendus au mur
    sh(s, rr(100, 236, 70, 9, 3), WOOD, 3);
    line(s, P('M116 244 L116 262 M150 244 L150 258'), 2);
    sh(s, P('M112 262 L120 262 L120 330 L112 330Z M104 326 L128 326 L128 348 L104 348Z'), IRON, 4);
    sh(s, P('M146 258 L154 258 L152 318 C166 330 164 352 154 360 C160 344 156 334 150 330 C144 334 140 344 146 360 C136 352 134 330 148 318Z'), IRON, 3);
    sh(s, rr(492, 230, 56, 9, 3), WOOD, 3);
    sh(s, P('M506 238 L518 238 L518 330 L536 330 C530 352 494 352 488 330 L506 330Z'), IRON, 4);
    // sol
    const floor = P('M96 556 L542 556 L542 640 L96 640Z');
    cut(s, floor);
    wash(s, floor, '#a88a64');
    line(s, floor, 2);
    for (let i = -5; i <= 5; i++) line(s, P(`M${319 + i * 50} 556 L${319 + i * 78} 640`), 1.3, '#6a4a30');
    line(s, P('M96 582 L542 582 M96 610 L542 610'), 1.3, '#6a4a30');
    // tonneau d'eau
    sh(s, P('M108 626 C98 596 98 566 108 540 L164 540 C174 566 174 596 164 626Z'), WOOD, 8);
    sh(s, el(136, 540, 28, 8), ['#cfeaf0', '#6ba6b4', '#2f5a6c'], 3);
    for (const y of [562, 604]) line(s, P(`M102 ${y} Q136 ${y + 9} 170 ${y}`), 4.4, '#4a5060');
    // enclume sur son billot
    sh(s, P('M284 634 L288 578 L380 578 L384 634Z'), WOOD, 8);
    line(s, P('M286 594 Q334 602 382 594 M286 620 Q334 628 384 620'), 3.4, '#4a5060');
    sh(s, P('M296 580 L306 560 C300 550 280 544 262 542 C236 540 222 530 214 512 L414 512 C416 526 410 540 388 544 C372 548 364 556 366 562 L376 580Z'), IRON, 10);
    line(s, P('M226 520 L408 520'), 2);
    // lame rougie sur l'enclume, et l'étincelle du marteau
    halo(s, 330, 504, 58, '#ffd060', 9);
    sh(s, P('M232 500 L388 496 L404 503 L388 510 L232 508Z'), ['#fff6c0', '#ff9a3a', '#c83a1c'], 3);
    sh(s, P('M206 498 L232 497 L232 511 L206 510Z M228 488 L236 488 L236 520 L228 520Z'), LEATHER, 2);
    s.save();
    s.translate(372, 458);
    s.rotate(.42);
    sh(s, P('M-5 -14 L5 -14 L7 -112 L-7 -112Z'), WOOD, 3);
    sh(s, P('M-34 -16 L34 -16 L38 14 L-38 14Z'), IRON, 6);
    s.restore();
    for (const [x, y, dx, dy] of [[318, 486, -26, -30], [306, 494, -36, -12], [334, 482, -8, -36], [396, 492, 26, -20], [404, 500, 34, -4]]) line(s, P(`M${x} ${y} l${dx} ${dy}`), 2.6, '#f39a34');
    // soufflet
    sh(s, P('M470 600 L536 566 L536 634Z'), LEATHER, 7);
    for (const x of [492, 510, 526]) line(s, P(`M${x} ${600 - (x - 470) * .5} L${x} ${600 + (x - 470) * .5}`), 1.6);
    sh(s, P('M446 594 L474 596 L474 604 L446 606Z'), IRON, 3);
  });
  itemCards(s);
  return s;
}

/** Établi : six fiches de recettes, clouées par leurs coins. */
export function benchPage(): Sheet {
  const s = new Sheet();
  for (const [i, x] of [96, 642].entries()) {
    for (let j = 0; j < 3; j++) {
      const y = 166 + j * 172;
      panel(s, x, y, 446, 160, j % 2 === i ? '#f6ecd0' : '#eadfbd');
      sh(s, rr(x + 14, y + 16, 116, 128, 8), ['#ecd8a8', '#d8c08c', '#a07c50'], 6);
      line(s, rr(x + 21, y + 23, 102, 114, 5), 1.3, '#8a5a1c');
      line(s, P(`M${x + 146} ${y + 58} L${x + 428} ${y + 58}`), 1.2, '#a5835c');
      for (const [u, v] of [[12, 12], [434, 12], [12, 148], [434, 148]]) sh(s, el(x + u, y + v, 5), IRON, 2);
    }
  }
  return s;
}

/** Chapitre de campagne : le cadre de la miniature, et le lierre qui annonce la récompense. */
export function chapterPage(): Sheet {
  const s = new Sheet();
  border(s, 96, 160, 446, 214);
  vine(s, [[84, 690], [74, 610], [84, 520], [74, 440], [86, 392]], 8, 31, { every: 8, side: -1 });
  vine(s, [[650, 588], [760, 598], [880, 586], [1000, 598], [1084, 588]], 9, 14, { every: 8, side: -1 });
  return s;
}
