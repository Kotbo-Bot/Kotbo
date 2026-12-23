// Objets, poissons et coffre : posés sur l'étagère de l'échoppe et du sac. Base à 0,0, environ 130 de haut.
import { el, f, line, P, rr, sh, type Sheet as S } from './ink.ts';

type Tone = string[];
type Draw = (c: S) => void;
const STEEL = ['#ffffff', '#c3ccd8', '#66718a'],
  GOLD = ['#ffe9a0', '#dca63a', '#8a5a1c'],
  WOOD = ['#d2a470', '#936842', '#4a301e'],
  LEATHER = ['#c4946a', '#87603f', '#42291b'],
  RED = ['#f08a68', '#c2402f', '#64201c'],
  BLUE = ['#9fc0ee', '#3f6cb4', '#1c3364'],
  VIOLET = ['#c4a4ec', '#7450a8', '#35204f'],
  GREEN = ['#c2d882', '#6f9446', '#334f28'],
  TEAL = ['#d4fff8', '#55c2be', '#1f6a78'],
  PAGE = ['#fffaf0', '#f0dfb8', '#a8895c'],
  BONE = ['#fffbea', '#e6d8b4', '#94805a'],
  STONE = ['#d4ccc2', '#948b86', '#4a4446'],
  DARK = ['#8a8da2', '#474a60', '#1c1d2c'],
  INK = '#2a1a1c';

const lines = (c: S, ds: string[], w = 1.7) => ds.forEach((d) => line(c, P(d), w));
const lean = (c: S, a: number, draw: () => void, x = 0) => {
  c.save();
  c.translate(x, -66);
  c.rotate(a);
  c.translate(0, 66);
  draw();
  c.restore();
};
const shine = (c: S, x: number, y: number, a: number, b: number, r = -.5) => f(c, el(x, y, a, b, r), '#fffdf4');

const sword = (len: number, tone: Tone = STEEL): Draw => (c) =>
  lean(c, .5, () => {
    const t = -34 - len;
    sh(c, P(`M-9 -34 L-10 ${t + 16} L0 ${t} L10 ${t + 16} L9 -34Z`), tone, 5);
    line(c, P(`M0 -38 L0 ${t + 20}`), 1.6);
    sh(c, P('M-27 -42 Q0 -30 27 -42 L25 -30 Q0 -20 -25 -30Z'), GOLD, 3);
    sh(c, rr(-5, -30, 10, 24, 3), LEATHER, 2);
    sh(c, el(0, -3, 7), GOLD, 2);
  });
const hafted = (head: (c: S) => void): Draw => (c) =>
  lean(c, .42, () => {
    sh(c, rr(-5, -120, 10, 124, 4), WOOD, 3);
    lines(c, ['M-5 -26 L5 -20', 'M-5 -16 L5 -10', 'M-5 -36 L5 -30']);
    head(c);
  });
const axe = hafted((c) => {
  for (const k of [-1, 1]) sh(c, P(`M${k * 4} -112 C${k * 22} -112 ${k * 34} -128 ${k * 38} -138 C${k * 54} -112 ${k * 52} -84 ${k * 36} -64 C${k * 30} -78 ${k * 20} -86 ${k * 4} -86Z`), STEEL, 5);
  sh(c, rr(-8, -118, 16, 38, 4), GOLD, 3);
});
const hammer = hafted((c) => {
  sh(c, rr(-40, -136, 80, 42, 6), STEEL, 7);
  lines(c, ['M-28 -136 L-28 -94', 'M28 -136 L28 -94']);
  sh(c, rr(-10, -142, 20, 54, 4), GOLD, 3);
});
const spear = hafted((c) => {
  sh(c, P('M0 -156 L15 -122 L6 -102 L-6 -102 L-15 -122Z'), STEEL, 5);
  line(c, P('M0 -150 L0 -106'), 1.5);
  sh(c, rr(-8, -106, 16, 12, 3), RED, 2);
});
const scythe = hafted((c) => {
  sh(c, P('M4 -122 C-32 -146 -70 -134 -84 -94 C-60 -112 -30 -112 4 -104Z'), STEEL, 5);
  sh(c, rr(-8, -126, 16, 28, 4), GOLD, 3);
});
const staff = hafted((c) => {
  sh(c, P('M-5 -112 C-28 -118 -30 -144 -16 -156 C-18 -140 -8 -130 0 -128 C8 -130 18 -140 16 -156 C30 -144 28 -118 5 -112Z'), WOOD, 4);
  sh(c, el(0, -142, 13), TEAL, 4);
  shine(c, -4, -147, 3.6, 2.4);
});
const bow: Draw = (c) =>
  lean(c, .22, () => {
    line(c, P('M-22 -136 L-22 -4'), 1.7);
    sh(c, P('M-22 -138 C20 -116 34 -92 30 -70 C34 -48 20 -24 -22 -2 C8 -30 18 -50 17 -70 C18 -90 8 -112 -22 -138Z'), WOOD, 5);
    sh(c, P('M16 -84 L33 -82 L33 -58 L16 -56Z'), LEATHER, 2);
    line(c, P('M-34 -70 L42 -70'), 2.6);
    sh(c, P('M40 -79 L58 -70 L40 -61 L45 -70Z'), STEEL, 2);
    sh(c, P('M-38 -70 L-30 -80 L-14 -80 L-20 -70 L-14 -60 L-30 -60Z'), RED, 2);
  });
const book = (tone: Tone): Draw => (c) => {
  sh(c, P('M-40 -110 L36 -118 L46 -8 L-30 0Z'), PAGE, 5);
  sh(c, P('M-48 -106 L30 -114 L38 -4 L-40 4Z'), tone, 9);
  lines(c, ['M-34 -107 L-26 2', 'M36 -14 L44 -14'], 2.2);
  sh(c, P('M2 -84 L9 -66 L27 -64 L13 -52 L17 -34 L3 -44 L-11 -32 L-8 -51 L-22 -61 L-4 -65Z'), GOLD, 3);
};

const armor = (tone: Tone, trim: Tone): Draw => (c) => {
  for (const k of [-1, 1]) sh(c, P(`M${k * 26} -122 C${k * 56} -124 ${k * 68} -98 ${k * 62} -74 L${k * 38} -82Z`), tone, 6);
  sh(c, P('M-34 -124 Q0 -98 34 -124 C48 -92 40 -50 46 -4 Q0 12 -46 -4 C-40 -50 -48 -92 -34 -124Z'), tone, 11);
  lines(c, ['M0 -110 L0 -44', 'M-34 -86 Q-16 -68 0 -84 Q16 -68 34 -86']);
  sh(c, P('M-43 -44 Q0 -32 43 -44 L45 -28 Q0 -16 -45 -28Z'), trim, 3);
};
const robe: Draw = (c) => {
  for (const k of [-1, 1]) sh(c, P(`M${k * 22} -124 C${k * 48} -118 ${k * 66} -84 ${k * 72} -50 L${k * 42} -44 L${k * 28} -84Z`), VIOLET, 6);
  sh(c, P('M-28 -126 Q0 -112 28 -126 C36 -84 44 -40 58 -2 Q0 12 -58 -2 C-44 -40 -36 -84 -28 -126Z'), VIOLET, 10);
  sh(c, P('M-8 -118 L8 -118 L14 2 L-14 2Z'), GOLD, 3);
  lines(c, ['M-24 -60 L-36 -4', 'M24 -60 L36 -4']);
};
const cape: Draw = (c) => {
  sh(c, P('M-26 -128 Q0 -110 26 -128 C50 -96 50 -50 66 -4 C44 -12 34 4 16 -2 C-2 8 -22 4 -34 -4 C-46 4 -58 -6 -66 0 C-50 -50 -52 -96 -26 -128Z'), DARK, 11);
  lines(c, ['M-20 -104 C-24 -66 -34 -34 -40 -12', 'M4 -104 L6 -10', 'M24 -104 C28 -66 36 -34 44 -14']);
  sh(c, el(0, -118, 9), GOLD, 3);
};
const boots: Draw = (c) => {
  for (const x of [-38, 14]) {
    sh(c, P(`M${x - 4} -92 L${x + 32} -92 L${x + 30} -34 C${x + 44} -28 ${x + 52} -18 ${x + 52} 0 L${x - 8} 0Z`), LEATHER, 7);
    sh(c, P(`M${x - 8} -98 L${x + 36} -98 L${x + 34} -80 L${x - 6} -80Z`), PAGE, 3);
    lines(c, [`M${x + 6} -60 L${x + 26} -56`, `M${x + 6} -46 L${x + 26} -42`]);
  }
};
const gloves: Draw = (c) => {
  for (const [x, k] of [[-34, 1], [34, -1]]) {
    c.save();
    c.translate(x, 0);
    c.scale(k, 1);
    sh(c, P('M-26 0 L-28 -44 C-32 -62 -28 -98 -20 -100 C-14 -100 -14 -84 -12 -78 C-12 -98 -8 -112 -1 -112 C6 -112 6 -92 6 -80 C10 -98 16 -102 20 -98 C26 -90 20 -64 20 -44 L22 0Z'), STEEL, 6);
    sh(c, P('M-30 -4 L-30 -30 L26 -30 L26 -4Z'), LEATHER, 4);
    c.restore();
  }
};
const belt: Draw = (c) => {
  sh(c, P('M-66 -56 Q0 -26 66 -56 L68 -26 Q0 6 -68 -26Z'), LEATHER, 6);
  for (const x of [-48, -32, 32, 48]) sh(c, el(x, -34 + Math.abs(x) * -.12, 4.4), GOLD, 1);
  sh(c, rr(-18, -48, 36, 38, 6), GOLD, 4);
  f(c, rr(-8, -39, 16, 20, 3), INK);
};
const ring = (gem: Tone): Draw => (c) => {
  sh(c, el(0, -38, 38, 37), GOLD, 6);
  f(c, el(0, -36, 25, 24), '#e2c88f');
  line(c, el(0, -36, 25, 24), 2);
  sh(c, P('M-22 -92 L-12 -110 L12 -110 L22 -92 L0 -66Z'), gem, 5);
  lines(c, ['M-22 -92 L22 -92', 'M-8 -92 L0 -68 L8 -92'], 1.4);
};
const amulet = (gem: Tone): Draw => (c) => {
  line(c, P('M-34 -128 C-46 -84 -24 -62 0 -56 C24 -62 46 -84 34 -128'), 6);
  line(c, P('M-34 -128 C-46 -84 -24 -62 0 -56 C24 -62 46 -84 34 -128'), 2.8, '#f3c44e');
  sh(c, el(0, -30, 30), GOLD, 5);
  sh(c, el(0, -30, 18), gem, 5);
  shine(c, -6, -37, 5, 3);
};
const crown: Draw = (c) => {
  sh(c, P('M-54 -8 L-62 -84 L-30 -48 L0 -104 L30 -48 L62 -84 L54 -8 Q0 8 -54 -8Z'), GOLD, 8);
  sh(c, P('M-56 -30 Q0 -14 56 -30 L54 -8 Q0 8 -54 -8Z'), GOLD, 3);
  for (const [x, t] of [[-32, RED], [0, BLUE], [32, RED]] as const) sh(c, el(x, -14, 7), t, 2);
  for (const [x, y] of [[-62, -88], [0, -108], [62, -88]]) sh(c, el(x, y, 7), PAGE, 2);
};
const potion = (liquid: Tone): Draw => (c) => {
  sh(c, P('M-14 -118 L14 -118 L14 -84 C38 -72 50 -52 46 -30 C42 -8 24 0 0 0 C-24 0 -42 -8 -46 -30 C-50 -52 -38 -72 -14 -84Z'), ['#ffffff', '#dfeae6', '#8fa6a4'], 6);
  sh(c, P('M-43 -48 Q-20 -56 0 -48 T43 -50 C48 -22 34 -4 0 -4 C-34 -4 -48 -22 -43 -48Z'), liquid, 7);
  for (const [x, y, q] of [[-14, -28, 4], [10, -20, 5], [18, -36, 3]]) line(c, el(x, y, q), 1.4);
  sh(c, P('M-18 -122 L18 -122 L16 -108 L-16 -108Z'), GOLD, 2);
  sh(c, P('M-12 -138 L12 -138 L10 -120 L-10 -120Z'), WOOD, 3);
  shine(c, -28, -58, 4, 10, .5);
};
const scroll: Draw = (c) => {
  sh(c, P('M-38 -108 L40 -108 L36 -18 L-42 -18Z'), PAGE, 6);
  for (let i = 0; i < 5; i++) line(c, P(`M-24 -${88 - i * 14} q14 -4 24 0 t${20 - i % 2 * 8} 0`), 1.8);
  for (const y of [-114, -14]) {
    sh(c, rr(-50, y - 10, 102, 20, 9), PAGE, 4);
    for (const x of [-56, 50]) sh(c, el(x + 2, y, 7, 9), WOOD, 2);
  }
  sh(c, el(14, -32, 12), RED, 3);
};
const gem = (tone: Tone): Draw => (c) => {
  sh(c, P('M-46 -62 L-24 -98 L26 -98 L48 -62 L0 0Z'), tone, 8);
  lines(c, ['M-46 -62 L48 -62', 'M-24 -98 L-14 -62 L0 0 L16 -62 L26 -98', 'M0 -98 L-14 -62 M0 -98 L16 -62']);
  shine(c, -26, -76, 4, 8, .5);
};
const ingots: Draw = (c) => {
  for (const [x, y] of [[-34, 0], [34, 0], [0, -34]]) {
    sh(c, P(`M${x - 34} ${y} L${x - 22} ${y - 32} L${x + 22} ${y - 32} L${x + 34} ${y}Z`), STEEL, 5);
    line(c, P(`M${x - 18} ${y - 24} L${x + 18} ${y - 24}`), 1.5);
  }
};
const ore: Draw = (c) => {
  sh(c, P('M-54 0 L-62 -34 L-34 -70 L4 -84 L42 -62 L60 -26 L48 0Z'), STONE, 9);
  lines(c, ['M-34 -70 L-16 -38 L-42 -10', 'M4 -84 L10 -46 L-16 -38', 'M10 -46 L42 -22 L48 0']);
  for (const [x, y] of [[-28, -26], [22, -58], [22, -16]]) sh(c, P(`M${x - 9} ${y} L${x} ${y - 11} L${x + 9} ${y} L${x} ${y + 9}Z`), GOLD, 2);
};
const logs: Draw = (c) => {
  for (const [x, y] of [[-30, -22], [30, -22], [0, -64]]) {
    sh(c, P(`M${x - 8} ${y - 22} L${x + 32} ${y - 34} L${x + 40} ${y + 6} L${x + 8} ${y + 22}Z`), WOOD, 5);
    sh(c, el(x - 4, y, 23, 22), ['#f3d9a8', '#cfa46c', '#7c5634'], 4);
    line(c, el(x - 4, y, 14, 13), 1.4);
    line(c, el(x - 4, y, 6, 6), 1.4);
  }
};
const herbs: Draw = (c) => {
  for (const [a, l] of [[-.6, 100], [-.28, 124], [.05, 132], [.36, 118], [.68, 94]]) {
    c.save();
    c.translate(0, -14);
    c.rotate(a);
    line(c, P(`M0 0 L0 ${-l + 14}`), 2.4);
    for (let y = 34; y < l; y += 20) for (const k of [-1, 1]) sh(c, P(`M0 ${-y} C${k * 10} ${-y - 14} ${k * 24} ${-y - 12} ${k * 26} ${-y - 16} C${k * 22} ${-y + 2} ${k * 8} ${-y + 4} 0 ${-y}Z`), GREEN, 2);
    c.restore();
  }
  sh(c, rr(-16, -32, 32, 14, 4), RED, 2);
};
const hide: Draw = (c) => {
  sh(c, P('M-30 -112 L-14 -92 L14 -92 L30 -112 L42 -98 L36 -74 C44 -56 46 -40 44 -28 L60 -8 L44 2 L22 -10 L0 4 L-22 -10 L-44 2 L-60 -8 L-44 -28 C-46 -40 -44 -56 -36 -74 L-42 -98Z'), LEATHER, 9);
  sh(c, P('M-22 -76 C-6 -84 10 -82 22 -74 C30 -54 28 -36 18 -24 C4 -18 -10 -18 -20 -26 C-28 -40 -28 -58 -22 -76Z'), ['#f0d4a8', '#c89c6c', '#7a5636'], 5);
};
const fangs: Draw = (c) => {
  for (const [x, h, a] of [[-32, 84, -.24], [4, 116, 0], [36, 74, .26]]) {
    c.save();
    c.translate(x, 0);
    c.rotate(a);
    sh(c, P(`M-15 0 C-18 ${-h * .5} -6 ${-h * .85} 8 ${-h} C14 ${-h * .6} 18 ${-h * .3} 15 0 Q0 8 -15 0Z`), BONE, 5);
    line(c, P(`M-13 -14 Q0 -6 15 -14`), 1.5);
    c.restore();
  }
};
const orb = (tone: Tone): Draw => (c) => {
  sh(c, P('M-36 0 L-24 -24 L24 -24 L36 0Z'), GOLD, 4);
  sh(c, el(0, -64, 46), tone, 11);
  lines(c, ['M-20 -54 C-8 -76 14 -78 20 -58 C22 -44 2 -40 0 -54'], 2);
  shine(c, -18, -84, 10, 6);
};
const feather: Draw = (c) =>
  lean(c, .4, () => {
    sh(c, P('M-3 0 C-34 -34 -30 -92 6 -136 C34 -96 32 -40 3 0Z'), RED, 7);
    line(c, P('M0 10 C-2 -50 0 -90 6 -130'), 2.6);
    lines(c, ['M0 -40 L-20 -56', 'M0 -40 L20 -56', 'M1 -64 L-20 -82', 'M1 -64 L22 -82', 'M3 -90 L-10 -106', 'M3 -90 L20 -104']);
  });
const pouch: Draw = (c) => {
  sh(c, P('M-22 -92 C-60 -66 -62 -4 -30 0 L30 0 C62 -4 60 -66 22 -92Z'), LEATHER, 10);
  sh(c, P('M-26 -92 C-36 -108 -30 -118 -20 -112 C-12 -124 0 -116 2 -110 C10 -122 22 -118 22 -108 C34 -112 34 -98 26 -92Z'), LEATHER, 4);
  sh(c, rr(-28, -98, 56, 12, 5), GOLD, 2);
  sh(c, el(0, -44, 17), GOLD, 3);
  line(c, P('M-6 -44 L6 -44 M0 -52 L0 -36'), 2);
};
const ticket: Draw = (c) =>
  lean(c, -.2, () => {
    sh(c, P('M-60 -88 L60 -88 L60 -66 Q48 -56 60 -46 L60 -24 L-60 -24 L-60 -46 Q-48 -56 -60 -66Z'), PAGE, 6);
    lines(c, ['M30 -86 L30 -26', 'M-44 -68 L14 -68', 'M-44 -46 L4 -46'], 2);
    sh(c, el(-14, -56, 12), RED, 3);
  });

const key: Draw = (c) =>
  lean(c, .5, () => {
    sh(c, P('M-6 -84 L6 -84 L6 0 L-6 0Z'), GOLD, 3);
    sh(c, P('M6 -30 L26 -30 L26 -4 L18 -4 L18 -14 L6 -14Z'), GOLD, 2);
    sh(c, el(0, -106, 26), GOLD, 5);
    f(c, el(0, -106, 13), '#e2c88f');
    line(c, el(0, -106, 13), 1.8);
  });

export const ITEMS: Record<string, Draw> = {
  sword: sword(104), dagger: sword(54), katana: sword(118, BLUE), axe, hammer, spear, scythe, bow, staff,
  tome: book(VIOLET), book: book(RED),
  plate: armor(STEEL, GOLD), leather: armor(LEATHER, STEEL), robe, cape,
  boots, gloves, belt, crown, 'ring-red': ring(RED), 'ring-blue': ring(BLUE), 'ring-green': ring(GREEN), 'ring': ring(PAGE),
  amulet: amulet(GOLD), 'amulet-blue': amulet(TEAL), 'amulet-dark': amulet(VIOLET),
  'potion-red': potion(RED), 'potion-blue': potion(BLUE), 'potion-green': potion(GREEN), 'potion-gold': potion(GOLD),
  scroll, 'gem-blue': gem(BLUE), 'gem-red': gem(RED), 'gem-dark': gem(DARK), ingots, ore, logs, herbs, hide, fangs,
  orb: orb(VIOLET), 'orb-fire': orb(['#fff0a0', '#f39a34', '#b8341c']), feather, pouch, ticket, key,
};

// ── Poissons ────────────────────────────────────────────────────────────────
// Tournés vers la gauche, centrés sur 0,0, environ 190 de long.

const swim = (tone: Tone, d: string, tail: string, fins: string[], eye: [number, number], marks: string[]): Draw => (c) => {
  sh(c, P(tail), tone, 5);
  for (const fin of fins) sh(c, P(fin), tone, 3);
  sh(c, P(d), tone, 9);
  lines(c, marks);
  f(c, el(eye[0], eye[1], 7), '#fffdf0');
  line(c, el(eye[0], eye[1], 7), 1.6);
  f(c, el(eye[0] - 1.5, eye[1], 3.4), INK);
};
const SILVER = ['#ffffff', '#b8ccd4', '#5c7888'], CORAL = ['#ffd0a8', '#e8845a', '#9c3c2c'], OLIVE = ['#e4dfa0', '#a39a52', '#575026'], SEA = ['#c8f0e4', '#5aa6a0', '#225460'];
const fork = 'M62 0 L100 -34 C92 -12 92 12 100 34Z';
export const FISH: Record<string, Draw> = {
  small: swim(SILVER, 'M-92 2 C-60 -24 20 -28 70 0 C20 28 -60 24 -92 2Z', fork, ['M-6 -20 L22 -42 L30 -16Z'], [-68, -4], ['M-48 -16 Q-40 0 -48 14', 'M-30 -2 L56 0', 'M-10 -12 q6 6 0 12', 'M14 -12 q6 6 0 12', 'M36 -8 q5 5 0 9']),
  trout: swim(OLIVE, 'M-94 4 C-70 -34 26 -38 72 0 C30 36 -66 34 -94 4Z', fork, ['M-22 -28 L8 -52 L26 -24Z', 'M-10 28 L12 46 L22 24Z'], [-66, -6], ['M-44 -24 Q-34 0 -44 22', ...[[-20, -12], [0, 4], [18, -14], [36, 2], [-6, 16], [22, 14], [52, -4]].map(([x, y]) => `M${x} ${y} q4 -5 8 0 q-4 5 -8 0`)]),
  striped: swim(GREEN, 'M-88 6 C-66 -46 16 -50 70 -2 C34 40 -56 40 -88 6Z', fork, ['M-40 -34 L-30 -62 L-14 -44 L0 -64 L12 -42 L30 -54 L34 -28Z', 'M-14 32 L8 52 L18 28Z'], [-60, -6], ['M-38 -30 Q-28 0 -38 28', 'M-16 -36 L-12 14', 'M8 -34 L12 14', 'M30 -26 L32 10']),
  salmon: swim(CORAL, 'M-96 -2 C-60 -34 30 -36 74 0 C30 34 -50 34 -80 14 L-92 14 L-84 4Z', fork, ['M-14 -28 L12 -50 L26 -26Z', 'M-20 26 L-4 46 L12 26Z', 'M44 -14 L58 -26 L62 -8Z'], [-66, -8], ['M-46 -24 Q-36 0 -46 22', 'M-22 -8 q8 6 0 14', 'M0 -10 q8 6 0 14', 'M22 -8 q8 6 0 14', 'M42 -4 q6 4 0 9']),
  swordfish: swim(BLUE, 'M-112 -2 L-62 -10 C-30 -34 34 -28 74 0 C34 24 -30 28 -62 8Z', 'M62 0 L98 -46 C88 -14 88 14 98 46Z', ['M-30 -20 C-20 -62 6 -56 26 -20Z', 'M-14 20 L6 48 L16 18Z'], [-50, -4], ['M-34 -18 Q-26 0 -34 16', 'M-20 4 L60 2']),
  moon: swim(SILVER, 'M-62 0 C-62 -52 -14 -64 22 -50 C56 -36 62 36 22 50 C-14 64 -62 52 -62 0Z', 'M44 -34 C74 -20 74 20 44 34Z', ['M8 -50 L30 -70 L38 -40Z', 'M8 50 L30 70 L38 40Z'], [-38, -12], ['M-62 4 L-46 6', 'M-14 -18 q10 16 0 34', 'M12 -24 q6 4 10 0', 'M16 14 q6 4 10 0', 'M-8 34 q6 4 10 0']),
  shark: swim(DARK, 'M-100 4 C-70 -28 30 -34 74 0 C30 22 -40 24 -72 18 L-86 14Z', 'M62 0 L102 -46 C90 -16 88 4 96 26Z', ['M-20 -26 L10 -60 L22 -24Z', 'M-24 18 L-2 48 L10 18Z'], [-64, -8], ['M-94 8 L-62 6', 'M-42 -12 L-46 8', 'M-34 -12 L-38 10', 'M-26 -12 L-30 10', 'M-88 7 l4 8 l5 -8 l5 8 l5 -8 l5 7']),
  ancient: swim(SEA, 'M-88 6 C-74 -40 20 -44 66 -8 L66 12 C24 42 -66 38 -88 6Z', 'M58 -14 C86 -40 104 -20 102 0 C104 20 86 40 58 16Z', ['M-30 -32 C-26 -62 0 -58 -2 -34Z', 'M22 -28 C30 -54 52 -46 48 -18Z', 'M-34 28 C-30 54 -8 52 -10 32Z', 'M20 28 C26 50 46 44 44 20Z'], [-62, -6], ['M-42 -28 Q-32 0 -42 26', ...[-22, 0, 22, 42].flatMap((x) => [`M${x} -14 q8 7 0 14`, `M${x + 8} 4 q8 7 0 14`])]),
  golden: swim(GOLD, 'M-76 4 C-60 -44 14 -46 48 -4 C14 42 -54 42 -76 4Z', 'M38 -4 C74 -60 104 -46 96 -10 C106 6 98 48 40 4Z', ['M-38 -32 C-26 -66 18 -60 26 -26Z', 'M-22 32 C-14 56 8 54 10 28Z'], [-52, -8], ['M-32 -28 Q-22 0 -32 26', 'M-14 -14 q8 7 0 14', 'M-6 4 q8 7 0 14', 'M8 -12 q8 7 0 14', 'M50 -10 C66 -22 80 -26 90 -24', 'M50 0 C66 6 78 10 88 18']),
  whale: swim(SEA, 'M-96 0 C-96 -48 -10 -52 40 -22 C60 -8 72 -14 78 -26 L86 -8 C74 34 20 42 -30 40 C-72 38 -96 28 -96 0Z', 'M70 -14 C62 -40 74 -52 86 -56 C86 -40 92 -36 108 -40 C108 -20 96 -8 80 -6Z', ['M-20 34 L2 62 L16 34Z'], [-66, -4], ['M-94 10 C-70 22 -50 18 -34 8', 'M-70 26 L-10 34', 'M-50 -36 C-52 -58 -66 -62 -72 -54 M-50 -36 C-50 -58 -36 -64 -30 -54']),
  squid: (c) => {
    for (const [y, d] of [[-20, -18], [-8, 6], [6, -8], [18, 16]]) line(c, P(`M10 ${y} C50 ${y + d} 70 ${y - d} 104 ${y + d * .6}`), 9);
    for (const [y, d] of [[-20, -18], [-8, 6], [6, -8], [18, 16]]) line(c, P(`M10 ${y} C50 ${y + d} 70 ${y - d} 104 ${y + d * .6}`), 5, '#b0567a');
    const T = ['#ffc8dc', '#c0648c', '#642a4c'];
    sh(c, P('M-60 -24 L-92 -48 L-84 -4 L-92 44 L-60 22Z'), T, 5);
    sh(c, P('M-100 0 C-70 -44 20 -44 28 0 C20 44 -70 44 -100 0Z'), T, 9);
    for (const y of [-14, 12]) {
      f(c, el(8, y, 9), '#fffdf0');
      line(c, el(8, y, 9), 1.6);
      f(c, el(10, y, 4), INK);
    }
    lines(c, ['M-60 -16 q8 6 14 0', 'M-44 10 q8 6 14 0', 'M-30 -18 q8 6 12 0']);
  },
};

// ── Coffre ──────────────────────────────────────────────────────────────────

/** Coffre ouvert, d'où la lumière sort. Base à 0,0, environ 300 de large. */
export function chest(c: S) {
  for (let i = 0; i < 11; i++) {
    const a = -2.75 + i * .236, r = i % 2 ? 240 : 290;
    const ray = P(`M${Math.cos(a) * 60} ${-130 + Math.sin(a) * 30} L${Math.cos(a - .055) * r} ${-130 + Math.sin(a - .055) * r} L${Math.cos(a + .055) * r} ${-130 + Math.sin(a + .055) * r}Z`);
    f(c, ray, i % 2 ? '#f0b844' : '#ffdf80');
    line(c, ray, 1.8);
  }
  sh(c, P('M-150 -126 L-164 -196 C-150 -246 150 -246 164 -196 L150 -126Z'), WOOD, 14);
  sh(c, P('M-136 -130 L-146 -186 C-130 -222 130 -222 146 -186 L136 -130Z'), ['#6a4430', '#3c2418', '#1c100c'], 6);
  for (const [x, y, r] of [[-104, -126, 24], [-60, -138, 28], [-10, -146, 32], [44, -140, 28], [96, -128, 25], [-34, -124, 26], [20, -122, 26], [70, -120, 22]]) {
    sh(c, el(x, y, r, r * .7), GOLD, 4);
    line(c, el(x, y, r * .62, r * .42), 1.3);
  }
  for (const [x, t] of [[-82, RED], [62, BLUE], [4, GREEN]] as const) {
    c.save();
    c.translate(x, -120);
    c.scale(.42);
    gem(t)(c);
    c.restore();
  }
  sh(c, P('M-154 -118 L154 -118 L146 0 L-146 0Z'), WOOD, 14);
  for (const y of [-80, -40]) line(c, P(`M-150 ${y} L150 ${y}`), 2);
  for (const x of [-146, -14, 118]) sh(c, P(`M${x} -120 L${x + 28} -120 L${x + 26} 2 L${x + 2} 2Z`), GOLD, 4);
  sh(c, rr(-24, -98, 48, 52, 6), GOLD, 5);
  f(c, el(0, -78, 7), INK);
  f(c, P('M-4 -76 L4 -76 L7 -56 L-7 -56Z'), INK);
}
