// Arbre de compétences, étendards, front de guerre, porte de la guilde, comptoir et vitrine : pages vierges.
import { cut, el, f, line, mix, P, rng, rr, sh, Sheet, wash } from './ink.ts';
import { cloud, GRN, halo, leaf, mountain, ORG, panel, pine } from './decor.ts';
import { rays } from './pages.ts';
import { torch } from './scenes.ts';
import { DARK_STONE, IRON, masonry, plate, STONE, WOOD } from './workshops.ts';

const GOLD = ['#ffe9a0', '#dca63a', '#8a5a1c'], RED = ['#e0605a', '#a8272f', '#5a1024'], BLUE = ['#8fb0e0', '#3560a8', '#182c5c'];
const BARK = ['#b98a60', '#7d573a', '#3e291b'], CANVAS = ['#fff6dc', '#e6d2a4', '#a08458'];

/** Tronc d'une branche de compétences : les médaillons s'y accrochent, du pied vers la cime. */
const trunk = (s: Sheet, x: number, seed: number): void => {
  const r = rng(seed);
  sh(s, P(`M${x - 64} 676 C${x - 34} 660 ${x - 16} 640 ${x - 13} 600 L${x - 9} 210 L${x} 192 L${x + 9} 210 L${x + 13} 600 C${x + 16} 640 ${x + 34} 660 ${x + 64} 676 C${x + 30} 670 ${x + 14} 668 ${x} 682 C${x - 14} 668 ${x - 30} 670 ${x - 64} 676Z`), BARK, 8);
  for (let i = 0; i < 7; i++) {
    const side = i % 2 ? 1 : -1, y = 562 - i * 56, l = 46 + r() * 20, tip = [x + side * (l + 8), y - 30 - r() * 10] as const;
    const twig = P(`M${x + side * 6} ${y} Q${x + side * l * .6} ${y - 4} ${tip[0]} ${tip[1]}`);
    line(s, twig, 7);
    line(s, twig, 3, '#c49a6c');
    for (const [k, a] of [[1, .5], [.72, -.5], [.5, .9]] as const) leaf(s, x + side * (6 + (l + 2) * k), y - 30 * k * k - 2, side * a, 1.15, [GRN, 'or', ORG, GRN][(i + Math.round(k * 4)) % 4] ?? GRN);
  }
};
export function talentsPage(): Sheet {
  const s = new Sheet();
  for (const [i, x] of [205, 433, 751].entries()) trunk(s, x, 31 + i);
  plate(s, 884, 172, 202, 470, () => {
    masonry(s, 884, 172, 202, 470, 41, STONE, 56, 30);
    const alcove = P('M906 600 L906 320 C906 196 1064 196 1064 320 L1064 600Z');
    cut(s, alcove);
    wash(s, alcove, '#4a5c8c');
    s.save();
    s.clip(alcove);
    halo(s, 985, 400, 110, '#b8cce8', 7);
    s.restore();
    line(s, alcove, 3);
    sh(s, P('M900 594 L1070 594 L1078 642 L892 642Z'), DARK_STONE, 7);
  });
  return s;
}

/** Galerie des étendards : quatre crochets par page, une plaque sous chacun. */
export function heraldsPage(): Sheet {
  const s = new Sheet();
  for (const x of [96, 642]) {
    plate(s, x, 160, 446, 540, () => {
      masonry(s, x, 160, 446, 540, x, ['#e0d2bc', '#ab9a84', '#5a4c42'], 64, 32);
      for (const y of [160, 430]) {
        sh(s, P(`M${x} ${y} L${x + 446} ${y} L${x + 446} ${y + 16} L${x} ${y + 16}Z`), WOOD, 4);
        halo(s, x + 111, y + 110, 90, '#ffd890', 3);
        halo(s, x + 335, y + 110, 90, '#ffd890', 4);
      }
      for (const u of [8, 230]) for (const y of [350, 616]) panel(s, x + u, y, 208, 76, '#f6ecd0');
    });
  }
  return s;
}

const tent = (s: Sheet, x: number, y: number, k: number, tone: string[]): void => {
  s.save();
  s.translate(x, y);
  s.scale(k);
  sh(s, P('M-60 0 L0 -84 L60 0Z'), CANVAS, 8);
  sh(s, P('M-60 0 L0 -84 L-16 0Z'), tone, 6);
  sh(s, P('M4 0 L0 -58 L26 0Z'), ['#5c4a42', '#3e302c', '#1e1616'], 4);
  line(s, P('M0 -84 L0 -112'), 4);
  sh(s, P('M0 -112 L30 -104 L0 -94Z'), tone, 3);
  s.restore();
};
/** Front de guerre : le classement à gauche, la plaine et ses deux camps à droite. */
export function warPage(): Sheet {
  const s = new Sheet();
  for (let i = 0; i < 6; i++) panel(s, 96, 160 + i * 89, 446, 80, i % 2 ? '#f6ecd0' : '#eadfbd');
  plate(s, 642, 160, 446, 330, () => {
    const sky = P('M642 160 L1088 160 L1088 490 L642 490Z');
    cut(s, sky);
    wash(s, sky, '#e8a066');
    halo(s, 865, 330, 170, '#ffe6a0', 6);
    halo(s, 865, 190, 200, '#b85a4a', 7);
    sh(s, el(865, 326, 46), ['#fffbe0', '#ffe08a', '#e8a040'], 6);
    cloud(s, 736, 218, .8, '#f4c89a');
    cloud(s, 1004, 206, .7, '#f4c89a');
    mountain(s, 720, 390, 220, 120, '#a8788a');
    mountain(s, 1010, 390, 240, 136, '#a8788a');
    for (const [d, c] of [['M642 386 C740 354 800 392 865 384 C940 374 1000 356 1088 384 L1088 490 L642 490Z', '#a89a58'], ['M642 430 C760 404 960 404 1088 430 L1088 490 L642 490Z', '#8a7c46']] as const) f(s, P(d), c), line(s, P(d), 2);
    for (const [x, y, k] of [[684, 432, .62], [756, 414, .48], [700, 474, .84]] as const) tent(s, x, y, k, BLUE);
    for (const [x, y, k] of [[1046, 432, .62], [976, 414, .48], [1030, 474, .84]] as const) tent(s, x, y, k, RED);
    // lances plantées de part et d'autre du champ
    for (const [x, a] of [[790, .16], [806, .05], [822, .2], [908, -.2], [924, -.05], [940, -.16]] as const) {
      s.save();
      s.translate(x, 470);
      s.rotate(a);
      sh(s, rr(-2.5, -120, 5, 122, 2), WOOD, 2);
      sh(s, P('M0 -146 L8 -122 L0 -114 L-8 -122Z'), IRON, 3);
      s.restore();
    }
  });
  panel(s, 642, 512, 446, 184, '#f6ecd0');
  return s;
}

/** Porte de la guilde, grande ouverte sur la route. */
export function gatePage(): Sheet {
  const s = new Sheet();
  plate(s, 96, 160, 446, 480, () => {
    masonry(s, 96, 160, 446, 480, 57, ['#d8cdc0', '#a09282', '#4e443e'], 68, 34);
    const arch = P('M178 640 L178 372 C178 206 460 206 460 372 L460 640Z');
    sh(s, P('M150 640 L150 366 C150 170 488 170 488 366 L488 640Z'), STONE, 10);
    cut(s, arch);
    wash(s, arch, '#f0b478');
    s.save();
    s.clip(arch);
    halo(s, 319, 400, 120, '#fff0b4', 5);
    sh(s, el(319, 400, 36), ['#fffbe0', '#ffe08a', '#e8a040'], 5);
    mountain(s, 230, 470, 200, 110, '#9a7c94');
    mountain(s, 420, 470, 200, 124, '#9a7c94');
    f(s, P('M170 462 C250 440 390 440 470 462 L470 650 L170 650Z'), '#94a05c');
    const road = P('M312 456 C330 480 290 500 318 530 C350 566 252 596 236 650 L420 650 C420 590 366 562 350 528 C336 498 344 480 326 456Z');
    f(s, road, '#e4cc98');
    line(s, road, 2);
    for (const [x, y, h] of [[210, 512, 62], [250, 486, 42], [394, 490, 46], [436, 524, 70]] as const) pine(s, x, y, h);
    s.restore();
    line(s, arch, 3);
    // battants rabattus
    for (const k of [-1, 1]) {
      const x = 319 + k * 141;
      sh(s, P(`M${x} 640 L${x} 372 C${x} 330 ${x - k * 14} 304 ${x - k * 32} 286 L${x - k * 44} 306 L${x - k * 44} 616Z`), WOOD, 9);
      line(s, P(`M${x - k * 15} 330 L${x - k * 15} 628 M${x - k * 30} 312 L${x - k * 30} 622`), 1.6);
      for (const y of [380, 560]) sh(s, P(`M${x} ${y} L${x - k * 44} ${y - 5} L${x - k * 44} ${y + 7} L${x} ${y + 14}Z`), IRON, 3);
    }
    torch(s, 122, 420);
    torch(s, 516, 420);
  });
  return s;
}

const coins = (s: Sheet, x: number, y: number, n: number): void => {
  for (let i = 0; i < n; i++) sh(s, el(x + (i % 3 - 1) * 1.6, y - i * 8, 19, 7), GOLD, 3);
};
/** Comptoir du changeur : la balance, les piles de pièces et le registre. */
export function counterPage(): Sheet {
  const s = new Sheet();
  plate(s, 96, 160, 446, 480, () => {
    const wall = P('M96 160 L542 160 L542 640 L96 640Z');
    cut(s, wall);
    wash(s, wall, '#6e4c3c');
    for (let i = 0; i < 9; i++) line(s, P(`M${96 + i * 54} 160 L${96 + i * 54} 520`), 1.6, '#4a3026');
    halo(s, 319, 330, 180, '#f4b868', 6);
    for (const y of [262]) sh(s, P(`M112 ${y} L526 ${y} L526 ${y + 14} L112 ${y + 14}Z`), WOOD, 4);
    // registres et bourses sur l'étagère
    for (const [i, tone] of [RED, BLUE, ['#b4cc84', '#5f8a44', '#2a4824'], RED, GOLD].entries()) sh(s, rr(130 + i * 21, 200 + (i % 3) * 7, 18, 62 - (i % 3) * 7, 3), tone, 4);
    for (const x of [420, 474]) {
      sh(s, P(`M${x - 25} 262 C${x - 32} 232 ${x - 14} 222 ${x - 9} 214 L${x + 9} 214 C${x + 14} 222 ${x + 32} 232 ${x + 25} 262Z`), ['#d79a68', '#9a5a34', '#472416'], 6);
      sh(s, P(`M${x - 13} 213 L${x + 13} 213 L${x + 7} 203 L${x - 7} 203Z`), GOLD, 3);
    }
    coins(s, 300, 256, 4);
    coins(s, 346, 256, 6);
    // balance
    sh(s, P('M311 318 L327 318 L331 494 L307 494Z'), GOLD, 5);
    sh(s, P('M264 512 L280 490 L358 490 L374 512Z'), GOLD, 6);
    sh(s, P('M196 330 C250 312 388 312 442 330 L442 338 C388 324 250 324 196 338Z'), GOLD, 4);
    sh(s, el(319, 312, 13), GOLD, 4);
    for (const x of [200, 438]) {
      line(s, P(`M${x} 336 L${x - 46} 420 M${x} 336 L${x + 46} 420`), 2);
      if (x === 200) coins(s, x, 416, 5);
      sh(s, P(`M${x - 52} 420 L${x + 52} 420 C${x + 40} 448 ${x - 40} 448 ${x - 52} 420Z`), GOLD, 6);
    }
    sh(s, P('M412 420 L420 396 L456 396 L464 420Z M428 396 L430 384 L446 384 L448 396Z'), IRON, 5);
    // comptoir
    sh(s, P('M96 508 L542 508 L542 534 L96 534Z'), WOOD, 6);
    sh(s, P('M96 534 L542 534 L542 640 L96 640Z'), WOOD.map((c) => mix(c, '#3e2418', .3)), 8);
    for (let i = 0; i < 3; i++) line(s, rr(114 + i * 140, 548, 126, 78, 6), 2.4);
    for (const [x, n] of [[136, 5], [178, 3], [470, 6], [510, 4]] as const) coins(s, x, 504, n);
  });
  return s;
}

/** Vitrine d'un objet : l'alcôve, son socle et les rayons autour. */
export function relicPage(): Sheet {
  const s = new Sheet();
  plate(s, 96, 160, 446, 340, () => {
    masonry(s, 96, 160, 446, 340, 91, STONE, 62, 31);
    const alcove = P('M150 500 L150 318 C150 150 488 150 488 318 L488 500Z');
    cut(s, alcove);
    wash(s, alcove, '#5a3444');
    s.save();
    s.clip(alcove);
    halo(s, 319, 320, 150, '#e8a860', 7);
    halo(s, 319, 320, 80, '#fff0c0', 4);
    rays(s, 319, 320, 104, 190);
    s.restore();
    line(s, alcove, 3);
    sh(s, P('M222 440 L416 440 L424 456 L214 456Z'), STONE, 5);
    sh(s, P('M236 456 L402 456 L412 500 L226 500Z'), DARK_STONE, 7);
    torch(s, 122, 336);
    torch(s, 516, 336);
  });
  return s;
}
