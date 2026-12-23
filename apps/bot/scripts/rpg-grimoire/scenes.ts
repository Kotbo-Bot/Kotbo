// Décors encadrés sur la double page : combats selon la créature, arène et raid.
import { cut, el, f, line, mix, P, RED, rng, rr, sh, Sheet, wash } from './ink.ts';
import { border, cloud, gold, ground, halo, mountain, pine, vine } from './decor.ts';
import { medal } from './book.ts';

const X0 = 92, Y0 = 178, X1 = 1088, Y1 = 626;
const STONE = ['#d6cdbf', '#9c9388', '#4c4648'], WOOD = ['#c99a68', '#8a6240', '#432c1c'], DEAD = ['#8c7a6a', '#54463e', '#241c1c'];
const FLAME = ['#fff0a0', '#f39a34', '#b8341c'], GOLD = ['#ffe9a0', '#dca63a', '#8a5a1c'], SNOW = ['#ffffff', '#dbe9ee', '#8fb0c0'];
const lines = (s: Sheet, ds: string[], w = 1.6, col?: string) => ds.forEach((d) => line(s, P(d), w, col));

/** Cadre d'or commun à tous les combats, avec les deux médaillons vides. */
export function framed(draw: (s: Sheet) => void, medals = true): Sheet {
  const s = new Sheet();
  s.save();
  s.clip(rr(X0, Y0, X1 - X0, Y1 - Y0, 0));
  draw(s);
  s.restore();
  border(s, X0, Y0, X1 - X0, Y1 - Y0);
  if (medals) for (const [x, color] of [[122, '#8fb0b4'], [1060, '#e2b684']] as const) medal(s, x, 106, 44, color, false, () => undefined);
  return s;
}
function sky(s: Sheet, stops: string[], ink: string, seed: number): void {
  const r = rng(seed), g = s.c.createLinearGradient(0, Y0, 0, 540);
  stops.forEach((color, i) => g.addColorStop(i / (stops.length - 1), color));
  s.c.fillStyle = g;
  s.c.fillRect(X0, Y0, 1000, 470);
  for (let y = Y0 + 10; y < 520; y += 13) line(s, P(`M${X0} ${y} q${60 + r() * 40} ${r() * 8 - 4} ${200 + r() * 120} 0 M${500 + r() * 200} ${y + 4} q90 -5 ${200 + r() * 200} 0`), .7, ink);
}
const soil = (s: Sheet, color: string, seed: number, pebble = true) => {
  s.save();
  s.translate(0, 40);
  ground(s, 482, color, seed, pebble);
  s.restore();
};
const moon = (s: Sheet, x: number, y: number, q: number, tone: string) => {
  halo(s, x, y, q * 1.7, tone, 5);
  const d = el(x, y, q);
  cut(s, d);
  wash(s, d, tone);
  line(s, d, 2.2);
  for (const [a, b, c] of [[-.3, -.2, .2], [.34, .2, .15], [-.1, .44, .12], [.24, -.42, .1]]) line(s, el(x + a * q, y + b * q, c * q), 1.3, '#8c7a5a');
};
/** Arbre nu, tordu. */
function snag(s: Sheet, x: number, y: number, h: number, k = 1, tone = DEAD): void {
  s.save();
  s.translate(x, y);
  s.scale(k * h / 200, h / 200);
  sh(s, P('M-26 4 C-14 -30 -18 -60 -10 -96 L-54 -140 L-48 -146 L-10 -116 L-16 -168 L-40 -204 L-33 -208 L-6 -178 L4 -206 L10 -204 L6 -166 L46 -204 L52 -198 L12 -150 L14 -112 L56 -140 L60 -133 L16 -90 C14 -56 18 -28 32 4Z'), tone, 9);
  lines(s, ['M-6 -10 C-4 -50 -8 -80 0 -120', 'M8 -16 C8 -44 6 -66 8 -90']);
  s.restore();
}
/** Gros tronc de premier plan, coupé par le haut du cadre. */
function trunk(s: Sheet, x: number, w: number, tone: string[]): void {
  sh(s, P(`M${x - w * .8} 600 C${x - w * .4} 560 ${x - w * .5} 400 ${x - w * .44} 160 L${x + w * .44} 160 C${x + w * .5} 400 ${x + w * .4} 560 ${x + w * .9} 600 C${x + w * .4} 586 ${x + w * .2} 604 ${x} 592 C${x - w * .2} 606 ${x - w * .4} 586 ${x - w * .8} 600Z`), tone, 14);
  lines(s, [`M${x - w * .2} 200 C${x - w * .1} 320 ${x - w * .3} 440 ${x - w * .2} 570`, `M${x + w * .14} 200 C${x + w * .24} 300 ${x + w * .04} 420 ${x + w * .2} 570`]);
  line(s, el(x, 380, w * .14, w * .22), 1.8);
}
const twinkle = (s: Sheet, x: number, y: number, q: number) =>
  wash(s, P(`M${x} ${y - q} L${x + q * .3} ${y - q * .3} L${x + q} ${y} L${x + q * .3} ${y + q * .3} L${x} ${y + q} L${x - q * .3} ${y + q * .3} L${x - q} ${y} L${x - q * .3} ${y - q * .3}Z`), '#fff2b0');
const tomb = (s: Sheet, x: number, y: number, k: number, cross: boolean) => {
  s.save();
  s.translate(x, y);
  s.scale(k);
  if (cross) sh(s, P('M-9 0 L-9 -58 L-32 -58 L-32 -76 L-9 -76 L-9 -100 L9 -100 L9 -76 L32 -76 L32 -58 L9 -58 L9 0Z'), STONE, 6);
  else {
    sh(s, P('M-32 0 L-32 -56 C-32 -96 32 -96 32 -56 L32 0Z'), STONE, 7);
    lines(s, ['M-16 -56 L16 -56', 'M-12 -42 L12 -42', 'M0 -74 L0 -62 M-7 -69 L7 -69']);
  }
  sh(s, P('M-46 6 C-30 -10 30 -10 46 6Z'), ['#a8a070', '#6e6a48', '#34341f'], 3);
  s.restore();
};
const grass = (s: Sheet, seed: number, n: number, col?: string) => {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = X0 + r() * 1000, y = 540 + r() * 84;
    line(s, P(`M${x} ${y} l-5 -15 M${x} ${y} l1 -20 M${x} ${y} l7 -14`), 1.7, col);
  }
};
export const torch = (s: Sheet, x: number, y: number) => {
  halo(s, x, y - 34, 90, '#ffb84a', 3);
  sh(s, P(`M${x - 7} ${y - 8} L${x + 7} ${y - 8} L${x + 4} ${y + 52} L${x - 4} ${y + 52}Z`), WOOD, 3);
  sh(s, P(`M${x - 15} ${y - 18} L${x + 15} ${y - 18} L${x + 9} ${y} L${x - 9} ${y}Z`), GOLD, 3);
  sh(s, P(`M${x - 14} ${y - 18} C${x - 26} ${y - 40} ${x - 8} ${y - 52} ${x - 6} ${y - 72} C${x + 8} ${y - 60} ${x + 6} ${y - 50} ${x + 12} ${y - 54} C${x + 26} ${y - 38} ${x + 18} ${y - 24} ${x + 14} ${y - 18}Z`), FLAME, 5);
};

export const forest = () =>
  framed((s) => {
    sky(s, ['#4f7f5e', '#9bbf86', '#e4e2ac'], '#6a8a66', 7);
    halo(s, 590, 320, 190, '#fff2b4', 2);
    for (let i = 0; i < 9; i++) f(s, P(`M${560 + i * 8} 178 L${330 + i * 66} 540 L${360 + i * 66} 540 L${572 + i * 8} 178Z`), i % 2 ? '#d9dca0' : '#cfd696');
    for (let i = 0; i < 15; i++) pine(s, 120 + i * 68, 526 + (i % 3) * 5, 150 + (i * 37) % 70, ['#a9bd94', '#8aa67c', '#5e7a5a']);
    for (let i = 0; i < 9; i++) pine(s, 196 + i * 98, 540, 116 + (i * 53) % 50);
    soil(s, '#a9ad6c', 12, false);
    grass(s, 3, 46, '#4c5c30');
    for (const [x, k] of [[236, 1], [262, .7], [940, .9], [560, .7]]) {
      sh(s, P(`M${x - 6 * k} 596 L${x - 4 * k} ${596 - 22 * k} L${x + 5 * k} ${596 - 22 * k} L${x + 7 * k} 596Z`), ['#fff8e6', '#e9d3a6', '#a07c50'], 2);
      sh(s, P(`M${x - 22 * k} ${596 - 20 * k} C${x - 20 * k} ${596 - 46 * k} ${x + 20 * k} ${596 - 46 * k} ${x + 22 * k} ${596 - 20 * k}Z`), ['#ee7a5a', '#c23f30', '#64201c'], 3);
    }
    trunk(s, 132, 88, WOOD);
    trunk(s, 1052, 84, WOOD);
    vine(s, [[160, 186], [170, 240], [156, 300], [172, 356]], 6, 5, { every: 6 });
    vine(s, [[1022, 186], [1010, 240], [1026, 300]], 6, 9, { every: 6 });
  });

export const cave = () =>
  framed((s) => {
    sky(s, ['#2c2a3e', '#4a4560', '#7c6c74'], '#5a5470', 9);
    const mouth = P('M420 520 C400 380 470 270 590 262 C710 270 790 380 770 520Z');
    halo(s, 590, 400, 220, '#9fd0d4', 4);
    cut(s, mouth);
    wash(s, mouth, '#9fc8c4');
    line(s, mouth, 2.4);
    for (const [x, a, h] of [[520, 90, 110], [660, 100, 140]]) mountain(s, x, 520, a, h, '#86a8a4');
    for (let i = 0; i < 17; i++) {
      const x = 96 + i * 62, h = 60 + (i * 47) % 90 + Math.abs(i - 8) * 9;
      sh(s, P(`M${x - 32} 170 L${x + 34} 170 C${x + 14} ${200 + h * .4} ${x + 8} ${180 + h * .7} ${x + 2} ${186 + h} C${x - 8} ${180 + h * .7} ${x - 16} ${200 + h * .4} ${x - 32} 170Z`), ['#a29aa4', '#6c6474', '#322c3c'], 7);
    }
    soil(s, '#8f8494', 12);
    for (const [x, h] of [[118, 170], [176, 100], [1066, 190], [1010, 110], [226, 60]]) {
      sh(s, P(`M${x - h * .28} 572 C${x - h * .14} ${572 - h * .4} ${x - h * .08} ${572 - h * .8} ${x} ${572 - h} C${x + h * .1} ${572 - h * .7} ${x + h * .16} ${572 - h * .4} ${x + h * .3} 572Z`), ['#b4acb4', '#7c7484', '#3a3444'], 9);
    }
    for (const [x, y, k, t] of [[300, 556, 1, ['#e4ffff', '#62c4cc', '#1f5f74']], [900, 552, 1.15, ['#f4d8ff', '#a86cc8', '#4a2466']], [956, 566, .7, ['#e4ffff', '#62c4cc', '#1f5f74']]] as const) {
      halo(s, x, y - 30, 70, t[1], 6);
      for (const [a, h] of [[-.5, 46], [.46, 50], [0, 78]]) {
        s.save();
        s.translate(x, y);
        s.rotate(a);
        s.scale(k);
        sh(s, P(`M-11 0 L-13 ${-h * .7} L0 ${-h} L13 ${-h * .7} L11 0Z`), [...t], 5);
        line(s, P(`M0 ${-h} L-2 0`), 1.4);
        s.restore();
      }
    }
  });

export const swamp = () =>
  framed((s) => {
    sky(s, ['#4c5e52', '#8a9a72', '#c9c690'], '#66765c', 11);
    moon(s, 590, 306, 74, '#f0e8b4');
    for (const [x, y, k] of [[300, 260, .8], [840, 236, .7], [560, 400, .9]]) cloud(s, x, y, k, '#c2c69c');
    for (let i = 0; i < 10; i++) snag(s, 150 + i * 98, 530, 120 + (i * 61) % 70, i % 2 ? 1 : -1, ['#a8ac8a', '#848a6c', '#5c624c']);
    soil(s, '#7e8a58', 12, false);
    for (const [x, y, w] of [[590, 552, 190], [250, 590, 130], [930, 598, 150], [610, 612, 120]]) {
      const d = el(x, y, w, w * .13);
      cut(s, d);
      wash(s, d, '#4f7468');
      line(s, d, 2);
      lines(s, [`M${x - w * .6} ${y} q14 -5 28 0 t28 0`, `M${x + w * .1} ${y + 5} q14 -5 28 0 t28 0`], 1.4, '#cfe0b8');
      for (const [a, b] of [[-.3, 3], [.5, -3]]) sh(s, P(`M${x + w * a} ${y + b} C${x + w * a - 26} ${y + b - 10} ${x + w * a - 26} ${y + b + 10} ${x + w * a} ${y + b} L${x + w * a + 24} ${y + b - 7} C${x + w * a + 30} ${y + b + 8} ${x + w * a + 10} ${y + b + 10} ${x + w * a} ${y + b}Z`), ['#c8dc7a', '#86a646', '#3f5a28'], 2);
    }
    for (const [x, y, n] of [[420, 566, 5], [770, 570, 5], [140, 600, 4], [1050, 612, 4]]) {
      for (let i = 0; i < n; i++) {
        const u = x + i * 12 - 20, h = 60 + (i * 23) % 36;
        line(s, P(`M${u} ${y} Q${u - 3} ${y - h * .5} ${u + 2} ${y - h}`), 2.6, '#4c5c30');
        if (i % 2) sh(s, rr(u - 4, y - h - 14, 9, 26, 4), WOOD, 2);
      }
    }
    snag(s, 128, 588, 330);
    snag(s, 1058, 588, 310, -1);
    grass(s, 5, 30, '#3f4c28');
  });

export const graveyard = () =>
  framed((s) => {
    sky(s, ['#38436a', '#74789c', '#cfb8a8'], '#5c6488', 13);
    moon(s, 590, 312, 104, '#f8ecc4');
    for (const [x, y] of [[470, 250], [510, 280], [700, 236], [748, 268]]) line(s, P(`M${x - 16} ${y - 5} Q${x - 7} ${y - 12} ${x} ${y} Q${x + 7} ${y - 12} ${x + 16} ${y - 5}`), 3);
    for (const [x, a, h] of [[220, 200, 90], [960, 220, 100]]) mountain(s, x, 526, a, h, '#8c86a0', false);
    // chapelle en ruine
    const T = ['#c0b6bc', '#8a8092', '#443c50'];
    sh(s, P('M520 526 L520 440 L548 440 L548 402 L590 350 L632 402 L632 440 L664 440 L664 526Z'), T, 8);
    lines(s, ['M590 350 L590 324 M580 334 L600 334', 'M548 402 L632 402', 'M520 440 L548 440']);
    for (const [x, y, k] of [[590, 424, 1], [590, 500, 1.4], [534, 484, .8], [648, 484, .8]]) f(s, P(`M${x - 9 * k} ${y + 18 * k} L${x - 9 * k} ${y} C${x - 9 * k} ${y - 15 * k} ${x + 9 * k} ${y - 15 * k} ${x + 9 * k} ${y} L${x + 9 * k} ${y + 18 * k}Z`), '#2a2236');
    soil(s, '#8c8a74', 12);
    // grille
    for (let x = 100; x < 1090; x += 27) if (x < 470 || x > 716) sh(s, P(`M${x - 2.5} 546 L${x - 2.5} 478 L${x} 464 L${x + 2.5} 478 L${x + 2.5} 546Z`), DEAD, 1);
    lines(s, ['M92 490 L470 490 M92 532 L470 532 M710 490 L1090 490 M710 532 L1090 532'], 4);
    for (const [x, y, k, c] of [[176, 572, .9, 0], [470, 566, .7, 1], [548, 584, .74, 0], [700, 570, .74, 0], [1010, 580, .92, 1], [614, 612, .6, 1]] as const) tomb(s, x, y, k, c === 1);
    snag(s, 122, 566, 290);
    snag(s, 1070, 560, 230, -1);
    grass(s, 8, 34, '#4a4a3c');
  });

export const volcano = () =>
  framed((s) => {
    sky(s, ['#4a2430', '#a0482e', '#f0b05a'], '#8a4436', 15);
    halo(s, 590, 260, 200, '#ffd070', 4);
    for (const [x, y, k] of [[430, 214, 1], [730, 206, 1.1], [240, 270, .8], [960, 262, .85]]) cloud(s, x, y, k, '#8a5450');
    for (const [x, a, h] of [[200, 200, 170], [990, 210, 190]]) mountain(s, x, 526, a, h, '#7c5450', false);
    sh(s, P('M300 528 C430 470 490 370 528 288 L556 300 L590 288 L626 302 L656 286 C694 370 760 470 888 528Z'), ['#b08478', '#6e4a4c', '#301c28'], 16);
    sh(s, P('M528 288 L556 300 L590 288 L626 302 L656 286 C652 312 634 322 622 326 C616 352 640 372 628 404 C616 434 640 460 634 492 C632 510 642 520 646 530 L578 530 C584 508 596 500 594 480 C590 452 570 436 578 404 C586 376 570 352 564 326 C546 320 532 310 528 288Z'), FLAME, 8);
    for (const [x, y, q] of [[540, 250, 9], [578, 226, 12], [622, 236, 9], [660, 252, 7], [500, 268, 6], [604, 204, 7]]) sh(s, P(`M${x - q} ${y} L${x} ${y - q} L${x + q} ${y} L${x} ${y + q}Z`), FLAME, 2);
    soil(s, '#8a6058', 12);
    for (const d of ['M92 584 C200 568 300 600 420 588 C520 578 560 604 640 598 C760 588 860 610 1090 590 L1090 606 C880 624 760 604 640 612 C560 616 520 594 420 602 C300 612 200 584 92 600Z']) sh(s, P(d), FLAME, 4);
    for (const [x, h] of [[112, 150], [1070, 170], [168, 80], [1016, 90]]) sh(s, P(`M${x - h * .34} 580 L${x - h * .2} ${580 - h * .6} L${x} ${580 - h} L${x + h * .16} ${580 - h * .5} L${x + h * .36} 580Z`), ['#8a6a68', '#4c343c', '#201420'], 9);
  });

export const snowfield = () =>
  framed((s) => {
    sky(s, ['#3f6a90', '#8fb8cc', '#e8eee4'], '#7a9cb0', 17);
    for (const [y, c] of [[230, '#a8dcc0'], [262, '#c0d0e8'], [292, '#b8e4c8']] as const) {
      const d = P(`M92 ${y} C260 ${y - 50} 420 ${y + 50} 590 ${y} S920 ${y - 50} 1090 ${y} L1090 ${y + 26} C920 ${y - 14} 760 ${y + 76} 590 ${y + 30} S260 ${y - 10} 92 ${y + 30}Z`);
      wash(s, d, c);
      line(s, d, .9, '#7aa0a8');
    }
    for (const [x, a, h] of [[180, 180, 210], [420, 160, 160], [610, 150, 220], [800, 170, 170], [1020, 190, 230]]) mountain(s, x, 528, a, h, '#8fb0c8');
    for (let i = 0; i < 12; i++) if (i < 4 || i > 7) pine(s, 130 + i * 84, 540, 90 + (i * 41) % 40, ['#ffffff', '#b8d0d4', '#5a7c8a']);
    soil(s, '#e8ece4', 12, false);
    for (const [x, y, w] of [[240, 606, 120], [590, 566, 130], [980, 600, 130]]) sh(s, P(`M${x - w} ${y} C${x - w * .5} ${y - 34} ${x + w * .4} ${y - 30} ${x + w} ${y}Z`), SNOW, 5);
    const r = rng(6);
    for (let i = 0; i < 130; i++) {
      const x = X0 + r() * 1000, y = Y0 + r() * 440, d = el(x, y, 2 + r() * 3.4);
      cut(s, d);
      wash(s, d, '#ffffff');
      line(s, d, 1, '#7a9cb0');
    }
  });

/** Arène : gradins, bannières et sable. */
export const coliseum = () =>
  framed((s) => {
    sky(s, ['#4f93ac', '#a8ccc0', '#f4e6b4'], '#7aa4a8', 19);
    for (const [x, y, k] of [[330, 220, .7], [850, 212, .8]]) cloud(s, x, y, k, '#fbf2da');
    for (let row = 0; row < 3; row++) {
      const y = 300 + row * 72, inset = row * 6;
      sh(s, P(`M80 ${y - 14} Q590 ${y + 34 - inset} 1100 ${y - 14} L1100 ${y + 70} Q590 ${y + 112 - inset} 80 ${y + 70}Z`), ['#f6e4bc', '#d8b984', '#8a6844'], 7);
      for (let x = 112; x < 1090; x += 47) {
        const v = y + 24 + 24 * (1 - ((x - 590) / 510) ** 2) - inset;
        const d = P(`M${x - 14} ${v + 38} L${x - 14} ${v + 10} C${x - 14} ${v - 8} ${x + 14} ${v - 8} ${x + 14} ${v + 10} L${x + 14} ${v + 38}Z`);
        cut(s, d);
        wash(s, d, '#7a5a44');
        line(s, d, 1.8);
        if ((x + row * 3) % 4 < 3) {
          const c = ['#e8b48a', '#c98a6a', '#f0d0a4'][(x + row) % 3];
          f(s, el(x, v + 18, 7), c);
          line(s, el(x, v + 18, 7), 1.2);
          f(s, P(`M${x - 11} ${v + 38} C${x - 10} ${v + 22} ${x + 10} ${v + 22} ${x + 11} ${v + 38}Z`), [RED, '#3560a8', '#6b9465', '#dca63a'][(x + row * 5) % 4]);
        }
      }
    }
    for (const [x, c] of [[176, RED], [384, '#3560a8'], [590, RED], [796, '#3560a8'], [1004, RED]] as const) {
      sh(s, rr(x - 4, 208, 8, 120, 2), WOOD, 2);
      sh(s, P(`M${x - 34} 226 L${x + 34} 226 L${x + 34} 322 L${x} 300 L${x - 34} 322Z`), [mix(c, '#ffffff', .4), c, mix(c, '#200a10', .6)], 6);
      gold(s, el(x, 262, 14), x, 262, 14);
      sh(s, rr(x - 42, 218, 84, 10, 4), GOLD, 2);
    }
    soil(s, '#ecd39a', 12);
  });

/** Raid : ciel d'orage et cercle de pierres, le boss occupe tout. */
export const storm = () =>
  framed((s) => {
    sky(s, ['#2e2338', '#7c3440', '#e2945a'], '#6a3a48', 21);
    halo(s, 590, 400, 260, '#ffb45a', 4);
    for (let i = 0; i < 30; i++) {
      const a = -3.3 + i * .125, r = i % 2 ? 520 : 440;
      f(s, P(`M590 480 L${590 + Math.cos(a - .016) * r} ${480 + Math.sin(a - .016) * r} L${590 + Math.cos(a + .016) * r} ${480 + Math.sin(a + .016) * r}Z`), '#e8a868');
    }
    for (const [x, y, k] of [[230, 216, 1.2], [470, 204, .9], [760, 210, 1], [980, 222, 1.2]]) cloud(s, x, y, k, '#6c4c60');
    for (const [x, d] of [[330, 'M330 240 L300 312 L326 308 L286 400 L350 296 L322 300 L352 240Z'], [880, 'M880 240 L912 306 L886 306 L930 392 L858 296 L884 296 L856 240Z']] as const) {
      sh(s, P(d), GOLD, 3);
      halo(s, x, 310, 60, '#fff0a0', 7);
    }
    for (const [x, a, h] of [[200, 200, 130], [980, 210, 140]]) mountain(s, x, 528, a, h, '#6c4854', false);
    soil(s, '#a47a64', 12);
    for (const [x, w, h] of [[122, 54, 250], [196, 44, 170], [1062, 54, 260], [988, 44, 180]]) {
      sh(s, P(`M${x - w / 2} 580 L${x - w * .42} ${580 - h} L${x + w * .3} ${572 - h} L${x + w / 2} 580Z`), STONE, 9);
      lines(s, [`M${x - w * .2} ${600 - h} l10 26 l-8 20`, `M${x - 8} ${650 - h} l16 0 M${x} ${640 - h} l0 26`]);
    }
  }, false);

/** Grande salle de la Compagnie : piliers, bannières et torches. */
export const greatHall = () =>
  framed((s) => {
    const r = rng(61);
    for (let j = 0; j < 10; j++) {
      for (let i = 0; i < 16; i++) sh(s, rr(X0 - 30 + i * 70 + (j % 2) * 35, Y0 + j * 36, 68, 34, 4), STONE.map((c) => mix(c, '#5a4a58', .25 + r() * .22)), 4);
    }
    // baies ouvertes sur la nuit
    for (const x of [340, 840]) {
      const bay = P(`M${x - 62} 470 L${x - 62} 300 C${x - 62} 196 ${x + 62} 196 ${x + 62} 300 L${x + 62} 470Z`);
      sh(s, P(`M${x - 78} 486 L${x - 78} 296 C${x - 78} 174 ${x + 78} 174 ${x + 78} 296 L${x + 78} 486Z`), STONE, 7);
      cut(s, bay);
      wash(s, bay, '#46608c');
      s.save();
      s.clip(bay);
      if (x < 590) moon(s, x + 8, 292, 30, '#f8efc0');
      else for (const [u, v] of [[-30, 290], [14, 262], [34, 320], [-10, 350], [-38, 400], [26, 410]]) twinkle(s, x + u, v, 8);
      mountain(s, x - 20, 480, 60, 76, '#6f80a0');
      mountain(s, x + 34, 480, 54, 56, '#8492aa');
      s.restore();
      line(s, bay, 2.4);
      line(s, P(`M${x} 222 L${x} 470 M${x - 62} 372 L${x + 62} 372`), 4);
    }
    // bannière, au centre
    sh(s, P('M520 178 L660 178 L660 400 L590 360 L520 400Z'), ['#d8524e', '#9c2230', '#4f0d1c'], 10);
    gold(s, rr(520, 178, 140, 16, 2), 590, 186, 70);
    gold(s, P('M560 332 L560 262 L570 262 L570 272 L582 272 L582 262 L598 262 L598 272 L610 272 L610 262 L620 262 L620 332Z'), 590, 296, 40);
    for (const x of [450, 730]) torch(s, x, 330);
    // piliers
    for (const x of [150, 1034]) {
      sh(s, rr(x - 34, 178, 68, 380, 4), STONE, 14);
      for (const u of [-14, 10]) line(s, P(`M${x + u} 210 L${x + u} 520`), 1.5);
      sh(s, rr(x - 46, 190, 92, 22, 4), STONE, 5);
      sh(s, rr(x - 48, 528, 96, 30, 4), STONE, 6);
    }
    // dalles en perspective
    const slab = P(`M${X0} 534 L${X1} 534 L${X1} ${Y1} L${X0} ${Y1}Z`);
    cut(s, slab);
    wash(s, slab, '#c0b098');
    line(s, slab, 2.4);
    for (let i = -9; i <= 9; i++) line(s, P(`M${590 + i * 56} 534 L${590 + i * 92} ${Y1}`), 1.5, '#7a6654');
    for (const y of [554, 582]) line(s, P(`M${X0} ${y} L${X1} ${y}`), 1.5, '#7a6654');
    const rug = P(`M440 534 L740 534 L826 ${Y1} L354 ${Y1}Z`);
    cut(s, rug);
    wash(s, rug, '#a84440');
    line(s, rug, 2.2);
    line(s, P(`M456 534 L382 ${Y1} M724 534 L798 ${Y1}`), 2.4, '#e2b24a');
  });
