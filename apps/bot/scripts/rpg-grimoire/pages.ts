// Pages vierges : tout ce qui ne change jamais. Le bot y pose ensuite personnages, jauges et textes.
import { black, cut, el, H, line, P, RED, rng, rr, sh, Sheet, wash } from './ink.ts';
import { border, brush, cloud, gold, ground, halo, mountain, niche, ORG, panel, phyl, pine, rabbit, snail, splash, village, vine } from './decor.ts';
import { circle, fade, type Icon, icon, medal, PX1 } from './book.ts';

const nothing = () => undefined;
/** Scène de combat : le pré, le château et le soleil d'or, médaillons vides. */
export function fightPage() {
  const s = new Sheet(), r = rng(4);
  const X0 = 92, Y0 = 178, X1 = 1088, Y1 = 626;
  s.save();
  const F = rr(X0, Y0, X1 - X0, Y1 - Y0, 0);
  s.clip(F);
  const sky = s.c.createLinearGradient(0, Y0, 0, 520);
  sky.addColorStop(0, '#2f6f86');
  sky.addColorStop(.6, '#6fa9a4');
  sky.addColorStop(1, '#d9dcb0');
  s.c.fillStyle = sky;
  s.c.fillRect(X0, Y0, 1000, 470);
  for (let i = 0; i < 30; i++) {
    const y = Y0 + 10 + i * 13;
    line(s, P(`M${X0} ${y} q${60 + r() * 40} ${r() * 8 - 4} ${200 + r() * 120} 0 M${500 + r() * 200} ${y + 4} q90 -5 ${200 + r() * 200} 0`), .7, '#5b7f80');
  }
  const sx = 590, sy = 330;
  for (let i = 0; i < 48; i++) {
    const a = i / 48 * 6.283, k = i % 2 ? 168 : 146;
    const d = P(
      `M${sx + Math.cos(a - .035) * 126} ${sy + Math.sin(a - .035) * 126} L${sx + Math.cos(a) * k} ${sy + Math.sin(a) * k} L${sx + Math.cos(a + .035) * 126} ${
        sy + Math.sin(a + .035) * 126
      }Z`,
    );
    gold(s, d, sx, sy, 170);
  }
  gold(s, el(sx, sy, 118), sx, sy, 118);
  line(s, el(sx, sy, 109), 1.4);
  for (const [x, y, k] of [[290, 232, .85], [790, 214, .7], [1010, 330, .7], [130, 330, .6]]) cloud(s, x, y, k, '#f6ead0');
  // silhouettes ton sur ton
  const far = '#9db3a0', mid = '#b9b58c';
  for (const [x, a, h] of [[180, 180, 170], [420, 150, 120], [760, 170, 130], [1010, 190, 170]]) mountain(s, x, 520, a, h, far);
  for (const [x, ww, h] of [[430, 30, 80], [462, 20, 120], [484, 44, 64], [530, 22, 96], [700, 26, 90], [728, 46, 60], [776, 20, 110]]) {
    const t = P(
      `M${x} 524 L${x} ${524 - h} L${x - 3} ${520 - h} L${x + ww / 2} ${520 - h - ww * .95} L${x + ww + 3} ${520 - h} L${x + ww} ${524 - h} L${x + ww} 524Z`,
    );
    cut(s, t);
    wash(s, t, mid);
    line(s, t, 1.5, '#7a5238');
    line(s, P(`M${x} ${524 - h} L${x + ww} ${524 - h} M${x + ww / 2} ${540 - h} l0 9`), 1.6, '#7a5238');
  }
  s.save();
  s.translate(0, 40);
  ground(s, 482, '#d9c48e', 12);
  s.restore();
  for (const [x, h] of [[112, 120], [146, 92], [1064, 120], [1032, 88]]) pine(s, x, 540, h);
  s.restore();
  border(s, X0, Y0, X1 - X0, Y1 - Y0);
  medal(s, 122, 106, 44, '#8fb0b4', false, nothing);
  medal(s, 1060, 106, 44, '#e2b684', false, nothing);
  return s;
}
/** Fiche : l'arche du héros à gauche, la page de droite libre. */
export function heroPage() {
  const s = new Sheet();
  vine(s, [[112, 690], [98, 600], [110, 470], [96, 330], [112, 200], [102, 120], [130, 84]], 11, 5, { every: 8 });
  niche(s, 186, 150, 268, 480);
  phyl(s, 320, 56, 300, 92);
  return s;
}
/** Bestiaire : cartouche des statistiques, cercle d'arcane derrière la créature. */
export function beastPage() {
  const s = new Sheet();
  panel(s, 108, 232, 452, 250);
  circle(s, 862, 330, 226, 9, 11, '#bd9c70');
  halo(s, 862, 380, 200, '#e0964e', 8);
  vine(s, [[640, 618], [760, 632], [880, 620], [1000, 632], [1086, 618]], 10, 14, { every: 9, side: 1 });
  return s;
}
/** Quêtes : lierre en marge, et le lapin qui charge l'escargot. */
export function questPage() {
  const s = new Sheet();
  vine(s, [[100, 690], [86, 600], [98, 470], [84, 330], [100, 200], [90, 130], [118, 90]], 10, 31, { every: 9 });
  vine(s, [[646, 160], [760, 170], [880, 162], [1000, 170], [1078, 160]], 9, 12, { every: 9, side: 1 });
  rabbit(s, 772, 166, .52, 'lance');
  snail(s, 946, 165, -.56);
  return s;
}
/** Carte des voyages, sans aucun nom : ils dépendent de la langue. */
export function mapPage() {
  const s = new Sheet(), r = rng(17);
  // la mer, à l'ouest et au sud
  const land = P(
    'M250 60 C300 120 230 170 270 230 C310 290 210 330 250 400 C280 450 230 500 300 540 C360 580 430 560 480 610 C540 660 640 620 700 650 C800 690 900 640 980 670 C1050 690 1100 640 1140 660 L1140 20 L240 20Z',
  );
  wash(s, rr(40, 20, 1100, 740, 0), '#9fb9b4');
  for (let i = 0; i < 120; i++) {
    const x = 60 + r() * 1060, y = 60 + r() * 670, l = 12 + r() * 18;
    line(s, P(`M${x} ${y} q${l * .25} -6 ${l * .5} 0 t${l * .5} 0`), 1.2, '#4f7480');
  }
  cut(s, land);
  wash(s, land, '#e6cb95');
  for (const [k, z] of [[16, 1], [9, 1.4]]) {
    s.l.save();
    s.l.strokeStyle = '#4f7480';
    s.l.lineWidth = k * 2;
    s.l.stroke(land);
    s.l.strokeStyle = '#fff';
    s.l.lineWidth = k * 2 - z * 2;
    s.l.stroke(land);
    s.l.restore();
  }
  cut(s, land);
  line(s, land, 2.8);
  halo(s, 470, 212, 90, '#8ea35c', 2);
  halo(s, 820, 210, 130, '#a88a6c', 6);
  halo(s, 900, 520, 130, '#7c8a5a', 9);
  // montagnes du Destin
  for (const [x, y, a, h] of [[760, 224, 60, 80], [900, 226, 66, 74], [830, 246, 84, 104], [720, 268, 50, 60], [940, 272, 56, 68]]) {
    mountain(s, x, y, a, h, '#c0a080');
  }
  // forêt Mystique
  for (
    const [x, y, h] of [
      [410, 152, 50],
      [450, 138, 56],
      [492, 148, 52],
      [532, 162, 46],
      [390, 188, 54],
      [432, 184, 60],
      [476, 188, 62],
      [520, 194, 54],
      [412, 224, 56],
      [456, 228, 60],
      [502, 230, 56],
    ]
  ) pine(s, x, y, h);
  // marécage Maudit
  for (const [x, y, q] of [[850, 520, 46], [930, 546, 58], [990, 508, 38]]) {
    const e = el(x, y, q, q * .34);
    cut(s, e);
    wash(s, e, '#6f7f62');
    line(s, e, 1.8);
    line(s, P(`M${x - q * .5} ${y} q8 -4 16 0 t16 0`), 1.2);
  }
  for (const [x, y] of [[806, 506], [886, 560], [1020, 540], [960, 500]]) {
    line(
      s,
      P(`M${x} ${y} C${x - 4} ${y - 20} ${x + 6} ${y - 30} ${x} ${y - 54} M${x} ${y - 30} L${x - 15} ${y - 46} M${x + 1} ${y - 38} L${x + 15} ${y - 54} M${
        x - 9
      } ${y - 40} L${x - 10} ${y - 52}`),
      3,
    );
  }
  for (let i = 0; i < 14; i++) {
    const x = 790 + r() * 250, y = 500 + r() * 80;
    line(s, P(`M${x} ${y} l-3 -13 M${x} ${y} l1 -16 M${x} ${y} l5 -12`), 1.5);
  }
  // village
  halo(s, 452, 486, 100, '#9fae62', 4);
  village(s, 452, 510);
  const road = (d: string, col: string) => {
    s.l.save();
    s.l.setLineDash([13, 10]);
    line(s, P(d), 4.4, col);
    s.l.restore();
  };
  road('M412 424 C406 392 444 310 456 256', RED);
  road('M588 446 C630 400 690 360 800 262', RED);
  road('M568 508 C640 540 720 480 790 524', '#8a6a4c');
  const cross = (x: number, y: number) => {
    line(s, P(`M${x - 13} ${y - 12} L${x + 13} ${y + 12} M${x + 12} ${y - 13} L${x - 12} ${y + 12}`), 6.5, RED);
  };
  cross(456, 250);
  cross(812, 262);
  // rose des vents et serpent de mer
  s.save();
  s.translate(152, 196);
  line(s, el(0, 0, 50), 1.8);
  line(s, el(0, 0, 42), 1);
  for (let i = 0; i < 8; i++) {
    s.save();
    s.rotate(i * .785);
    const l = i % 2 ? 36 : 64;
    sh(s, P(`M0 ${-l} L8 -9 L0 0 L-8 -9Z`), ['#fff4d8', i % 2 ? '#cda766' : '#a8343a', '#5a1024'], 3);
    s.restore();
  }
  s.restore();
  s.save();
  s.translate(166, 590);
  for (const [x, q] of [[64, 20], [18, 26]]) {
    sh(
      s,
      P(`M${x - q} 16 C${x - q} ${-q * 1.5} ${x + q} ${-q * 1.5} ${x + q} 16 L${x + q - 12} 16 C${x + q - 12} ${-q * .6} ${x - q + 12} ${-q * .6} ${
        x - q + 12
      } 16Z`),
      ['#a9c07a', '#5f8a5a', '#25483a'],
      5,
    );
  }
  sh(s, P('M-34 16 C-36 -30 -20 -40 -34 -58 C-50 -58 -66 -50 -74 -42 L-54 -40 L-70 -30 C-50 -24 -52 -8 -54 16Z'), ['#a9c07a', '#5f8a5a', '#25483a'], 6);
  black(s, el(-46, -50, 2.6));
  line(s, P('M-84 18 q10 -7 20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0 t20 0'), 2);
  s.restore();
  // cartouche
  sh(s, P('M648 58 L1078 58 L1064 90 L1078 122 L648 122 L662 90Z'), ['#fff8e2', '#f3e0b4', '#b8945c'], 6);
  fade(s, 66, 44, 1116, 732, 40);
  for (const q of [s.c, s.l]) {
    q.clearRect(PX1 - 4, 0, 100, H);
    q.clearRect(0, 0, 50, H);
  }
  return s;
}
/** Marque-page brodé du chapitre ouvert. Tiré à part : le pli du livre l'assombrirait. */
export const bookmark = (i: Icon) => (s: Sheet) => {
  sh(s, P('M558 690 L622 690 C626 726 618 756 624 794 L590 772 L556 794 C562 756 554 726 558 690Z'), ['#d8524e', '#9c2230', '#4f0d1c'], 8);
  line(s, P('M566 694 C570 726 562 752 565 776 M614 694 C618 726 610 752 615 776'), 1.6, '#f0c060');
  gold(s, el(590, 728, 25), 590, 728, 25);
  const e = el(590, 728, 20);
  cut(s, e);
  wash(s, e, '#fff3d4');
  line(s, e, 1.6);
  icon(s, i, 590, 728, .74);
};
/** Coup d'épée : l'arc du geste, du héros vers la créature. */
export const slash = (s: Sheet) => {
  brush(s, [262, 300, 400, 150, 600, 200, 672, 440], 6, 42, '#fffaf0', 5, 34);
  brush(s, [274, 316, 410, 174, 592, 226, 668, 446], 2, 20, ORG, 8, 12);
};
export const impact = (s: Sheet) => {
  splash(s, 680, 454, 72, '#3b2218', 3);
  splash(s, 680, 454, 60, RED, 7);
  splash(s, 680, 454, 30, '#fff3d2', 9);
};
/** Trois griffures sur le héros touché. */
export const claws = (s: Sheet) => {
  for (const d of [0, 34, 68]) {
    const p = P(
      `M${330 + d} ${372 + d * .12} C${352 + d} ${420 + d * .1} ${350 + d} ${460} ${322 + d} ${520 - d * .2} C${372 + d} ${470} ${374 + d} ${412} ${330 + d} ${
        372 + d * .12
      }Z`,
    );
    line(s, p, 9, '#fffaf0');
    cut(s, p);
    wash(s, p, RED);
    line(s, p, 2.4);
  }
};
