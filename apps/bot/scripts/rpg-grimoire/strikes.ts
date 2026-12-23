// Ce que chaque famille de créatures inflige au héros. L'attaque arrive de la droite et tombe sur son torse, vers 350,440 :
// elle passe sous le chiffre des dégâts, et laisse voir qui la reçoit.
import { GRN, halo, leaf } from './decor.ts';
import { cut, el, INK, line, P, RED, rng, sh, type Sheet, wash } from './ink.ts';
import { at, blast, BLOOD, burst, crack, type Draw, drop, FIRE, flame, ribbon, shard, spark, type Tone } from './skills.ts';

const CORE = ['#ffffff', '#fff3c0', '#f3b444'];
const STEEL = ['#ffffff', '#c3ccd8', '#66718a'], ROCK = ['#c8b8a4', '#857466', '#3c3230'], VIOLET = ['#c8a2e4', '#6a3c96', '#2a1244'], ICE = ['#ffffff', '#a9dcf0', '#3f7fa8'];
const VENOM = ['#e2f59a', '#86bd3a', '#35601a'], WATER = ['#d8f6f8', '#56aebe', '#1d5872'], BONE = ['#ffffff', '#f1e6cc', '#a8946c'], BARK = ['#b98a60', '#6f7a3c', '#33401c'], FEATHER = ['#8a88a0', '#4a4860', '#1c1a2c'];
const SPORE = ['#f6e8b8', '#c9b06a', '#7a6430'];

const claws: Draw = (s) => {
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

/** Trait blanc cerné d'encre : un fil, une piste. */
const thread = (s: Sheet, d: string, w = 4): void => {
  line(s, P(d), w + 4, '#3b2a24');
  line(s, P(d), w, '#fffaf0');
};
/** Mâchoire refermée sur le héros. `side` : 1 en bas, -1 en haut. */
const jaw = (s: Sheet, side: 1 | -1): void => {
  const y = 446 + side * 104;
  ribbon(s, [[238, y - side * 26], [290, y + side * 20], [420, y + side * 20], [474, y - side * 26]], 40, BLOOD);
  for (const [x, l] of [[272, 52], [306, 34], [338, 36], [370, 36], [404, 34], [440, 52]] as const) sh(s, P(`M${x - 13} ${y} Q${x} ${y + side * 10} ${x + 13} ${y} L${x + (x < 356 ? 5 : -5)} ${y - side * l}Z`), BONE, 4);
};
const wisp = (s: Sheet, x: number, y: number, k: number, a: number): void =>
  at(s, x, y, k, a, () => {
    ribbon(s, [[0, 0], [50, -26], [84, 22], [138, -6]], 46, VIOLET, .2);
    sh(s, P('M-28 -4 C-28 -34 22 -36 26 -6 C28 10 16 14 12 24 L-10 26 C-14 14 -28 14 -28 -4Z'), ['#f0e4ff', '#b99adc', '#5a3a86'], 6);
    for (const u of [-13, 7]) sh(s, el(u, -4, 6.5, 8), ['#3a1c54', '#1e0c30', '#0c0416'], 2);
    line(s, P('M-7 17 L-7 24 M1 17 L1 24'), 2);
  });
const plume = (s: Sheet, x: number, y: number, k: number, a: number): void =>
  at(s, x, y, k, a, () => {
    sh(s, P('M-66 0 C-44 -24 0 -30 34 -20 L22 -9 L48 -12 L40 -3 L84 -3 L84 3 L40 3 L46 15 L24 9 L28 23 C-4 30 -44 22 -66 0Z'), FEATHER, 8);
    line(s, P('M-64 0 L84 0'), 5, INK);
    line(s, P('M-62 0 L84 0'), 2.4, '#e8e4f0');
    line(s, P('M-34 -3 L-18 -18 M-10 -3 L8 -20 M-34 3 L-18 17 M-10 3 L8 20 M12 -3 L24 -12 M12 3 L22 13'), 1.8, '#a9a6c0');
  });
const puff = (s: Sheet, x: number, y: number, k: number, tone: Tone): void =>
  at(s, x, y, k, 0, () => sh(s, P('M-44 18 C-66 14 -62 -16 -40 -16 C-38 -40 -4 -44 6 -26 C26 -40 52 -22 42 -4 C62 2 58 26 36 24 C22 38 -30 38 -44 18Z'), tone, 8));
const flake = (s: Sheet, x: number, y: number, R: number): void => {
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI / 3 + .2, u = Math.cos(a) * R, v = Math.sin(a) * R;
    thread(s, `M${x - u} ${y - v} L${x + u} ${y + v}`, 3);
  }
};
const icicle = (s: Sheet, x: number, h: number, lean: number): void => {
  sh(s, P(`M${x - 17} 612 L${x + lean} ${612 - h} L${x + 17} 612Z`), ICE, 6);
  line(s, P(`M${x + 2} 606 L${x + lean} ${622 - h}`), 1.8, '#ffffff');
};

/** Souffle parti de la gueule : étroit à la source, déchiré en langues à l'arrivée. */
const breath = (s: Sheet, y: number, slope: number, reach: number, tones: readonly Tone[]): void =>
  at(s, 700, y, 1, slope, () => {
    for (const [i, tone] of tones.entries()) {
      const u = (x: number) => x * reach * (1 - i * .13), v = (y: number) => y * (1 - i * .3);
      const q = (...n: number[]) => n.map((z, j) => (j % 2 ? v(z) : u(z))).join(' ');
      sh(s, P(`M${q(0, -9)} C${q(-100, -12, -170, -34, -240, -64)} Q${q(-300, -92, -378, -90)} Q${q(-334, -66, -334, -48)} Q${q(-384, -54, -430, -30)} Q${q(-384, -16, -376, 0)} Q${q(-410, 6, -438, 34)} Q${q(-384, 32, -340, 46)} Q${q(-338, 68, -368, 94)} Q${q(-290, 92, -236, 62)} C${q(-170, 34, -100, 12, 0, 9)}Z`), tone, 14 - i * 4);
    }
  });

export const STRIKES: Record<string, Draw> = {
  claws,
  bite: (s) => {
    jaw(s, -1);
    jaw(s, 1);
    for (const [x, y, k, a] of [[500, 430, .9, 1.2], [214, 452, .8, -1.2], [356, 446, 1, 0]] as const) drop(s, x, y, k, a, BLOOD);
  },
  /** Le tranchant traverse la page d'un seul geste. */
  blade: (s) => {
    ribbon(s, [[520, 300], [500, 470], [360, 560], [196, 548]], 58, STEEL, .55);
    ribbon(s, [[500, 340], [478, 470], [360, 540], [226, 540]], 20, BLOOD, .55);
    for (const [x, y, q] of [[516, 312, 10], [432, 506, 9], [258, 546, 8]] as const) spark(s, x, y, q, '#ffffff');
    for (const [x, y, k, a] of [[392, 470, .8, 2.4], [300, 488, .9, 2.8], [340, 584, .7, 3]] as const) drop(s, x, y, k, a, BLOOD);
  },
  fire: (s) => {
    breath(s, 342, -.32, 1, [BLOOD, FIRE, CORE]);
    for (const [x, y, k, a] of [[256, 560, 1.1, -.2], [312, 578, 1.3, .1], [420, 580, 1.2, .2], [286, 420, .7, -.6], [446, 398, .7, .5]] as const) at(s, x, y, k, a, () => sh(s, P(flame), FIRE, 6));
  },
  web: (s) => {
    const [x, y, R] = [350, 440, 138], spokes = 9, r = rng(4), radii = Array.from({ length: spokes }, () => R * (.86 + r() * .26));
    const point = (i: number, k: number) => `${x + Math.cos(i / spokes * 6.283) * (radii[i % spokes] ?? R) * k} ${y + Math.sin(i / spokes * 6.283) * (radii[i % spokes] ?? R) * k}`;
    thread(s, 'M712 420 C640 470 560 470 470 452', 7);
    thread(s, 'M716 440 C640 520 540 520 440 510', 5);
    for (let i = 0; i < spokes; i++) thread(s, `M${x} ${y} L${point(i, 1.12)}`, 4);
    for (const k of [.32, .62, .94]) {
      let d = `M${point(0, k)}`;
      for (let i = 0; i < spokes; i++) d += ` Q${point(i, k * .82).split(' ').map((v, n) => (Number(v) + Number(point(i + 1, k * .82).split(' ')[n])) / 2).join(' ')} ${point(i + 1, k)}`;
      thread(s, d, 4);
    }
  },
  smash: (s) => {
    crack(s, 350, 610, 1.5);
    blast(s, 392, 456, 104, 52, [ROCK, FIRE, CORE]);
    for (const [x0, y0, x1, y1] of [[560, 400, 640, 380], [566, 452, 660, 452], [556, 504, 636, 526]] as const) ribbon(s, [[x0, y0], [x0 + 20, y0 - 2], [x1 - 20, y1 + 2], [x1, y1]], 16, CORE);
    for (const [x, y, k, a] of [[268, 398, 1.3, .4], [244, 500, 1.1, 1.3], [470, 356, 1.2, 2], [492, 548, 1.5, .8], [312, 566, 1.2, 2.4], [420, 584, 1, .1]] as const) shard(s, x, y, k, a, ROCK);
  },
  frost: (s) => {
    halo(s, 350, 480, 140, '#bfe9f8', 3);
    breath(s, 412, -.12, .74, [ICE, ['#ffffff', '#e2f6fd', '#8cc4de']]);
    for (const [x, h, l] of [[222, 74, -14], [258, 128, -10], [300, 88, -4], [346, 70, 2], [396, 104, 8], [438, 150, 14], [476, 84, 16]] as const) icicle(s, x, h, l);
    for (const [x, y, R] of [[250, 392, 17], [470, 396, 20], [560, 452, 14], [336, 356, 13]] as const) flake(s, x, y, R);
  },
  shadow: (s) => {
    halo(s, 356, 440, 120, '#6a3c96', 6);
    burst(s, 360, 452, 76, VIOLET, 23, 11);
    burst(s, 360, 452, 40, ['#f0e4ff', '#b99adc', '#5a3a86'], 24, 9);
    wisp(s, 446, 398, .95, .12);
    wisp(s, 520, 480, 1.15, -.06);
    wisp(s, 418, 556, .85, -.22);
  },
  venom: (s) => {
    ribbon(s, [[708, 430], [630, 330], [480, 360], [372, 452]], 46, VENOM, .6);
    sh(s, P('M286 420 C290 372 340 380 356 392 C386 366 436 392 424 428 C452 452 424 486 412 484 C414 520 392 524 390 494 C376 498 366 500 360 498 C362 556 336 560 338 500 C322 502 314 496 308 488 C304 520 284 514 288 478 C262 464 262 432 286 420Z'), VENOM, 10);
    for (const [x, y, q] of [[318, 424, 13], [378, 440, 17], [344, 466, 8]] as const) sh(s, el(x, y, q), ['#ffffff', '#c6e67c', '#5c8c2a'], 4);
    for (const [x, y, k, a] of [[540, 414, 1.1, 1.3], [476, 440, .9, 1.4], [238, 402, .9, -1], [250, 520, 1, 0], [440, 548, 1.1, 0], [610, 420, .8, 1.2]] as const) drop(s, x, y, k, a, VENOM);
  },
  spores: (s) => {
    for (const [x, y, k] of [[620, 470, .7], [528, 506, .9], [250, 528, 1.1], [446, 440, 1], [286, 424, .8], [388, 552, 1.3]] as const) puff(s, x, y, k, SPORE);
    const r = rng(8);
    for (let i = 0; i < 26; i++) {
      const p = el(210 + r() * 420, 380 + r() * 200, 3 + r() * 5);
      cut(s, p);
      wash(s, p, i % 3 ? '#c23f30' : '#fff6dc');
      line(s, p, 1.6);
    }
  },
  sting: (s) => {
    for (const [y, x0] of [[430, 566], [456, 540], [482, 572]] as const) ribbon(s, [[x0, y], [x0 + 40, y - 2], [x0 + 80, y - 4], [x0 + 130, y - 8]], 13, CORE);
    burst(s, 372, 460, 66, VENOM, 31, 12);
    burst(s, 372, 460, 38, CORE, 32, 10);
    sh(s, P('M366 460 C420 446 470 430 520 424 C546 428 548 478 522 486 C470 484 420 474 366 460Z'), ['#5c5048', '#2c2420', '#120c0a'], 9);
    sh(s, P('M498 426 L522 424 C546 428 548 478 522 486 L502 484 C514 464 512 444 498 426Z'), ['#ffe08a', '#e0a030', '#8a5a1c'], 5);
    drop(s, 344, 474, 1, .6, VENOM);
  },
  water: (s) => {
    ribbon(s, [[716, 560], [560, 640], [470, 470], [300, 400]], 112, WATER, .42);
    ribbon(s, [[690, 548], [560, 596], [460, 450], [318, 402]], 34, ['#ffffff', '#d8f6f8', '#7cc4d0'], .42);
    ribbon(s, [[380, 420], [300, 340], [214, 400], [262, 470]], 44, WATER, .4);
    for (const [x, y, k, a] of [[226, 358, 1.2, -.6], [286, 348, .9, 0], [366, 372, 1, .5], [210, 516, 1.1, -.3], [434, 410, .9, .6], [276, 560, 1.1, 0], [560, 470, .9, .8]] as const) drop(s, x, y, k, a, WATER);
  },
  /** Les racines sortent de terre et enserrent le héros. */
  vines: (s) => {
    for (const [a, b, c, d, w] of [
      [[640, 612], [560, 480], [420, 640], [452, 420], 30],
      [[470, 614], [500, 500], [200, 540], [250, 420], 36],
      [[214, 614], [180, 520], [480, 520], [446, 372], 32],
      [[330, 614], [260, 560], [420, 480], [300, 366], 26],
    ] as const) ribbon(s, [a, b, c, d], w, BARK, .25);
    for (const [x, y, a, k] of [[452, 424, -1.2, 1.3], [250, 424, -2, 1.3], [446, 376, -1, 1.2], [302, 370, -1.8, 1.2], [398, 520, .2, 1], [262, 520, 2.8, 1], [560, 540, -.6, 1.1]] as const) leaf(s, x, y, a, k, GRN);
    for (const [x, y, a] of [[300, 506, -.4], [376, 500, .3], [430, 470, 1], [276, 470, -1.2], [496, 556, .2]] as const) at(s, x, y, 1, a, () => sh(s, P('M-6 4 L0 -17 L6 4Z'), BONE, 3));
  },
  feathers: (s) => {
    for (const [x, y, k, a] of [[300, 398, 1, .16], [386, 456, 1.2, -.02], [292, 522, 1.05, -.16], [540, 424, .95, .1], [520, 530, 1.05, -.14], [636, 482, .8, 0]] as const) plume(s, x, y, k, a);
    for (const [x, y] of [[230, 396], [312, 458], [222, 524]] as const) burst(s, x, y, 22, BLOOD, x, 8);
    for (const [y, x0] of [[450, 590], [398, 594], [542, 572]] as const) line(s, P(`M${x0} ${y} L${x0 + 62} ${y - 4}`), 5, '#fffaf0');
  },
};
