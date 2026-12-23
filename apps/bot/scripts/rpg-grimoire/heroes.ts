import { grasp } from './hands.ts';
import { el, f, line, P, rr, sh, type Sheet as S, wash } from './ink.ts';
export type Tone = string[];
/** Ce que l'équipement change : l'armure et le tissu d'un côté, l'arme de l'autre. */
type Armour = { A: Tone; G: Tone; K: Tone; B: Tone; V: Tone; VD: Tone; M: Tone; MD: Tone };
type Weapon = { WB: Tone; WG: Tone; WW: Tone; WO: Tone };
/** 1 : ordinaire. 2 : rare ou épique. 3 : légendaire. */
export type Tier = 1 | 2 | 3;

const GOLD = ['#ffe9a0', '#dca63a', '#8a5a1c'];
const ARMOURS: Record<Tier, Armour> = {
  1: {
    A: ['#dcd2c4', '#9c9086', '#4e453f'],
    G: ['#d8c6a0', '#a08658', '#5c4a2c'],
    K: ['#b08a68', '#7c5a42', '#3e2b20'],
    B: ['#c2b890', '#8a7f5c', '#463e2c'],
    V: ['#bcaa86', '#8a7350', '#43361f'],
    VD: ['#a08c6c', '#6b563c', '#33271a'],
    M: ['#bab6c6', '#827c92', '#403c4c'],
    MD: ['#a29cb0', '#666076', '#302c3a'],
  },
  2: {
    A: ['#f8fbff', '#b9c3d2', '#5d6880'],
    G: GOLD,
    K: ['#ee7a5a', '#c23f30', '#64201c'],
    B: ['#7f9fd4', '#3560a8', '#1c3364'],
    V: ['#a3bb7a', '#5f8048', '#2c4527'],
    VD: ['#7f9a62', '#43633a', '#1e331f'],
    M: ['#a58ad0', '#6a4a9c', '#33204f'],
    MD: ['#8a6cb8', '#50367c', '#271640'],
  },
  3: {
    A: ['#fffbe0', '#f0c75a', '#94641e'],
    G: ['#ffffff', '#e4e8f2', '#8088a4'],
    K: ['#b98ae8', '#6d34a4', '#301452'],
    B: ['#ffffff', '#e6e0f0', '#8c84a6'],
    V: ['#a4ecd8', '#3fa08c', '#174c46'],
    VD: ['#7a9ed0', '#2f568c', '#13294c'],
    M: ['#8a9cf0', '#36449c', '#161c54'],
    MD: ['#ffe6a4', '#d69c3c', '#7e4c1a'],
  },
};
const WEAPONS: Record<Tier, Weapon> = {
  1: { WB: ['#e6ddd0', '#a89c8e', '#5c5048'], WG: ['#c4946a', '#87603f', '#42291b'], WW: ['#c09a70', '#825f40', '#41301f'], WO: ['#dce4c4', '#93a47a', '#48563c'] },
  2: { WB: ['#ffffff', '#dde5ef', '#7f8ba4'], WG: GOLD, WW: ['#e8c795', '#b98a50', '#6b4524'], WO: ['#c8fff6', '#4fc4c0', '#1f6a78'] },
  3: { WB: ['#fffbd8', '#ffc04e', '#c8501e'], WG: ['#b98ae8', '#6d34a4', '#301452'], WW: ['#fff6c8', '#f4c14e', '#9a641e'], WO: ['#ffe4ff', '#d66ee4', '#6e1e88'] },
};
export const L = ['#b98a60', '#805a3c', '#3e291b'],
  W: Tone = ['#e8c795', '#b98a50', '#6b4524'],
  SK: Tone = ['#ffe3c0', '#eab98a', '#9a6440'],
  T = ['#c8fff6', '#4fc4c0', '#1f6a78'],
  BL = ['#ffffff', '#dde5ef', '#7f8ba4'],
  DK = '#1d1320';
export let { A, G, K, B, V, VD, M, MD } = ARMOURS[2];
export let { WB, WG, WW, WO } = WEAPONS[2];
let armourTier: Tier = 2, weaponTier: Tier = 2;

/** Teintes de repérage : l'étoffe et le blason prennent des couleurs franches, pour que l'on sache où ils se voient. */
export type Tracing = { cloth: string; /** `null` laisse voir l'étoffe sous le blason. */ crest: string | null };
let tracing: Tracing | null = null;

/** Dessine une tenue avec l'armure et l'arme du palier voulu. */
export const dressed = (draw: (s: S) => void, armour: Tier, weapon: Tier, traced: { hero: string; colors: Tracing } | null = null) => (s: S) => {
  ({ A, G, K, B, V, VD, M, MD } = ARMOURS[armour]);
  ({ WB, WG, WW, WO } = WEAPONS[weapon]);
  [armourTier, weaponTier] = [armour, weapon];
  tracing = traced?.colors ?? null;
  if (traced) {
    const flat = Array<string>(3).fill(traced.colors.cloth);
    if (traced.hero === 'warrior') K = flat;
    if (traced.hero === 'ranger') VD = flat;
    if (traced.hero === 'mage') [M, MD] = [flat, flat];
  }
  draw(s);
  if (armour === 3) for (const [x, y, k] of [[-104, -330, 1], [96, -118, .8], [-128, -84, .7], [74, -388, .75]]) spark(s, x, y, k, '#f0b030');
};
/** Éclat à quatre branches, réservé au légendaire. */
const spark = (s: S, x: number, y: number, k: number, col: string) => {
  const d = P(`M${x} ${y - 20 * k} Q${x + 3 * k} ${y - 3 * k} ${x + 14 * k} ${y} Q${x + 3 * k} ${y + 3 * k} ${x} ${y + 20 * k} Q${x - 3 * k} ${y + 3 * k} ${x - 14 * k} ${y} Q${x - 3 * k} ${y - 3 * k} ${x} ${y - 20 * k}Z`);
  f(s, d, col);
  line(s, d, 1.6);
};
/** Flammèches le long d'une lame légendaire, dans le repère de l'épée. */
const blaze = (s: S, top: number, bottom: number) => {
  if (weaponTier < 3) return;
  for (let y = bottom - 14, i = 0; y > top + 24; y -= 25, i++) {
    const k = i % 2 ? 1 : -1;
    const d = P(`M${k * 9} ${y + 9} C${k * 24} ${y + 4} ${k * 20} ${y - 12} ${k * 32} ${y - 24} C${k * 14} ${y - 20} ${k * 12} ${y - 12} ${k * 8} ${y - 12}Z`);
    f(s, d, i % 3 ? '#ff9a34' : '#ffcf5a');
    line(s, d, 1.6);
  }
};
/** Ailettes d'or au heaume ou au capuchon légendaire. */
const wings = (s: S, y: number) => {
  if (armourTier < 3) return;
  for (const k of [-1, 1]) {
    for (const [a, l] of [[0, 52], [15, 40], [28, 28]]) sh(s, P(`M${k * 32} ${y + a} C${k * (36 + l * .5)} ${y + a - 12} ${k * (32 + l * .9)} ${y + a - 22} ${k * (36 + l)} ${y + a - 40} C${k * (42 + l)} ${y + a - 8} ${k * (30 + l * .6)} ${y + a + 14} ${k * 32} ${y + a + 14}Z`), GOLD, 3);
  }
};
/** Place du blason. Il n'est posé qu'à l'affichage, selon le choix du joueur. */
const crest = (s: S, x: number, y: number, k: number) => {
  s.mark('crest', x, y, k);
  if (!tracing?.crest) return;
  // À même la couleur : `f` enverrait une teinte sombre sur le calque d'encre.
  wash(s, el(x, y, 30 * k), tracing.crest);
};
const star = (s: S, x: number, y: number, k: number) => {
  s.save();
  s.translate(x, y);
  s.scale(k);
  sh(s, P('M0 -26 L7 -7 L25 -4 L10 6 L6 26 L0 18 L-6 26 L-10 6 L-25 -4 L-7 -7Z'), G, 3);
  s.restore();
};
const eyes = (s: S, x: number, y: number, d: number, c = '#ffe9a0') => {
  for (const k of [-1, 1]) f(s, el(x + k * d, y, 4.6, 6.4, k * .2), c);
};
export const warriorCape = (c: S) => {
  sh(
    c,
    P('M-16 -268 C-70 -262 -110 -214 -150 -190 C-196 -164 -232 -176 -276 -140 C-240 -142 -226 -128 -250 -96 C-216 -118 -196 -104 -210 -66 C-176 -92 -150 -84 -160 -36 C-120 -76 -84 -84 -30 -120 L14 -250Z'),
    K,
    14,
  );
  for (const d of ['M-40 -244 C-90 -210 -130 -170 -200 -130', 'M-30 -210 C-80 -170 -120 -130 -160 -84', 'M-34 -180 C-70 -150 -100 -118 -130 -84']) {
    line(c, P(d), 1.8);
  }
};
export const warriorLegs = (c: S) => {
  sh(c, P('M-34 -142 L-2 -128 L-44 -76 L-74 -68 L-62 -98Z'), L, 7);
  sh(c, P('M-76 -84 L-46 -72 L-84 -14 L-72 0 L-124 0 L-116 -18Z'), A, 7);
  sh(c, el(-60, -78, 18, 16), A, 5);
  sh(c, P('M-18 -148 L30 -146 L82 -96 L62 -72 L10 -108Z'), L, 8);
  sh(c, P('M54 -92 L88 -88 L84 -20 Q112 -14 118 0 L52 0 L58 -30Z'), A, 8);
  sh(c, P('M50 -104 Q74 -118 94 -98 L88 -72 L60 -70Z'), A, 6);
  line(c, P('M56 -10 L104 -10'), 1.4);
};
export const warriorTorso = (c: S) => {
  // surcot : il part en arrière avec le mouvement
  sh(
    c,
    P('M-46 -262 Q0 -284 44 -260 Q54 -222 38 -176 C48 -150 62 -124 78 -108 L50 -88 L42 -106 L22 -76 L8 -120 L-8 -80 L-30 -104 L-44 -78 L-74 -96 C-60 -120 -50 -146 -42 -176 Q-56 -224 -46 -262Z'),
    B,
    13,
  );
  for (const d of ['M-22 -164 C-30 -136 -40 -118 -48 -100', 'M20 -164 C28 -136 40 -116 52 -104', 'M-4 -162 L-8 -98']) line(c, P(d), 1.6);
  star(c, -10, -222, .95);
  crest(c, -10, -222, .95);
  sh(c, P('M-44 -182 Q0 -170 40 -182 L42 -166 Q0 -154 -46 -167Z'), L, 4);
  sh(c, rr(-8, -181, 20, 20, 4), G, 3);
};
export const warriorShield = (c: S) => {
  sh(c, P('M20 -248 Q64 -262 96 -238 Q104 -170 66 -128 Q22 -160 20 -248Z'), G, 7);
  sh(c, P('M30 -240 Q62 -250 88 -231 Q92 -176 65 -143 Q32 -172 30 -240Z'), K, 8);
  star(c, 61, -204, 1.05);
  crest(c, 61, -204, 1.05);
};
/** Épée, lame vers le haut, la garde sous la main posée en (0, 0). */
export const sword = (c: S) => {
  blaze(c, -218, -30);
  sh(c, P('M-9 -20 L-10 -190 L0 -218 L10 -190 L9 -20Z'), WB, 6);
  line(c, P('M0 -30 L0 -180'), 1.7);
  sh(c, P('M-42 -30 Q0 -18 42 -30 L40 -16 Q0 -4 -40 -16Z'), WG, 4);
  sh(c, rr(-6, -14, 12, 40, 4), L, 3);
  sh(c, el(0, 32, 9), WG, 4);
};
export const warriorHead = (c: S) => {
  // heaume de trois quarts
  c.mark('brow', 10, -338);
  wings(c, -330);
  sh(c, P('M-26 -266 Q12 -242 46 -266 L40 -294 L-20 -294Z'), A, 5);
  for (let i = 0; i < 4; i++) line(c, P(`M${-20 + i * 2} ${-264 - i * 6} Q12 ${-246 - i * 6} ${42 - i * 2} ${-264 - i * 6}`), 1.1);
  sh(c, P('M8 -350 C24 -392 -8 -416 -44 -404 C-72 -396 -84 -372 -114 -378 C-100 -352 -76 -342 -52 -352 C-40 -338 -14 -336 0 -346Z'), K, 8);
  for (const d of ['M-4 -356 C-10 -384 -36 -392 -62 -378', 'M-14 -350 C-28 -368 -50 -370 -74 -362']) line(c, P(d), 1.6);
  sh(c, P('M-28 -280 L-31 -334 Q-24 -356 10 -358 Q42 -356 48 -334 L50 -282 Q14 -260 -28 -280Z'), A, 9);
  sh(c, P('M12 -358 L21 -357 L24 -326 L49 -328 L49 -317 L25 -315 L25 -266 L15 -266 L14 -314 L-31 -318 L-31 -329 L13 -325Z'), G, 2);
  f(c, P('M-12 -311 L12 -309 L12 -301 L-12 -304Z'), DK);
  f(c, P('M28 -309 L46 -311 L46 -304 L28 -301Z'), DK);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 2; j++) {
      f(c, el(-8 + i * 7, -289 + j * 8, 1.6), DK);
      if (i < 2) f(c, el(32 + i * 7, -289 + j * 8, 1.6), DK);
    }
  }
};
/** Le guerrier en garde : même heaume, même surcot, même cape que sur la fiche. */
export function warriorFight(c: S) {
  warriorCape(c);
  warriorLegs(c);
  warriorTorso(c);
  warriorShield(c);
  c.save();
  c.translate(-58, -346);
  c.rotate(.62);
  sword(c);
  c.restore();
  sh(c, P('M-46 -262 L-20 -248 L-44 -300 L-40 -336 L-66 -346 L-82 -300Z'), A, 7);
  sh(c, el(-60, -342, 17, 15), L, 5);
  line(c, P('M-72 -346 L-52 -334 M-70 -338 L-54 -330'), 1.3);
  sh(c, P('M-72 -240 C-78 -282 -46 -292 -22 -280 C-10 -268 -10 -250 -14 -238 C-34 -248 -54 -248 -72 -240Z'), A, 7);
  line(c, P('M-70 -250 Q-44 -264 -14 -250'), 2.4, '#f3c968');
  warriorHead(c);
}
const hood = (c: S, k = 1) => {
  c.mark('brow', 3, -350, 1.1);
  wings(c, -330);
  sh(c, P('M-44 -262 C-56 -312 -44 -372 4 -394 C16 -380 26 -376 34 -366 C52 -340 50 -296 44 -262 Q0 -238 -44 -262Z'), VD, 9);
  sh(c, P(`M${-26 + k * 6} -276 C-36 -312 -22 -350 ${6 * k} -358 C32 -350 40 -312 ${28 + k * 4} -276 Q${k * 5} -254 ${-26 + k * 6} -276Z`), [
    '#4a3a44',
    '#2b1f2a',
    '#150d16',
  ], 3);
  sh(c, P(`M${-25 + k * 6} -300 Q${k * 8} -288 ${29 + k * 4} -300 L${27 + k * 4} -274 Q${k * 5} -252 ${-24 + k * 6} -274Z`), K, 5);
  line(c, P(`M${-20 + k * 6} -290 Q${k * 8} -278 ${26 + k * 4} -290`), 1.3);
  eyes(c, 2 + k * 6, -314, 12);
};
const quiver = (c: S, x: number, y: number, a: number) => {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  for (const [u, h] of [[-9, -88], [0, -96], [9, -86]]) {
    line(c, P(`M${u} -40 L${u} ${h}`), 3);
    sh(c, P(`M${u} ${h + 26} L${u - 7} ${h + 14} L${u - 7} ${h - 6} L${u} ${h + 6} L${u + 7} ${h - 6} L${u + 7} ${h + 14}Z`), u ? K : BL, 2);
  }
  sh(c, P('M-17 -52 L17 -52 L13 40 Q0 48 -13 40Z'), L, 6);
  sh(c, P('M-19 -56 L19 -56 L18 -42 L-18 -42Z'), G, 3);
  line(c, P('M-15 -10 L15 -10'), 1.6);
  c.restore();
};
const boots = (c: S, k: number) => {
  sh(c, P(`M${k * 8} -124 L${k * 44} -124 L${k * 40} -62 L${k * 11} -62Z`), L, 6);
  sh(c, P(`M${k * 7} -76 L${k * 44} -76 L${k * 38} -20 Q${k * 60} -14 ${k * 62} 0 L${k * 10} 0Z`), W, 6);
  sh(c, P(`M${k * 5} -84 L${k * 47} -84 L${k * 45} -66 L${k * 7} -66Z`), L, 3);
  line(c, P(`M${k * 14} -46 L${k * 40} -50 M${k * 14} -30 L${k * 38} -34`), 1.6);
};
export function rangerStand(c: S) {
  quiver(c, -58, -250, -.42);
  sh(c, P('M-44 -264 C-84 -236 -90 -150 -104 -44 C-84 -54 -70 -38 -52 -46 C-30 -36 30 -36 52 -46 C70 -38 84 -54 104 -44 C90 -150 84 -236 44 -264Z'), VD, 14);
  for (const k of [-1, 1]) line(c, P(`M${k * 62} -200 Q${k * 72} -110 ${k * 78} -54`), 1.8);
  for (const k of [-1, 1]) boots(c, k);
  sh(
    c,
    P('M-42 -256 Q0 -272 42 -256 L42 -178 C50 -150 56 -122 58 -98 L36 -92 L30 -104 L8 -92 L0 -116 L-8 -92 L-30 -104 L-36 -92 L-58 -98 C-56 -122 -50 -150 -42 -178Z'),
    V,
    11,
  );
  line(c, P('M0 -258 L0 -190 M-22 -164 L-32 -108 M22 -164 L32 -108'), 1.6);
  for (let i = 0; i < 4; i++) line(c, P(`M-9 ${-248 + i * 15} L9 ${-241 + i * 15}`), 1.6);
  sh(c, P('M-44 -250 L-32 -258 L46 -186 L44 -170Z'), L, 3);
  crest(c, 0, -206, .82);
  sh(c, P('M-45 -182 Q0 -170 45 -182 L46 -166 Q0 -154 -46 -166Z'), L, 4);
  sh(c, rr(-10, -181, 20, 20, 4), G, 3);
  sh(c, P('M20 -168 L42 -168 L40 -138 Q31 -130 22 -138Z'), W, 4);
  sh(c, P('M-44 -248 C-74 -240 -78 -200 -70 -172 L-46 -178 L-46 -214Z'), V, 6);
  sh(c, P('M-72 -176 L-46 -182 L-50 -140 L-68 -140Z'), L, 5);
  sh(c, el(-59, -134, 12, 11), W, 4);
  // arc tenu droit
  if (weaponTier === 3) for (const [x, y, k] of [[128, -384, .7], [140, -210, .8], [130, -30, .6]]) spark(c, x, y, k, '#ffb84a');
  line(c, P('M94 -384 L94 -24'), 1.8);
  sh(c, P('M94 -388 C150 -330 118 -260 108 -206 C118 -150 150 -80 94 -20 C98 -80 88 -150 97 -206 C88 -262 98 -330 94 -388Z'), WW, 6);
  sh(c, P('M95 -226 L112 -226 L112 -186 L95 -186Z'), L, 3);
  sh(c, P('M44 -248 C78 -242 92 -220 98 -204 L84 -186 L48 -212Z'), V, 6);
  sh(c, P('M78 -212 L100 -214 L106 -190 L88 -186Z'), L, 4);
  grasp(c, 104, -204, W, { size: .92 });
  sh(c, P('M-54 -240 C-48 -272 -22 -280 0 -280 C22 -280 48 -272 54 -240 C30 -226 14 -236 0 -222 C-14 -236 -30 -226 -54 -240Z'), VD, 8);
  hood(c, 0);
  sh(c, el(0, -240, 8), G, 3);
}
export const rangerCape = (c: S) => {
  quiver(c, -62, -246, -.5);
  sh(
    c,
    P('M-20 -266 C-70 -254 -100 -204 -152 -168 C-190 -144 -204 -152 -232 -124 C-200 -126 -190 -112 -204 -84 C-172 -104 -160 -92 -166 -58 C-128 -88 -80 -96 -28 -132 L12 -250Z'),
    VD,
    13,
  );
  for (const d of ['M-40 -236 C-86 -196 -126 -160 -176 -130', 'M-34 -196 C-70 -160 -106 -126 -144 -100']) line(c, P(d), 1.8);
};
export const rangerLegs = (c: S) => {
  sh(c, P('M-32 -146 L0 -132 L-46 -74 L-76 -70 L-62 -100Z'), L, 7);
  sh(c, P('M-80 -86 L-46 -72 L-84 -16 L-72 0 L-126 0 L-116 -20Z'), W, 7);
  line(c, P('M-92 -46 L-66 -36 M-104 -28 L-78 -20'), 1.6);
  sh(c, P('M-16 -148 L30 -146 L80 -96 L60 -72 L8 -108Z'), L, 8);
  sh(c, P('M52 -96 L90 -92 L84 -20 Q110 -14 114 0 L52 0 L58 -30Z'), W, 8);
  sh(c, P('M48 -104 L94 -100 L92 -82 L50 -86Z'), L, 3);
  line(c, P('M58 -56 L86 -54 M58 -36 L84 -34'), 1.6);
};
export const rangerTorso = (c: S) => {
  sh(
    c,
    P('M-44 -260 Q0 -280 42 -258 Q50 -222 38 -178 C46 -150 58 -128 68 -112 L42 -100 L30 -114 L10 -94 L0 -118 L-18 -94 L-34 -108 L-64 -96 C-54 -122 -46 -150 -42 -178 Q-54 -224 -44 -260Z'),
    V,
    12,
  );
  line(c, P('M-18 -160 L-34 -112 M18 -160 L34 -116'), 1.6);
  sh(c, P('M-44 -248 L-32 -256 L40 -188 L38 -172Z'), L, 3);
  crest(c, 2, -206, .82);
  sh(c, P('M-44 -184 Q0 -172 40 -184 L42 -168 Q0 -156 -46 -169Z'), L, 4);
  sh(c, rr(-8, -183, 20, 20, 4), G, 3);
};
/** Bois de l'arc, tenu en (150, -270). */
const bowWood = (c: S) => {
  sh(c, P('M110 -410 C162 -372 168 -320 158 -270 C168 -220 162 -168 110 -130 C134 -170 146 -222 142 -270 C146 -318 134 -368 110 -410Z'), WW, 6);
  sh(c, P('M140 -292 L161 -290 L161 -250 L140 -248Z'), L, 3);
};
/** Arc au repos, ou qui vient de lâcher sa flèche. */
export const bowLoose = (c: S) => {
  line(c, P('M112 -404 L112 -136'), 1.9);
  bowWood(c);
};
/** Arc bandé : la corde et la flèche partent de la main arrière. */
export const bowDrawn = (c: S) => {
  const hx = -34, hy = -268;
  line(c, P(`M112 -404 L${hx} ${hy} L112 -136`), 1.9);
  bowWood(c);
  line(c, P(`M${hx} ${hy} L206 -272`), 4.6);
  line(c, P(`M${hx} ${hy} L206 -272`), 2, '#f3dfae');
  sh(c, P('M200 -284 L234 -273 L200 -261 L206 -273Z'), WB, 2);
  if (weaponTier === 3) for (const [x, y, k] of [[236, -298, .8], [180, -386, .7], [176, -150, .7]]) spark(c, x, y, k, '#ffb84a');
  sh(c, P(`M${hx - 4} -268 L${hx + 4} -280 L${hx + 30} -280 L${hx + 22} -269 L${hx + 30} -258 L${hx + 4} -257Z`), K, 2);
};
export const rangerHead = (c: S) => {
  hood(c, 1);
  sh(c, P('M-52 -236 C-46 -268 -22 -276 4 -276 C26 -274 44 -266 48 -242 C28 -230 14 -238 0 -224 C-14 -236 -34 -226 -52 -236Z'), VD, 8);
};
/** Bras de l'archer en position de tir : l'avant tendu, l'arrière plié. */
export const rangerAim = (c: S) => {
  sh(c, P('M26 -254 C58 -272 96 -280 132 -284 L136 -258 C98 -250 64 -238 34 -226Z'), V, 6);
  sh(c, P('M88 -280 L136 -286 L140 -256 L94 -252Z'), L, 5);
  sh(c, el(150, -270, 14, 14), W, 4);
  sh(c, P('M-40 -256 C-66 -262 -92 -258 -100 -246 C-96 -234 -72 -230 -44 -232Z'), V, 6);
  sh(c, P('M-102 -250 C-90 -270 -62 -282 -38 -282 L-34 -260 C-58 -258 -78 -248 -88 -234Z'), L, 5);
  sh(c, el(-30, -270, 13, 12), W, 4);
};
export function rangerFight(c: S) {
  rangerCape(c);
  rangerLegs(c);
  rangerTorso(c);
  bowDrawn(c);
  rangerHead(c);
  rangerAim(c);
}
const hat = (c: S, k: number) => {
  c.mark('brow', 2, -340, .86);
  wings(c, -296);
  sh(c, P('M-30 -282 C-38 -312 -26 -340 0 -344 C26 -340 38 -312 30 -282 Q0 -256 -30 -282Z'), ['#4a3a5a', '#281c36', '#120b1a'], 3);
  eyes(c, k * 6, -302, 11, '#9ff5ea');
  sh(
    c,
    P('M-26 -290 C-34 -262 -24 -224 2 -204 C24 -226 34 -262 26 -290 C18 -274 8 -282 0 -276 C-8 -282 -18 -274 -26 -290Z'),
    ['#ffffff', '#e6e0d2', '#9c917e'],
    6,
  );
  for (const d of ['M-12 -270 Q-12 -240 0 -218', 'M10 -270 Q12 -244 4 -222']) line(c, P(d), 1.4);
  sh(
    c,
    P(`M-72 -318 C-44 -342 -30 -344 -26 -346 C-20 -388 ${-k * 10} -424 ${-k * 50 - 14} -452 C${
      -k * 20 + 16
    } -452 26 -420 32 -346 C42 -342 60 -336 76 -314 C40 -324 -34 -328 -72 -318Z`),
    M,
    10,
  );
  sh(c, P('M-29 -350 Q2 -362 33 -350 L35 -334 Q2 -346 -31 -335Z'), G, 3);
  sh(c, P('M-4 -356 L10 -350 L6 -334 L-8 -338Z'), T, 3);
  line(c, P(`M0 -366 C-2 -396 ${-k * 14} -420 ${-k * 34} -440`), 1.6);
};
const orb = (c: S, x: number, y: number, q: number) => {
  for (let i = 0; i < 12; i++) {
    const a = i * .524;
    line(
      c,
      P(`M${x + Math.cos(a) * q * 1.35} ${y + Math.sin(a) * q * 1.35} L${x + Math.cos(a) * q * (i % 2 ? 1.6 : 1.95)} ${
        y + Math.sin(a) * q * (i % 2 ? 1.6 : 1.95)
      }`),
      2.2,
      WO[1],
    );
  }
  sh(c, el(x, y, q), WO, 7);
  f(c, el(x - q * .32, y - q * .34, q * .26, q * .18, -.6), '#ffffff');
};
export const staff = (c: S) => {
  sh(c, P('M-5 -300 L5 -300 L6 10 L-6 10Z'), WW, 3);
  for (let y = -270; y < 0; y += 46) line(c, P(`M-5 ${y} Q0 ${y + 7} 6 ${y - 2}`), 1.4);
  sh(c, P('M-6 -296 C-36 -308 -40 -346 -20 -364 C-26 -340 -14 -326 0 -322 C14 -326 26 -340 20 -364 C40 -346 36 -308 6 -296Z'), WW, 5);
  orb(c, 0, -346, 17);
};
export function mageStand(c: S) {
  sh(c, P('M-46 -262 C-84 -234 -96 -120 -116 -4 C-60 -18 60 -18 116 -4 C96 -120 84 -234 46 -262Z'), MD, 14);
  sh(c, P('M-40 -254 Q0 -268 40 -254 L42 -176 C60 -120 70 -60 82 0 C40 -10 -40 -10 -82 0 C-70 -60 -60 -120 -42 -176Z'), M, 13);
  for (const d of ['M-30 -150 C-42 -100 -50 -50 -54 -10', 'M-10 -150 L-16 -12', 'M12 -150 L18 -12', 'M32 -150 C44 -100 50 -50 54 -10']) line(c, P(d), 1.6);
  sh(c, P('M-13 -178 L13 -178 L22 -6 L-22 -6Z'), G, 4);
  sh(c, P('M-8 -176 L8 -176 L15 -12 L-15 -12Z'), B, 4);
  for (const y of [-140, -96, -50]) star(c, 0, y, .36);
  crest(c, 0, -130, .92);
  sh(c, P('M-44 -184 Q0 -172 44 -184 L45 -168 Q0 -156 -45 -168Z'), L, 4);
  sh(c, rr(-10, -183, 20, 20, 4), G, 3);
  sh(c, P('M-36 -168 L-14 -166 L-16 -128 L-36 -130Z'), ['#e8605a', '#a8272f', '#5a1024'], 4);
  line(c, P('M-32 -160 L-18 -159 M-32 -138 L-20 -137'), 1.3);
  sh(c, P('M-46 -250 C-78 -236 -92 -196 -96 -160 L-52 -150 L-42 -200Z'), M, 7);
  sh(c, P('M-98 -170 L-50 -158 L-54 -140 L-102 -152Z'), G, 3);
  sh(c, el(-74, -142, 13, 11), SK, 4);
  sh(c, P('M44 -252 C66 -248 82 -228 88 -208 L74 -158 L40 -186Z'), M, 7);
  sh(c, P('M78 -216 L92 -206 L78 -150 L64 -162Z'), G, 3);
  c.save();
  c.translate(98, 0);
  staff(c);
  c.restore();
  grasp(c, 98, -184, SK);
  sh(c, P('M-56 -238 C-50 -270 -24 -276 0 -276 C24 -276 50 -270 56 -238 C28 -226 -28 -226 -56 -238Z'), MD, 7);
  hat(c, 1);
}
export const mageCape = (c: S) => {
  sh(
    c,
    P('M-14 -264 C-66 -250 -100 -190 -160 -160 C-200 -140 -222 -148 -250 -118 C-214 -122 -204 -104 -222 -72 C-186 -94 -168 -84 -176 -40 C-130 -72 -90 -70 -40 -90 L10 -250Z'),
    MD,
    14,
  );
  for (const d of ['M-36 -232 C-86 -190 -136 -150 -194 -122', 'M-34 -190 C-76 -150 -116 -110 -160 -82']) line(c, P(d), 1.8);
};
export const mageRobe = (c: S) => {
  sh(c, P('M-42 -254 Q0 -270 40 -254 L42 -178 C64 -126 92 -60 112 0 C76 -12 48 -6 20 -10 C-20 -4 -60 -14 -118 0 C-92 -50 -66 -120 -42 -178Z'), M, 13);
  for (const d of ['M-30 -150 C-46 -100 -64 -50 -82 -12', 'M-8 -150 L-26 -14', 'M14 -150 C24 -100 32 -60 38 -12', 'M32 -150 C48 -100 66 -50 78 -12']) {
    line(c, P(d), 1.6);
  }
  sh(c, P('M96 -14 Q120 -12 124 0 L86 0Z'), L, 3);
  sh(c, P('M-10 -178 L16 -178 L30 -8 L-10 -8Z'), G, 4);
  sh(c, P('M-5 -176 L11 -176 L23 -14 L-4 -14Z'), B, 4);
  for (const [x, y] of [[4, -140], [7, -96], [9, -50]]) star(c, x, y, .36);
  crest(c, 5, -130, .92);
  sh(c, P('M-44 -184 Q0 -172 42 -184 L44 -168 Q0 -156 -45 -168Z'), L, 4);
  sh(c, rr(-8, -183, 20, 20, 4), G, 3);
};
/** Bras arrière du mage, le bâton planté à côté de lui. */
export const mageStaffArm = (c: S) => {
  c.save();
  c.translate(-104, -110);
  c.rotate(-.16);
  staff(c);
  c.restore();
  sh(c, P('M-42 -252 C-74 -258 -104 -250 -124 -238 L-112 -194 C-88 -200 -64 -206 -40 -212Z'), M, 7);
  sh(c, P('M-122 -244 L-104 -252 L-94 -196 L-112 -188Z'), G, 3);
  grasp(c, -122, -220, SK, { angle: -.16, side: -1 });
};
export const mageHead = (c: S) => {
  sh(c, P('M-54 -236 C-48 -268 -22 -276 4 -276 C28 -274 48 -266 52 -238 C28 -226 -28 -226 -54 -236Z'), MD, 7);
  hat(c, 1);
};
export function mageFight(c: S) {
  mageCape(c);
  mageRobe(c);
  mageStaffArm(c);
  // main tendue : le sort part de là
  sh(c, P('M36 -254 C66 -272 104 -286 140 -290 L150 -230 C112 -226 72 -218 40 -206Z'), M, 7);
  sh(c, P('M134 -294 L152 -294 L162 -228 L144 -226Z'), G, 3);
  sh(c, P('M154 -274 C166 -280 178 -286 184 -280 C180 -272 190 -274 196 -266 C190 -262 194 -256 188 -252 C178 -248 164 -250 156 -252Z'), SK, 3);
  orb(c, 226, -268, 21);
  mageHead(c);
}
/** Le guerrier au repos : de face, mains posées sur son épée plantée. Hauteur ~350. */
export function warriorStand(c: S) {
  sh(c, P('M-46 -262 C-92 -236 -98 -130 -122 -6 C-96 -16 -84 2 -58 -8 C-40 4 40 4 58 -8 C84 2 96 -16 122 -6 C98 -130 92 -236 46 -262Z'), K, 14);
  for (const k of [-1, 1]) {
    for (const [a, b] of [[64, 88], [78, 104]]) line(c, P(`M${k * a} -190 Q${k * (a + 8)} -90 ${k * b} -14`), 1.8);
    sh(c, P(`M${k * 8} -112 L${k * 44} -112 L${k * 40} -66 L${k * 10} -66Z`), L, 5);
    sh(c, P(`M${k * 9} -72 L${k * 42} -72 L${k * 36} -16 L${k * 14} -16Z`), A, 6);
    sh(c, P(`M${k * 8} -82 Q${k * 26} -96 ${k * 44} -82 L${k * 40} -62 Q${k * 26} -54 ${k * 12} -62Z`), A, 4);
    sh(c, P(`M${k * 12} -18 L${k * 38} -18 Q${k * 62} -12 ${k * 64} 0 L${k * 10} 0Z`), A, 5);
    line(c, P(`M${k * 14} -8 L${k * 56} -8`), 1.3);
  }
  // surcot long, fendu
  sh(
    c,
    P('M-42 -254 Q0 -272 42 -254 L46 -176 C54 -146 60 -118 62 -92 L34 -84 L30 -96 L6 -84 L0 -150 L-6 -84 L-30 -96 L-34 -84 L-62 -92 C-60 -118 -54 -146 -46 -176Z'),
    B,
    11,
  );
  for (const d of ['M-22 -164 C-28 -130 -34 -110 -36 -92', 'M22 -164 C28 -130 34 -110 36 -92', 'M-10 -160 L-14 -100', 'M10 -160 L14 -100']) line(c, P(d), 1.6);
  sh(c, P('M0 -250 L7 -231 L25 -228 L10 -218 L6 -198 L0 -206 L-6 -198 L-10 -218 L-25 -228 L-7 -231Z'), G, 3);
  crest(c, 0, -222, .95);
  sh(c, P('M-47 -182 Q0 -170 47 -182 L48 -167 Q0 -155 -48 -167Z'), L, 4);
  sh(c, rr(-11, -181, 22, 20, 4), G, 3);
  // col et bras
  for (const k of [-1, 1]) {
    sh(c, P(`M${k * 46} -246 C${k * 78} -240 ${k * 80} -204 ${k * 62} -184 L${k * 42} -200Z`), A, 6);
    sh(c, P(`M${k * 70} -206 L${k * 52} -216 L${k * 8} -186 L${k * 14} -168 L${k * 30} -168Z`), A, 5);
    sh(c, P(`M${k * 30} -262 C${k * 66} -268 ${k * 86} -244 ${k * 80} -218 C${k * 62} -228 ${k * 46} -230 ${k * 32} -236Z`), A, 7);
    line(c, P(`M${k * 36} -246 Q${k * 62} -246 ${k * 78} -228`), 2.4, '#f3c968');
    line(c, P(`M${k * 38} -196 L${k * 48} -182`), 1.4);
  }
  // épée plantée
  blaze(c, -160, -16);
  sh(c, P('M-9 -150 L9 -150 L7 -22 L0 -2 L-7 -22Z'), WB, 5);
  line(c, P('M0 -146 L0 -30'), 1.7);
  sh(c, P('M-42 -160 Q0 -150 42 -160 L44 -148 Q0 -138 -44 -148Z'), WG, 4);
  sh(c, rr(-6, -196, 12, 40, 4), L, 3);
  sh(c, el(0, -202, 10), WG, 4);
  line(c, el(0, -202, 4), 1.4);
  sh(c, P('M-20 -188 C-22 -200 14 -202 18 -190 C20 -180 16 -172 0 -170 C-14 -170 -20 -178 -20 -188Z'), L, 4);
  line(c, P('M-9 -196 L-8 -174 M1 -198 L1 -172 M10 -196 L9 -173'), 1.4);
  // camail et heaume
  c.mark('brow', 0, -334);
  wings(c, -326);
  sh(c, P('M-38 -262 Q0 -238 38 -262 L30 -292 L-30 -292Z'), A, 5);
  for (let i = 0; i < 5; i++) line(c, P(`M${-32 + i * 2} ${-262 - i * 6} Q0 ${-244 - i * 6} ${32 - i * 2} ${-262 - i * 6}`), 1.1);
  sh(c, P('M-4 -350 C-22 -388 6 -412 40 -404 C66 -398 76 -376 98 -380 C88 -358 66 -350 50 -356 C40 -340 18 -338 4 -346Z'), K, 8);
  for (const d of ['M6 -356 C10 -382 36 -392 58 -380', 'M16 -350 C28 -368 48 -372 66 -366']) line(c, P(d), 1.6);
  sh(c, P('M-34 -276 L-36 -332 Q-30 -352 0 -354 Q30 -352 36 -332 L34 -276 Q0 -256 -34 -276Z'), A, 9);
  sh(c, P('M-5 -354 L5 -354 L6 -322 L38 -324 L38 -313 L6 -311 L5 -264 L-5 -264 L-6 -311 L-38 -313 L-38 -324 L-6 -322Z'), G, 2);
  for (const k of [-1, 1]) {
    f(c, P(`M${k * 10} -307 L${k * 33} -309 L${k * 32} -302 L${k * 10} -300Z`), '#160d1c');
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) f(c, el(k * (13 + i * 7), -287 + j * 8, 1.6), '#160d1c');
  }
}
