// Un dessin par attaque. Chaque effet est posé à sa place définitive dans la page de combat :
// héros à gauche (torse vers 350,420 ; main et flèche vers 530,380), adversaire à droite (torse vers 830,420).
import { black, cut, el, line, P, rng, sh, type Sheet, wash } from './ink.ts';
import { brush, halo } from './decor.ts';
import { circle } from './book.ts';

export type Draw = (s: Sheet) => void;
export type Tone = string[];
type V = readonly [number, number];
/** `under` : derrière l'adversaire. `back` : derrière le héros. `over` : devant tout le monde. */
export type SkillArt = { /** Médaillon de l'arbre. Une attaque ordinaire n'y figure pas. */
  emblem?: Draw; under?: Draw; back?: Draw; over?: Draw };

export const FIRE = ['#fff0a0', '#f39a34', '#b8341c'], CORE = ['#ffffff', '#fff3c0', '#f3b444'], GOLD = ['#ffe9a0', '#dca63a', '#8a5a1c'];
export const BLOOD = ['#f0807a', '#b8242c', '#560c18'], VIOLET = ['#c8a2e4', '#6a3c96', '#2a1244'], WIND = ['#ffffff', '#bfe4e2', '#5a9aa4'];
export const LIFE = ['#e6f4b0', '#8cb84c', '#3c6424'], STEEL = ['#ffffff', '#c3ccd8', '#66718a'], ROCK = ['#c8b8a4', '#857466', '#3c3230'], WOOD = ['#c99a68', '#8a6240', '#432c1c'];

export const at = (s: Sheet, x: number, y: number, k: number, a: number, draw: Draw): void => {
  s.save();
  s.translate(x, y);
  s.rotate(a);
  s.scale(k);
  draw(s);
  s.restore();
};
/** Ruban le long d'une courbe : pointu aux deux bouts, large au milieu. */
export const ribbon = (s: Sheet, [a, b, c, d]: readonly [V, V, V, V], width: number, tone: Tone, peak = .5): void => {
  const n = 26, left: string[] = [], right: string[] = [];
  const at = (t: number, i: 0 | 1) => (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t * t * c[i] + t ** 3 * d[i];
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = at(t, 0), y = at(t, 1);
    const u = Math.min(1, t + .01), v = Math.max(0, t - .01);
    const dx = at(u, 0) - at(v, 0), dy = at(u, 1) - at(v, 1), l = Math.hypot(dx, dy) || 1;
    const w = width / 2 * Math.sin(Math.PI * t ** (Math.log(.5) / Math.log(peak)));
    left.push(`${x - dy / l * w} ${y + dx / l * w}`);
    right.unshift(`${x + dy / l * w} ${y - dx / l * w}`);
  }
  sh(s, P(`M${left.join('L')}L${right.join('L')}Z`), tone, Math.max(3, width * .2));
};
/** Éclat à pointes inégales. */
export const burst = (s: Sheet, x: number, y: number, R: number, tone: Tone, seed: number, points = 13): void => {
  const r = rng(seed);
  let d = '';
  for (let i = 0; i < points * 2; i++) {
    const a = i / points * Math.PI, l = i % 2 ? R * .52 : R * (.82 + r() * .4);
    d += `${i ? 'L' : 'M'}${x + Math.cos(a) * l} ${y + Math.sin(a) * l}`;
  }
  sh(s, P(`${d}Z`), tone, R * .1);
};
/** Éclat complet : trois couronnes emboîtées. */
export const blast = (s: Sheet, x: number, y: number, R: number, seed: number, tones: Tone[] = [BLOOD, FIRE, CORE]): void => {
  for (const [i, tone] of tones.entries()) burst(s, x, y, R * (1 - i * .31), tone, seed + i);
};
export const drop = (s: Sheet, x: number, y: number, k: number, a: number, tone: Tone): void =>
  at(s, x, y, k, a, () => sh(s, P('M0 -15 C5 -6 10 0 10 6 C10 12 5 16 0 16 C-5 16 -10 12 -10 6 C-10 0 -5 -6 0 -15Z'), tone, 4));
export const shard = (s: Sheet, x: number, y: number, k: number, a: number, tone: Tone): void =>
  at(s, x, y, k, a, () => sh(s, P('M-13 6 L-6 -11 L9 -9 L14 4 L2 13Z'), tone, 4));
export const spark = (s: Sheet, x: number, y: number, q: number, col: string): void => {
  const p = P(`M${x} ${y - q * 1.8} L${x + q * .4} ${y - q * .4} L${x + q * 1.4} ${y} L${x + q * .4} ${y + q * .4} L${x} ${y + q * 1.8} L${x - q * .4} ${y + q * .4} L${x - q * 1.4} ${y} L${x - q * .4} ${y - q * .4}Z`);
  cut(s, p);
  wash(s, p, col);
  line(s, p, 1.4);
};
const heart: Draw = (s) => {
  sh(s, P('M0 34 C-46 2 -38 -34 -16 -34 C-6 -34 0 -26 0 -19 C0 -26 6 -34 16 -34 C38 -34 46 2 0 34Z'), BLOOD, 7);
  line(s, P('M-24 -20 C-22 -26 -16 -27 -13 -25'), 4, '#fff4ec');
};
const shield: Draw = (s) => {
  sh(s, P('M-34 -36 C-14 -30 14 -30 34 -36 C38 2 26 30 0 42 C-26 30 -38 2 -34 -36Z'), GOLD, 6);
  sh(s, P('M-24 -25 C-10 -21 10 -21 24 -25 C27 2 18 20 0 29 C-18 20 -27 2 -24 -25Z'), ['#ee7a5a', '#c23f30', '#64201c'], 5);
  line(s, P('M0 -22 L0 27 M-24 -4 L24 -4'), 5, '#fff0c0');
};
/** Flèche posée la pointe en (0, 0). */
const arrow = (length: number, k: number, shaft: Tone = WOOD, fletch: Tone = BLOOD): Draw => (s) => {
  sh(s, P(`M${-length} ${-3 * k} L${-16 * k} ${-3 * k} L${-16 * k} ${3 * k} L${-length} ${3 * k}Z`), shaft, 3);
  for (const d of [-1, 1]) sh(s, P(`M${-length + 34 * k} ${2 * d * k} L${-length + 20 * k} ${13 * d * k} L${-length - 12 * k} ${13 * d * k} L${-length + 2 * k} ${2 * d * k}Z`), fletch, 3);
  sh(s, P(`M0 0 L${-28 * k} ${-13 * k} L${-19 * k} 0 L${-28 * k} ${13 * k}Z`), STEEL, 4);
};
export const flame = 'M0 44 C-34 44 -42 14 -28 -8 C-24 4 -16 6 -14 -2 C-20 -24 -4 -38 2 -54 C6 -34 26 -28 22 -6 C28 -8 30 -14 29 -20 C46 8 36 44 0 44Z';
const fist: Draw = (s) => {
  burst(s, 0, 0, 42, FIRE, 5, 11);
  sh(s, P('M-22 -16 C-14 -24 -8 -20 -6 -16 C0 -23 7 -20 8 -15 C14 -20 22 -16 21 -9 L20 10 C16 22 -14 24 -20 12Z'), STEEL, 5);
  line(s, P('M-6 -16 L-6 -2 M8 -15 L8 -1 M-22 0 C-12 6 8 6 21 0'), 2.2);
};
const reticle = (s: Sheet, x: number, y: number, R: number): void => {
  for (const k of [1, .62]) {
    line(s, el(x, y, R * k), 11, '#fffaf0');
    line(s, el(x, y, R * k), 5, '#b0322a');
  }
  for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const p = P(`M${x + u * R * .78} ${y + v * R * .78} L${x + u * R * 1.24} ${y + v * R * 1.24}`);
    line(s, p, 11, '#fffaf0');
    line(s, p, 5, '#b0322a');
  }
};
/** Onde de cri : arcs de plus en plus larges. */
export const waves = (s: Sheet, x: number, y: number, radii: number[], spread: number, tone: Tone): void => {
  for (const [i, R] of radii.entries()) {
    const point = (r: number, a: number) => `${x + Math.cos(a) * r} ${y + Math.sin(a) * r}`;
    // Croissant : épais au milieu, effilé aux deux bouts.
    sh(s, P(`M${point(R, -spread)} Q${point(R * 1.22 + i * 5, 0)} ${point(R, spread)} Q${point(R * 1.02, 0)} ${point(R, -spread)}Z`), tone, 4);
  }
};
const spiral = (s: Sheet, x: number, y: number, R: number, tone: Tone): void => {
  for (const [a, k] of [[0, 1], [2.1, .8], [4.2, .62]] as const) {
    at(s, x, y, k, a, () => ribbon(s, [[-R, R * .2], [-R * .8, -R * 1.1], [R * .9, -R * .9], [R * .5, R * .1]], R * .26, tone, .6));
  }
};
export const plus = (s: Sheet, x: number, y: number, k: number): void =>
  at(s, x, y, k, 0, () => sh(s, P('M-5 -15 L5 -15 L5 -5 L15 -5 L15 5 L5 5 L5 15 L-5 15 L-5 5 L-15 5 L-15 -5 L-5 -5Z'), LIFE, 4));
export const crack = (s: Sheet, x: number, y: number, k: number): void =>
  at(s, x, y, k, 0, () => black(s, P('M-120 6 L-70 -4 L-46 5 L-12 -7 L20 4 L58 -6 L84 4 L128 -2 L86 12 L56 4 L26 16 L-8 5 L-40 18 L-72 7Z')));
const meteor: Draw = (s) => {
  sh(s, P('M-36 -8 L-26 -32 L-2 -39 L24 -30 L38 -6 L31 22 L6 37 L-22 31Z'), ROCK, 9);
  for (const [x, y, q] of [[-12, -14, 8], [13, 6, 10], [-10, 18, 6]] as const) sh(s, el(x, y, q, q * .8), ['#5c4a42', '#3e302c', '#1e1616'], 3);
  line(s, P('M-28 6 L-16 0 L-4 8 M10 -26 L16 -14 L28 -12 M8 26 L16 20'), 4, '#ffc45a');
};
const rents = (s: Sheet, cuts: readonly (readonly [V, V, V, V])[], tone: Tone, width: number): void => {
  for (const c of cuts) {
    ribbon(s, c, width, tone);
    ribbon(s, c, width * .42, CORE);
  }
};

export const SKILLS: Record<string, SkillArt> = {
  // ───────── Guerrier
  brutal_strike: {
    emblem: fist,
    back: (s) => {
      brush(s, [330, 226, 480, 120, 690, 190, 742, 430], 10, 88, '#fffaf0', 5, 44);
      brush(s, [338, 236, 480, 140, 676, 206, 738, 432], 6, 60, '#f39a34', 8, 26);
      brush(s, [346, 246, 482, 160, 664, 222, 734, 434], 3, 26, '#b8341c', 9, 14);
    },
    over: (s) => {
      crack(s, 812, 610, 1.35);
      blast(s, 742, 450, 128, 21);
      for (const [x, y, k, a] of [[640, 372, 1.3, .4], [606, 470, 1, 1.2], [664, 566, 1.5, 2], [850, 352, 1.2, .9], [878, 520, 1.5, 2.6], [790, 584, 1.1, .2]] as const) shard(s, x, y, k, a, ROCK);
    },
  },
  war_cry: {
    emblem: (s) => {
      at(s, -14, 0, .72, 0, shield);
      waves(s, -6, 0, [30, 42], .75, GOLD);
    },
    back: (s) => {
      halo(s, 340, 410, 150, '#ffd25a', 4);
      for (let i = 0; i < 16; i++) {
        const a = i / 16 * 6.283 + .1, r = i % 2 ? 216 : 252;
        const ray = (l: number, d: number) => `${340 + Math.cos(a + d) * l} ${410 + Math.sin(a + d) * l}`;
        sh(s, P(`M${ray(120, -.09)} L${ray(r, 0)} L${ray(120, .09)}Z`), i % 2 ? CORE : GOLD, 4);
      }
    },
    over: (s) => {
      waves(s, 372, 344, [128, 186, 246], .5, CORE);
      for (const [x, y, q] of [[330, 236, 9], [250, 300, 7], [486, 414, 9], [348, 560, 8], [500, 560, 6]] as const) spark(s, x, y, q, '#fff0b0');
    },
  },
  war_rampage: {
    emblem: (s) => rents(s, [[[-36, -26], [-10, -20], [16, 6], [30, 34]], [[34, -30], [14, -14], [-14, 10], [-30, 34]], [[-42, 6], [-14, -4], [14, -4], [42, 6]]], BLOOD, 24),
    back: (s) => brush(s, [340, 230, 470, 150, 600, 180, 700, 300], 6, 40, '#fffaf0', 5, 26),
    over: (s) => {
      blast(s, 800, 420, 78, 61, [FIRE, CORE]);
      rents(s, [
        [[640, 262], [730, 280], [880, 410], [960, 560]],
        [[986, 270], [880, 300], [720, 440], [650, 574]],
        [[600, 442], [710, 384], [900, 376], [1010, 420]],
      ], BLOOD, 42);
      for (const [x, y, q] of [[652, 330, 9], [932, 340, 10], [914, 492, 8], [706, 520, 10], [806, 274, 8]] as const) spark(s, x, y, q, '#ffe08a');
    },
  },
  war_second_wind: {
    emblem: (s) => {
      at(s, 0, 2, .86, 0, heart);
      plus(s, 20, 20, 1);
    },
    back: (s) => {
      halo(s, 340, 420, 170, '#cfe88a', 4);
      ribbon(s, [[186, 560], [60, 420], [330, 330], [500, 250]], 30, WIND, .5);
      ribbon(s, [[500, 520], [610, 400], [380, 300], [230, 240]], 26, LIFE, .5);
    },
    over: (s) => {
      ribbon(s, [[186, 540], [250, 640], [470, 620], [520, 486]], 34, LIFE, .5);
      ribbon(s, [[214, 490], [280, 560], [420, 556], [474, 456]], 22, WIND, .5);
      at(s, 344, 432, 1.25, 0, heart);
      for (const [x, y, k] of [[214, 352, 1], [478, 330, 1.2], [246, 262, .8], [516, 420, .8], [430, 244, 1]] as const) plus(s, x, y, k);
    },
  },

  // ───────── Rôdeur
  precise_shot: {
    emblem: (s) => {
      reticle(s, 0, 0, 30);
      at(s, 5, -5, .9, 2.36, arrow(44, .8));
    },
    over: (s) => {
      reticle(s, 812, 418, 92);
      for (const [y, x0, x1] of [[366, 566, 690], [392, 556, 650], [440, 580, 688]] as const) line(s, P(`M${x0} ${y} L${x1} ${y + 8}`), 5, '#fffaf0');
      burst(s, 812, 418, 36, CORE, 4, 9);
      at(s, 822, 420, 1, .07, arrow(196, 1.5));
    },
  },
  evasion: {
    emblem: (s) => spiral(s, 0, 0, 34, WIND),
    back: (s) => {
      for (const [y, x0, x1, w] of [[318, 86, 300, 14], [392, 74, 270, 20], [470, 84, 290, 16], [548, 96, 280, 20]] as const) line(s, P(`M${x0} ${y} C${x0 + 70} ${y - 12} ${x1 - 60} ${y + 10} ${x1} ${y}`), w / 3, '#fffaf0');
    },
    over: (s) => {
      ribbon(s, [[150, 588], [260, 640], [470, 640], [566, 540]], 34, WIND, .6);
      ribbon(s, [[566, 540], [620, 440], [560, 330], [440, 300]], 22, WIND, .35);
      spiral(s, 604, 470, 46, WIND);
      for (const [x, y, q] of [[540, 300, 8], [640, 392, 9], [190, 540, 7]] as const) spark(s, x, y, q, '#ffffff');
    },
  },
  rng_piercing_volley: {
    emblem: (s) => {
      line(s, el(-8, 8, 15, 32, .78), 8, '#fffaf0');
      line(s, el(-8, 8, 15, 32, .78), 4, '#3560a8');
      at(s, 34, -34, 1, -.78, arrow(88, 1.1, GOLD, FIRE));
    },
    under: (s) => {
      ribbon(s, [[560, 366], [760, 392], [900, 410], [1068, 430]], 54, FIRE, .8);
    },
    over: (s) => {
      ribbon(s, [[520, 362], [580, 370], [650, 380], [742, 396]], 42, FIRE, .75);
      ribbon(s, [[540, 366], [600, 374], [660, 382], [738, 396]], 16, CORE, .75);
      for (const [x, y, R] of [[588, 370, 38], [648, 380, 54]] as const) {
        line(s, el(x, y, R * .32, R, .12), 10, '#fffaf0');
        line(s, el(x, y, R * .32, R, .12), 5, '#dca63a');
      }
      blast(s, 744, 396, 74, 33, [FIRE, CORE]);
      // La flèche ressort de l'autre côté.
      blast(s, 940, 418, 50, 35, [FIRE, CORE]);
      at(s, 1078, 436, 1, .1, arrow(134, 2.1, GOLD, FIRE));
      for (const [x, y, k, a] of [[706, 306, 1.3, .3], [800, 312, 1.1, 1.4], [690, 480, 1.4, 2.2], [792, 494, 1.2, .8]] as const) shard(s, x, y, k, a, STEEL);
    },
  },
  rng_shadow_strike: {
    emblem: (s) => {
      sh(s, el(0, 0, 38), VIOLET, 7);
      sh(s, P('M14 -30 C-20 -26 -30 10 -4 30 C-34 28 -44 -6 -26 -24 C-14 -36 4 -36 14 -30Z'), ['#5a4470', '#2c1c40', '#120818'], 4);
      rents(s, [[[-26, 30], [-6, 10], [12, -10], [32, -28]]], VIOLET, 13);
    },
    under: (s) => {
      // Lune noire, et l'ombre qui remonte du sol en volutes.
      sh(s, el(836, 404, 212), VIOLET, 22);
      sh(s, el(836, 404, 176), ['#5a4470', '#33204c', '#160a22'], 14);
      for (const [x, h, k] of [[622, 170, 1], [690, 110, -1], [968, 130, 1], [1036, 190, -1]] as const) {
        ribbon(s, [[x, 616], [x - k * 60, 616 - h * .5], [x + k * 66, 616 - h * .8], [x + k * 6, 616 - h * 1.5]], 46, VIOLET, .3);
      }
    },
    over: (s) => {
      rents(s, [[[960, 250], [820, 250], [690, 390], [664, 574]], [[640, 290], [780, 300], [930, 420], [968, 582]]], VIOLET, 44);
      for (const [x, y, k, a] of [[640, 420, .9, 1.9], [588, 406, .8, 1.8], [540, 404, .7, 1.7], [494, 412, .6, 1.6]] as const) drop(s, x, y, k, a, BLOOD);
      for (const [x, y, q] of [[812, 412, 14], [716, 344, 8], [914, 344, 8]] as const) spark(s, x, y, q, '#e8ccff');
    },
  },

  // ───────── Mage
  fireball: {
    emblem: (s) => {
      sh(s, P(flame), FIRE, 8);
      at(s, 0, 16, .56, 0, () => sh(s, P(flame), CORE, 6));
    },
    over: (s) => {
      for (const [y0, y1, w, tone] of [[372, 330, 62, BLOOD], [392, 520, 54, BLOOD], [380, 420, 96, FIRE]] as const) ribbon(s, [[540, 384], [600, y0], [670, y1], [774, 424]], w, tone, .72);
      // La boule est une flamme couchée : le ventre devant, la pointe vers la main du mage.
      burst(s, 806, 424, 96, FIRE, 8, 14);
      for (const [x, k, tone] of [[770, 2.3, BLOOD], [780, 1.75, FIRE], [790, 1.1, CORE]] as const) at(s, x, 424, k, -Math.PI / 2, () => sh(s, P(flame), tone, 7));
      for (const [x, y, k, a] of [[640, 306, .5, -1.2], [694, 562, .55, -2], [886, 312, .55, .5], [908, 508, .5, 1.9]] as const) at(s, x, y, k, a, () => sh(s, P(flame), FIRE, 6));
    },
  },
  life_drain: {
    emblem: (s) => {
      ribbon(s, [[38, -34], [6, -40], [-34, -16], [-6, 4]], 14, BLOOD, .6);
      ribbon(s, [[40, 20], [22, 40], [-26, 44], [-8, 8]], 12, BLOOD, .6);
      drop(s, -4, 0, 1.7, 0, BLOOD);
    },
    under: (s) => halo(s, 846, 420, 190, '#d8303c', 6),
    over: (s) => {
      ribbon(s, [[860, 330], [740, 230], [640, 300], [534, 380]], 30, BLOOD, .35);
      ribbon(s, [[880, 440], [760, 380], [660, 470], [534, 384]], 38, BLOOD, .35);
      ribbon(s, [[850, 540], [730, 620], [610, 520], [532, 390]], 28, BLOOD, .35);
      ribbon(s, [[870, 436], [760, 392], [664, 460], [548, 388]], 11, ['#ffffff', '#ffc8c0', '#e06a68'], .35);
      halo(s, 530, 382, 44, '#ff8a80', 3);
      at(s, 530, 384, .92, 0, heart);
      for (const [x, y, k, a] of [[770, 306, .9, -1.8], [690, 294, .7, -1.7], [742, 440, .8, -1.5], [700, 548, .9, -1], [620, 494, .7, -.8]] as const) drop(s, x, y, k, a, BLOOD);
    },
  },
  mag_meteor: {
    emblem: (s) => {
      ribbon(s, [[44, -46], [30, -20], [10, -4], [-16, 14]], 34, FIRE, .7);
      at(s, -12, 12, .7, .3, meteor);
    },
    over: (s) => {
      crack(s, 790, 610, 1.5);
      for (const [x, k, a] of [[660, 1, -.5], [716, 1.5, -.25], [850, 1.6, .22], [920, 1.1, .5]] as const) at(s, x, 580, k, a, () => sh(s, P(flame), FIRE, 7));
      ribbon(s, [[1076, 196], [990, 220], [880, 300], [768, 408]], 120, BLOOD, .8);
      ribbon(s, [[1060, 206], [980, 236], [880, 312], [768, 412]], 82, FIRE, .8);
      ribbon(s, [[1020, 236], [950, 270], [870, 330], [772, 414]], 38, CORE, .8);
      at(s, 772, 414, 1.95, .3, meteor);
      for (const [x, y, k, a] of [[636, 470, 1.3, .3], [606, 552, 1, 1.4], [690, 324, 1.1, 2.1], [936, 470, 1.4, .8], [978, 556, 1.1, 2.6]] as const) shard(s, x, y, k, a, ROCK);
    },
  },
  mag_hemorrhage: {
    emblem: (s) => {
      at(s, 0, -4, 1, 0, heart);
      line(s, P('M2 -26 L-7 -12 L7 -3 L-4 12 L1 28'), 5, '#fff4ec');
      for (const [x, y] of [[-22, 30], [20, 32]] as const) drop(s, x, y, .6, 0, BLOOD);
    },
    under: (s) => {
      halo(s, 846, 400, 180, '#c8202c', 6);
      circle(s, 846, 400, 196, 7, 13, '#b0202a');
    },
    over: (s) => {
      blast(s, 826, 430, 116, 14, [BLOOD, ['#ffc8c0', '#e06a68', '#8a1420']]);
      ribbon(s, [[830, 420], [760, 200], [620, 210], [548, 410]], 34, BLOOD, .4);
      ribbon(s, [[830, 450], [740, 660], [590, 600], [546, 440]], 34, BLOOD, .4);
      at(s, 826, 426, 1.5, 0, (q) => {
        heart(q);
        line(q, P('M2 -26 L-7 -12 L7 -3 L-4 12 L1 28'), 8, '#fff4ec');
      });
      // Le sang goutte du poing serré.
      drop(s, 526, 478, 1.7, 0, BLOOD);
      drop(s, 518, 530, 1, 0, BLOOD);
      for (const [x, y, k, a] of [[704, 262, .9, -1.2], [636, 286, .7, -1], [690, 566, .9, -2], [604, 520, .7, -2.6], [940, 330, 1, .8], [948, 520, 1, 2.2]] as const) drop(s, x, y, k, a, BLOOD);
    },
  },

  // ───────── Gestes que toutes les classes partagent
  'guard-warrior': {
    over: (s) => {
      waves(s, 330, 414, [176, 214], .62, GOLD);
      blast(s, 496, 424, 46, 71, [GOLD, CORE]);
      for (const [x, y, q] of [[470, 330, 9], [520, 372, 7], [534, 480, 8], [474, 524, 9]] as const) spark(s, x, y, q, '#fff0b0');
    },
  },
  'guard-ranger': {
    over: (s) => {
      blast(s, 470, 420, 44, 73, [STEEL, CORE]);
      for (const [x0, y0, x1, y1] of [[500, 380, 540, 344], [514, 410, 566, 400], [508, 448, 552, 474]] as const) line(s, P(`M${x0} ${y0} L${x1} ${y1}`), 5, '#fffaf0');
      for (const [x, y, q] of [[446, 340, 8], [532, 436, 7], [470, 506, 8]] as const) spark(s, x, y, q, '#ffffff');
    },
  },
  /** Sort de protection : une bulle de runes entre le mage et le coup. */
  'guard-mage': {
    back: (s) => halo(s, 334, 408, 168, '#8fe6dc', 5),
    over: (s) => {
      line(s, el(334, 404, 206), 13, '#fffaf0');
      line(s, el(334, 404, 206), 6, '#4fc4c0');
      circle(s, 334, 404, 196, 7, 19, '#2f8f96');
      ribbon(s, [[430, 232], [560, 300], [570, 500], [440, 580]], 26, WIND);
      for (const [x, y, q] of [[530, 344, 11], [540, 452, 9], [250, 226, 9], [152, 480, 8], [432, 586, 9]] as const) spark(s, x, y, q, '#c8fff6');
    },
  },
  potion: {
    back: (s) => {
      halo(s, 340, 420, 170, '#cfe88a', 4);
      ribbon(s, [[186, 560], [70, 420], [300, 300], [470, 240]], 26, LIFE, .5);
    },
    over: (s) => {
      ribbon(s, [[186, 540], [250, 640], [470, 620], [524, 470]], 32, LIFE, .5);
      for (const [x, y, k] of [[196, 330, 1], [500, 430, 1.2], [232, 236, .8], [528, 360, .8], [474, 556, 1], [160, 470, .8]] as const) plus(s, x, y, k);
    },
  },

  // ───────── Attaques ordinaires, là où l'arme du héros ne suffit pas à montrer le coup
  shot: {
    over: (s) => {
      for (const [y, x1] of [[368, 604], [396, 590]] as const) line(s, P(`M552 ${y} L${x1} ${y + 8}`), 5, '#fffaf0');
      at(s, 700, 420, 1, .2, arrow(110, 1.1));
    },
  },
  bolt: {
    over: (s) => {
      ribbon(s, [[540, 384], [590, 372], [630, 440], [690, 446]], 30, ['#ffffff', '#7ccfc4', '#22685e'], .75);
      ribbon(s, [[552, 384], [596, 378], [634, 436], [684, 446]], 10, CORE, .75);
    },
  },
};
