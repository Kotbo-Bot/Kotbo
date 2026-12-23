// Village de guilde : cinq bâtiments à trois paliers, et le terrain vague qui les attend.
import { el, f, line, P, rr, sh, type Sheet as S } from './ink.ts';

type Tone = string[];
const WALL = ['#fff6dc', '#ecd3a0', '#a88858'],
  STONE = ['#e4dccf', '#aca294', '#5a5250'],
  WOOD = ['#c99a68', '#8a6240', '#432c1c'],
  STRAW = ['#f6dc98', '#cfa04c', '#7c5624'],
  TILE = ['#ee8a62', '#c0482f', '#64201c'],
  SLATE = ['#a8bcd8', '#58709a', '#26345a'],
  GOLD = ['#ffe9a0', '#dca63a', '#8a5a1c'],
  RED = ['#ee7a5a', '#c23f30', '#64201c'],
  BLUE = ['#9fc0ee', '#3f6cb4', '#1c3364'],
  GREEN = ['#c2d882', '#6f9446', '#334f28'],
  DARK = '#2a1a1c';
type Level = 1 | 2 | 3;
/** Le toit dit le palier : chaume, tuile, puis ardoise faîtée d'or. */
const ROOF: Record<Level, Tone> = { 1: STRAW, 2: TILE, 3: SLATE };

const lines = (c: S, ds: string[], w = 1.6) => ds.forEach((d) => line(c, P(d), w));
function house(c: S, x: number, y: number, w: number, h: number, level: Level, wall: Tone = level === 3 ? STONE : WALL): void {
  sh(c, P(`M${x - w / 2} ${y} L${x - w / 2} ${y - h} L${x + w / 2} ${y - h} L${x + w / 2} ${y}Z`), wall, 9);
  if (wall === WALL) lines(c, [`M${x - w / 2 + 8} ${y - h} L${x - w / 2 + 8} ${y}`, `M${x + w / 2 - 8} ${y - h} L${x + w / 2 - 8} ${y}`, `M${x - w / 2} ${y - h * .55} L${x + w / 2} ${y - h * .55}`, `M${x - w / 2 + 8} ${y - h * .55} L${x - w * .18} ${y - h}`, `M${x + w / 2 - 8} ${y - h * .55} L${x + w * .18} ${y - h}`], 4);
  else for (let i = 0; i < 4; i++) for (const k of [0, 1, 2]) line(c, P(`M${x - w / 2 + (k + (i % 2) * .4) * w / 3.4 + 6} ${y - h * (.14 + i * .23)} l${w * .18} 0`), 1.5);
  const r = h * .62 + w * .2;
  sh(c, P(`M${x - w / 2 - 15} ${y - h + 6} L${x - w * .3} ${y - h - r} L${x + w * .3} ${y - h - r} L${x + w / 2 + 15} ${y - h + 6}Z`), ROOF[level], 10);
  for (let i = 1; i < 4; i++) {
    const half = w / 2 + 15 - (w * .2 + 15) * i / 4;
    line(c, P(`M${x - half} ${y - h + 6 - (r + 6) * i / 4} L${x + half} ${y - h + 6 - (r + 6) * i / 4}`), 1.5);
  }
  if (level === 3) for (const k of [-1, 0, 1]) sh(c, P(`M${x + k * w * .26 - 5} ${y - h - r} L${x + k * w * .26} ${y - h - r - 20} L${x + k * w * .26 + 5} ${y - h - r}Z`), GOLD, 2);
}
const door = (c: S, x: number, y: number, w = 34, h = 54) => {
  sh(c, P(`M${x - w / 2} ${y} L${x - w / 2} ${y - h * .6} C${x - w / 2} ${y - h * 1.1} ${x + w / 2} ${y - h * 1.1} ${x + w / 2} ${y - h * .6} L${x + w / 2} ${y}Z`), WOOD, 5);
  lines(c, [`M${x} ${y - h * .9} L${x} ${y}`]);
  f(c, el(x + w * .28, y - h * .4, 2.6), '#f3c44e');
};
const pane = (c: S, x: number, y: number, k = 1) => {
  f(c, rr(x - 11 * k, y - 13 * k, 22 * k, 26 * k, 3), '#ffd870');
  line(c, rr(x - 11 * k, y - 13 * k, 22 * k, 26 * k, 3), 2.4);
  lines(c, [`M${x} ${y - 13 * k} L${x} ${y + 13 * k} M${x - 11 * k} ${y} L${x + 11 * k} ${y}`]);
};
const smoke = (c: S, x: number, y: number) => {
  for (const [a, b, q] of [[0, 0, 10], [10, -18, 14], [2, -40, 18]]) sh(c, el(x + a, y + b, q, q * .8), ['#ffffff', '#e4d8c4', '#a89a86'], 3);
};
const banner = (c: S, x: number, y: number, tone: Tone, h = 60) => {
  line(c, P(`M${x} ${y} L${x} ${y - h}`), 4.4);
  sh(c, P(`M${x} ${y - h} L${x + 40} ${y - h + 11} L${x} ${y - h + 24}Z`), tone, 3);
};
const barrel = (c: S, x: number, y: number) => {
  sh(c, P(`M${x - 13} ${y} C${x - 19} ${y - 14} ${x - 19} ${y - 24} ${x - 13} ${y - 38} L${x + 13} ${y - 38} C${x + 19} ${y - 24} ${x + 19} ${y - 14} ${x + 13} ${y}Z`), WOOD, 4);
  lines(c, [`M${x - 17} ${y - 28} L${x + 17} ${y - 28}`, `M${x - 17} ${y - 10} L${x + 17} ${y - 10}`], 2.6);
};
const sign = (c: S, x: number, y: number, draw: () => void) => {
  line(c, P(`M${x - 26} ${y - 26} L${x + 6} ${y - 26} M${x - 8} ${y - 26} L${x - 8} ${y - 16}`), 3);
  sh(c, rr(x - 28, y - 16, 40, 36, 5), WOOD, 4);
  draw();
};

export const plot = (c: S) => {
  sh(c, P('M-92 0 C-70 -20 70 -22 92 0 C70 12 -70 12 -92 0Z'), ['#e8cf98', '#c2a068', '#7c5e38'], 4);
  for (const x of [-78, -40, 40, 78]) sh(c, P(`M${x - 4} 0 L${x - 4} -30 L${x} -38 L${x + 4} -30 L${x + 4} 0Z`), WOOD, 2);
  lines(c, ['M-78 -20 L-40 -20 M40 -20 L78 -20'], 2.4);
  sh(c, P('M-5 2 L-5 -60 L5 -60 L5 2Z'), WOOD, 3);
  sh(c, P('M-36 -92 L36 -96 L34 -56 L-34 -52Z'), WALL, 5);
  lines(c, ['M-22 -80 L22 -83', 'M-22 -68 L12 -70']);
};

export function market(level: Level): (c: S) => void {
  return (c) => {
    if (level > 1) house(c, 12, -6, 120 + level * 16, 62 + level * 16, level);
    if (level === 3) {
      for (const x of [-26, 50]) pane(c, x, -84);
      banner(c, 84, -140, RED);
    }
    const w = 52 + level * 16;
    for (const x of [-w, w]) sh(c, rr(x - 4, -78, 8, 80, 2), WOOD, 3);
    sh(c, P(`M${-w - 8} -34 L${w + 8} -34 L${w + 2} 4 L${-w - 2} 4Z`), WOOD, 6);
    for (let i = 0; i * 26 < w * 2 - 22; i++) sh(c, el(-w + 18 + i * 26, -40, 11, 10), [RED, GOLD, GREEN][i % 3], 3);
    const n = 3 + level;
    for (let i = 0; i < n; i++) {
      const a = -w - 14 + i * (w * 2 + 28) / n, b = a + (w * 2 + 28) / n;
      sh(c, P(`M${a * .86} -112 L${b * .86} -112 L${b} -76 Q${(a + b) / 2} -60 ${a} -76Z`), i % 2 ? WALL : RED, 4);
    }
  };
}
export function forge(level: Level): (c: S) => void {
  return (c) => {
    const w = 104 + level * 16, h = 54 + level * 14;
    sh(c, P(`M${w * .2} ${-h} L${w * .2} ${-h * 2 - 34} L${w * .2 + 32} ${-h * 2 - 34} L${w * .2 + 32} ${-h}Z`), STONE, 6);
    smoke(c, w * .2 + 16, -h * 2 - 52);
    house(c, 0, 0, w, h, level, STONE);
    sh(c, P(`M-38 0 L-38 ${-h * .5} C-38 ${-h * .95} 14 ${-h * .95} 14 ${-h * .5} L14 0Z`), ['#5a3a34', '#33201f', '#170c10'], 4);
    sh(c, P('M-30 0 C-36 -24 -18 -28 -18 -44 C-8 -34 -8 -28 -4 -32 C10 -18 6 -6 4 0Z'), ['#fff0a0', '#f39a34', '#b8341c'], 4);
    sh(c, P('M30 0 L36 -16 L30 -24 L20 -28 L76 -28 L70 -18 L58 -14 L64 0Z'), ['#c0c8d6', '#747e92', '#343a4a'], 4);
    if (level > 1) barrel(c, -w / 2 - 18, 2);
    if (level === 3) banner(c, -w * .3, -h * 1.9, GOLD);
  };
}
export function tavern(level: Level): (c: S) => void {
  return (c) => {
    const w = 108 + level * 16, h = 50 + level * 24;
    house(c, 0, 0, w, h, level, WALL);
    door(c, -14, 0);
    pane(c, 30, -34);
    if (level > 1) for (const x of [-34, 4, 40]) pane(c, x, -h + 20, .72);
    sign(c, -w / 2 - 6, -52, () => {
      sh(c, rr(-w / 2 - 24, -60, 20, 22, 3), GOLD, 3);
      sh(c, P(`M${-w / 2 - 27} -62 C${-w / 2 - 25} -72 ${-w / 2 - 4} -72 ${-w / 2 - 1} -62Z`), WALL, 2);
    });
    barrel(c, w / 2 + 14, 2);
    if (level === 3) {
      barrel(c, w / 2 + 40, 4);
      banner(c, w * .22, -h * 1.8, GREEN);
    }
  };
}
export function barracks(level: Level): (c: S) => void {
  return (c) => {
    const w = 84 + level * 14, h = 58 + level * 16;
    const tower = (x: number, tw: number, th: number) => {
      sh(c, P(`M${x - tw / 2} 0 L${x - tw / 2} ${-th} L${x + tw / 2} ${-th} L${x + tw / 2} 0Z`), STONE, 8);
      let d = `M${x - tw / 2 - 6} ${-th + 8} L${x - tw / 2 - 6} ${-th - 18}`;
      for (let i = 0, u = (tw + 12) / 5; i < 5; i++) d += ` L${x - tw / 2 - 6 + i * u} ${-th - (i % 2 ? 6 : 18)} L${x - tw / 2 - 6 + (i + 1) * u} ${-th - (i % 2 ? 6 : 18)}`;
      sh(c, P(`${d} L${x + tw / 2 + 6} ${-th + 8}Z`), STONE, 5);
      f(c, P(`M${x - 5} ${-th + 48} L${x - 5} ${-th + 28} C${x - 5} ${-th + 18} ${x + 5} ${-th + 18} ${x + 5} ${-th + 28} L${x + 5} ${-th + 48}Z`), DARK);
    };
    tower(0, w, h);
    lines(c, [`M${-w * .4} ${-h * .3} l18 0`, `M${w * .2} ${-h * .4} l18 0`, `M${-w * .3} ${-h * .62} l16 0`, `M${w * .24} ${-h * .7} l14 0`]);
    if (level > 1) for (const k of [-1, 1]) tower(k * (w / 2 + 14), 40, h + 30);
    door(c, 0, 0, 40, 52);
    banner(c, 0, -h - 14, BLUE);
    if (level === 3) for (const k of [-1, 1]) {
      sh(c, P(`M${k * (w / 2 + 14) - 30} ${-h - 44} L${k * (w / 2 + 14)} ${-h - 100} L${k * (w / 2 + 14) + 30} ${-h - 44}Z`), SLATE, 7);
      banner(c, k * (w / 2 + 14), -h - 94, RED, 34);
    }
  };
}
export function vault(level: Level): (c: S) => void {
  return (c) => {
    const w = 108 + level * 18, h = 56 + level * 14, n = 2 + level;
    sh(c, rr(-w / 2 - 12, -10, w + 24, 12, 2), STONE, 4);
    sh(c, rr(-w / 2, -h, w, h - 8, 2), STONE, 8);
    sh(c, el(0, -h * .46, 21 + level * 2), level === 1 ? WOOD : GOLD, 6);
    line(c, el(0, -h * .46, 9), 2);
    for (let i = 0; i < 8; i++) line(c, P(`M${Math.cos(i * .785) * 9} ${-h * .46 + Math.sin(i * .785) * 9} L${Math.cos(i * .785) * 18} ${-h * .46 + Math.sin(i * .785) * 18}`), 2);
    for (let i = 0; i <= n; i++) {
      const x = -w / 2 + 10 + i * (w - 20) / n;
      if (Math.abs(x) > 26) sh(c, rr(x - 7, -h, 14, h - 8, 3), WALL, 4);
    }
    sh(c, P(`M${-w / 2 - 14} ${-h + 4} L0 ${-h - 34 - level * 8} L${w / 2 + 14} ${-h + 4}Z`), level === 1 ? STONE : ROOF[level], 7);
    sh(c, el(0, -h - 10 - level * 2, 10 + level), GOLD, 3);
    if (level === 3) {
      sh(c, P(`M-32 ${-h - 50} C-32 ${-h - 96} 32 ${-h - 96} 32 ${-h - 50}Z`), GOLD, 7);
      banner(c, 0, -h - 82, RED, 36);
    }
    if (level > 1) for (const [x, y] of [[w / 2 + 24, 0], [w / 2 + 40, 2], [w / 2 + 32, -10]]) sh(c, el(x, y, 12, 6), GOLD, 2);
  };
}
