// Autel d'enchantement, salle de guilde et tableau de chasse : les pages vierges que le bot remplit.
import { cut, el, line, mix, P, rng, rr, sh, Sheet, wash } from './ink.ts';
import { gold, halo, panel } from './decor.ts';
import { circle } from './book.ts';
import { torch } from './scenes.ts';
import { DARK_STONE, IRON, itemCards, LEATHER, masonry, plate, STONE, WOOD } from './workshops.ts';

const GOLD = ['#ffe9a0', '#dca63a', '#8a5a1c'];
const PAPER = ['#fff6d8', '#efd9a4', '#a8814c'];
const VIOLET = ['#e6c2f4', '#9a5cc0', '#46206a'];

/** Cristal brut dressé dans un angle de l'autel. */
const crystal = (s: Sheet, x: number, y: number, k: number, lean: number, tone: string[]) => {
  s.save();
  s.translate(x, y);
  s.rotate(lean);
  s.scale(k);
  sh(s, P('M-15 0 L-19 -62 L-2 -96 L17 -58 L14 0Z'), tone, 6);
  line(s, P('M-2 -96 L-5 -56 L-4 0 M-19 -62 L-5 -56 L17 -58'), 1.5);
  s.restore();
};
/** Vasque de bronze où brûle un feu violet. */
const brazier = (s: Sheet, x: number, y: number) => {
  halo(s, x, y - 60, 70, '#c88ae8', 5);
  sh(s, P(`M${x - 8} ${y} L${x - 5} ${y + 120} L${x + 5} ${y + 120} L${x + 8} ${y}Z`), GOLD, 4);
  sh(s, P(`M${x - 34} ${y + 134} L${x - 24} ${y + 116} L${x + 24} ${y + 116} L${x + 34} ${y + 134}Z`), GOLD, 4);
  sh(s, P(`M${x - 28} ${y - 26} C${x - 46} ${y - 54} ${x - 16} ${y - 74} ${x - 12} ${y - 108} C${x + 6} ${y - 90} ${x + 4} ${y - 72} ${x + 14} ${y - 80} C${x + 40} ${y - 58} ${x + 38} ${y - 40} ${x + 28} ${y - 26}Z`), VIOLET, 7);
  sh(s, P(`M${x - 13} ${y - 26} C${x - 20} ${y - 44} ${x - 4} ${y - 52} ${x - 3} ${y - 66} C${x + 12} ${y - 54} ${x + 18} ${y - 40} ${x + 12} ${y - 26}Z`), ['#fff', '#f4dcff', '#c88ae8'], 4);
  sh(s, P(`M${x - 40} ${y - 28} L${x + 40} ${y - 28} C${x + 36} ${y - 4} ${x + 18} ${y + 8} ${x} ${y + 8} C${x - 18} ${y + 8} ${x - 36} ${y - 4} ${x - 40} ${y - 28}Z`), GOLD, 7);
};

/** Autel : le grimoire ouvert sous son cercle de runes, et trois fiches d'équipement à droite. */
export function altarPage(): Sheet {
  const s = new Sheet();
  plate(s, 96, 160, 446, 480, () => {
    masonry(s, 96, 160, 446, 396, 71, ['#b9b0c4', '#827890', '#3c3450'], 66, 34);
    // niche au fond, et le cercle qui s'y allume
    const niche = P('M150 560 L150 340 C150 176 488 176 488 340 L488 560Z');
    sh(s, P('M132 560 L132 336 C132 152 506 152 506 336 L506 560Z'), STONE, 9);
    cut(s, niche);
    wash(s, niche, '#3d3260');
    line(s, niche, 2.6);
    s.save();
    s.clip(niche);
    halo(s, 319, 344, 170, '#a86ad0', 9);
    halo(s, 319, 344, 90, '#f0c8ff', 4);
    circle(s, 319, 344, 134, 7, 13, '#f3d9a0');
    s.restore();
    // dalles
    const floor = P('M96 552 L542 552 L542 640 L96 640Z');
    cut(s, floor);
    wash(s, floor, '#9a8c9c');
    line(s, floor, 2);
    for (let i = -5; i <= 5; i++) line(s, P(`M${319 + i * 50} 552 L${319 + i * 78} 640`), 1.3, '#5c4c62');
    line(s, P('M96 576 L542 576 M96 606 L542 606'), 1.3, '#5c4c62');
    // table de pierre gravée
    sh(s, P('M206 624 L216 512 L422 512 L432 624Z'), STONE, 12);
    sh(s, P('M190 494 L448 494 L454 516 L184 516Z'), STONE, 6);
    sh(s, P('M194 620 L444 620 L452 638 L186 638Z'), DARK_STONE, 5);
    for (const [x, d] of [[250, 'l0 44 m0 -30 l16 -12 m-16 28 l16 -12'], [296, 'l20 22 l-20 22 m10 -33 l0 22'], [344, 'l0 44 l18 -22 l-18 -22'], [388, 'l-12 44 m0 -44 l12 44 m-14 -22 l16 0']] as const) {
      line(s, P(`M${x} 546 ${d}`), 5, '#6a3a90');
      line(s, P(`M${x} 546 ${d}`), 2, '#e6b8ff');
    }
    // nappe et livre ouvert
    sh(s, P('M262 492 L376 492 L372 536 L354 526 L336 538 L319 528 L302 538 L284 526 L266 536Z'), ['#d8524e', '#9c2230', '#4f0d1c'], 6);
    sh(s, P('M222 486 C256 466 296 468 319 484 C342 468 382 466 416 486 L420 498 C384 480 344 482 319 498 C294 482 254 480 218 498Z'), LEATHER, 5);
    sh(s, P('M230 478 C260 454 298 456 319 476 L319 490 C296 472 260 472 226 490Z'), PAPER, 5);
    sh(s, P('M408 478 C378 454 340 456 319 476 L319 490 C342 472 378 472 412 490Z'), PAPER, 5);
    for (const k of [0, 1, 2]) line(s, P(`M${250 + k * 4} ${474 - k * 5} q26 -10 54 ${2 + k} M${388 - k * 4} ${474 - k * 5} q-26 -10 -54 ${2 + k}`), 1.3, '#8a5a3a');
    // étincelles qui montent des pages
    const r = rng(17);
    for (let i = 0; i < 22; i++) {
      const x = 236 + r() * 166, y = 214 + r() * 236, q = 3 + r() * 6;
      wash(s, P(`M${x} ${y - q * 1.7} L${x + q * .4} ${y - q * .4} L${x + q * 1.2} ${y} L${x + q * .4} ${y + q * .4} L${x} ${y + q * 1.7} L${x - q * .4} ${y + q * .4} L${x - q * 1.2} ${y} L${x - q * .4} ${y - q * .4}Z`), i % 3 ? '#fff0b8' : '#f4d0ff');
    }
    brazier(s, 142, 490);
    brazier(s, 496, 490);
    crystal(s, 118, 636, .62, -.2, VIOLET);
    crystal(s, 150, 640, .46, .16, ['#c8f0f4', '#5aa6bc', '#1f4a66']);
    crystal(s, 520, 636, .62, .2, ['#c8f0f4', '#5aa6bc', '#1f4a66']);
    crystal(s, 488, 640, .46, -.14, VIOLET);
  });
  itemCards(s);
  return s;
}

/** Bouclier rond accroché au mur, deux épées croisées derrière. */
const trophy = (s: Sheet, x: number, y: number, tone: string[]) => {
  for (const k of [-1, 1]) {
    s.save();
    s.translate(x, y);
    s.rotate(k * .72);
    sh(s, P('M-5 34 L-5 -58 L0 -72 L5 -58 L5 34Z'), IRON, 3);
    sh(s, P('M-15 34 L15 34 L15 41 L-15 41Z M-4 41 L4 41 L4 60 L-4 60Z'), GOLD, 3);
    s.restore();
  }
  sh(s, el(x, y, 37), tone, 7);
  line(s, el(x, y, 29), 1.6);
  line(s, P(`M${x - 29} ${y} L${x + 29} ${y} M${x} ${y - 29} L${x} ${y + 29}`), 2.2);
  sh(s, el(x, y, 10), GOLD, 4);
};

/** Salle de guilde : la grande table sous l'étendard que le bot accroche, et le rang des compagnons. */
export function guildPage(): Sheet {
  const s = new Sheet();
  plate(s, 96, 160, 446, 366, () => {
    masonry(s, 96, 160, 446, 290, 83, ['#e0d2bc', '#ab9a84', '#5a4c42'], 64, 32);
    halo(s, 319, 330, 190, '#ffd890', 6);
    // charpente
    sh(s, P('M96 160 L542 160 L542 180 L96 180Z'), WOOD, 5);
    for (const [a, b] of [[104, 158], [534, 480]]) sh(s, P(`M${a - 9} 180 L${a + 9} 180 L${a + 9} 450 L${a - 9} 450Z`), WOOD, 5), sh(s, P(`M${a} 232 L${b} 180 L${b + (b > a ? 18 : -18)} 180 L${a} 254Z`), WOOD, 4);
    trophy(s, 172, 262, ['#9fc0ee', '#3f6cb4', '#1c3364']);
    trophy(s, 466, 262, ['#c2d882', '#6f9446', '#334f28']);
    torch(s, 172, 392);
    torch(s, 466, 392);
    const floor = P('M96 444 L542 444 L542 526 L96 526Z');
    cut(s, floor);
    wash(s, floor, '#a3764a');
    line(s, floor, 2);
    for (const y of [462, 486]) line(s, P(`M96 ${y} L542 ${y}`), 1.4, '#5e3c24');
    for (let i = 0; i < 12; i++) line(s, P(`M${112 + i * 38} ${444 + (i % 3) * 20} l0 20`), 1.3, '#5e3c24');
    // table, bancs et victuailles
    for (const x of [180, 446]) sh(s, P(`M${x - 12} 486 L${x + 12} 486 L${x + 18} 526 L${x - 18} 526Z`), WOOD, 5);
    sh(s, P('M136 470 L502 470 L516 490 L122 490Z'), WOOD, 6);
    line(s, P('M150 478 L300 479 M330 482 L490 481'), 1.3);
    for (const x of [196, 442]) {
      sh(s, P(`M${x - 13} 470 L${x - 11} 438 L${x + 11} 438 L${x + 13} 470Z`), WOOD, 4);
      line(s, P(`M${x + 12} 446 C${x + 28} 446 ${x + 28} 464 ${x + 13} 464`), 3.4);
      sh(s, P(`M${x - 14} 441 C${x - 16} 430 ${x - 4} 428 ${x} 432 C${x + 6} 426 ${x + 18} 432 ${x + 14} 441Z`), ['#fff', '#f7efd8', '#c7b48c'], 3);
    }
    sh(s, P('M246 470 C240 446 282 440 288 470Z'), ['#f0c070', '#c08038', '#6a3c18'], 5);
    line(s, P('M256 454 l6 8 M266 451 l6 8'), 1.6);
    sh(s, P('M352 470 C356 448 398 448 402 470Z'), IRON, 4);
    for (const [x, y, c] of [[366, 452, 0], [380, 446, 1], [392, 453, 0]] as const) sh(s, el(x, y, 9), c ? ['#d8e88a', '#7a9c3c', '#38501c'] : ['#ff9a80', '#b8322c', '#54101a'], 3);
  });
  panel(s, 642, 500, 446, 196, '#f6ecd0');
  return s;
}

/** Étendard de guilde, accroché par sa hampe. L'écu central attend l'initiale de la guilde. */
export const banner = (tone: string[]) => (s: Sheet) => {
  sh(s, P('M-102 26 L102 26 L102 218 L58 262 L0 222 L-58 262 L-102 218Z'), tone, 12);
  line(s, P('M-90 38 L-90 212 L-57 246 L0 207 L57 246 L90 212 L90 38'), 2.4, '#f0c868');
  sh(s, rr(-122, 10, 244, 14, 6), WOOD, 4);
  for (const x of [-126, 126]) sh(s, el(x, 17, 12), GOLD, 4);
  for (const x of [-84, -42, 0, 42, 84]) sh(s, rr(x - 9, 4, 18, 26, 4), tone, 3);
  gold(s, P('M-60 56 L60 56 L60 124 C60 166 28 188 0 200 C-28 188 -60 166 -60 124Z'), 0, 120, 70);
  const field = P('M-51 65 L51 65 L51 123 C51 158 24 178 0 189 C-24 178 -51 158 -51 123Z');
  cut(s, field);
  wash(s, field, '#fff3d4');
  line(s, field, 2);
};
/** Teintes d'étendard, dans l'ordre des dessins `guild-banner-0` à `3`. */
export const BANNERS = [
  ['#e0605a', '#a8272f', '#5a1024'],
  ['#8fb0e0', '#3560a8', '#182c5c'],
  ['#b4cc84', '#5f8a44', '#2a4824'],
  ['#caa2dc', '#7a4a9c', '#381c54'],
];

/** Tableau de chasse : six avis de recherche cloués sur deux panneaux de bois. */
export function huntPage(): Sheet {
  const s = new Sheet(), r = rng(37);
  for (const x of [84, 632]) {
    for (let i = 0; i < 9; i++) sh(s, rr(x, 162 + i * 60, 468, 60, 3), WOOD.map((c) => mix(c, i % 2 ? '#7a5238' : '#d8b080', .1 + r() * .12)), 7);
    for (let i = 0; i < 9; i++) line(s, P(`M${x + 16} ${180 + i * 60} q120 ${r() * 14 - 7} 230 2 t200 -3 M${x + 40} ${202 + i * 60} q90 6 180 0`), 1.2, '#5e3c24');
    for (let j = 0; j < 3; j++) {
      const y = 172 + j * 177;
      const e = () => (r() - .5) * 9;
      const [a, b, c, d] = [x + 12, y, x + 456, y + 165];
      const edge = [`M${a + e()} ${b + e()}`];
      for (let i = 1; i <= 7; i++) edge.push(`L${a + (c - a) * i / 7 + e()} ${b + e()}`);
      for (let i = 1; i <= 3; i++) edge.push(`L${c + e()} ${b + (d - b) * i / 3 + e()}`);
      for (let i = 6; i >= 0; i--) edge.push(`L${a + (c - a) * i / 7 + e()} ${d + e()}`);
      for (let i = 2; i >= 1; i--) edge.push(`L${a + e()} ${b + (d - b) * i / 3 + e()}`);
      sh(s, P(`${edge.join(' ')}Z`), PAPER, 7);
      line(s, rr(a + 13, b + 13, c - a - 26, d - b - 26, 4), 1.3, '#a5835c');
      sh(s, el(a + 84, b + 82, 61), ['#ecd8a8', '#d8c08c', '#a07c50'], 5);
      for (const [u, v] of [[a + 10, b + 10], [c - 10, b + 10], [a + 10, d - 10], [c - 10, d - 10]]) sh(s, el(u, v, 6), IRON, 2);
    }
  }
  return s;
}
