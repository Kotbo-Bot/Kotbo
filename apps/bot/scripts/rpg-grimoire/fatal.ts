// Le coup fatal : le décor vire au crépuscule, et la victoire est scellée à la cire.
import { cut, el, line, P, rng, sh, type Sheet, wash } from './ink.ts';
import { at, type Draw } from './skills.ts';

const EMBER = ['#ffe9a0', '#f0a83c', '#b8481c'], WAX = ['#e8605a', '#a8202c', '#560c18'], STEEL = ['#ffffff', '#c3ccd8', '#66718a'], GOLD = ['#ffe9a0', '#dca63a', '#8a5a1c'];

/** Intérieur du cadre de la scène, qui suit la courbure des deux feuillets. */
export const SCENE = P('M102 190 Q340 178 590 196 Q840 178 1080 190 L1080 620 Q840 608 590 628 Q340 608 102 620Z');

/** Ciel rouge et rayons, derrière les combattants. */
export const dusk: Draw = (s) => {
  s.clip(SCENE);
  cut(s, SCENE);
  wash(s, SCENE, '#7a2430');
  const [x, y] = [846, 410], rays = 22;
  for (let i = 0; i < rays; i++) {
    const a = i / rays * 6.283, w = i % 2 ? .055 : .095;
    const point = (r: number, b: number) => `${x + Math.cos(b) * r} ${y + Math.sin(b) * r}`;
    const ray = P(`M${point(90, a)} L${point(900, a - w)} L${point(900, a + w)}Z`);
    wash(s, ray, i % 2 ? '#a83a30' : '#d8703a');
    line(s, ray, 1.6);
  }
  sh(s, el(x, y, 196), EMBER, 18);
  sh(s, el(x, y, 150), ['#fffbe0', '#ffe08a', '#e8a040'], 12);
};

const blade: Draw = (s) => {
  sh(s, P('M-5 14 L-6 -40 L0 -54 L6 -40 L5 14Z'), STEEL, 3);
  sh(s, P('M-15 12 L15 12 L13 19 L-13 19Z'), GOLD, 2);
  sh(s, P('M-3 19 L3 19 L3 34 L-3 34Z'), ['#b98a60', '#805a3c', '#3e291b'], 2);
};
/** Sceau de cire et son ruban. L'origine est au centre du cachet ; le ruban attend le mot, 60 plus bas. */
export const seal = (s: Sheet): void => {
  for (const k of [-1, 1]) {
    sh(s, P(`M${k * 150} 40 L${k * 214} 50 L${k * 190} 72 L${k * 216} 98 L${k * 148} 88Z`), ['#c8505a', '#8a1c28', '#430a14'], 6);
  }
  const r = rng(12);
  let d = '';
  for (let i = 0; i <= 18; i++) {
    const a = i / 18 * 6.283, R = i % 18 === 0 ? 76 : 70 + r() * 12, b = a - .175;
    const [px, py] = [Math.cos(a) * R, Math.sin(a) * R];
    d += i ? ` Q${Math.cos(b) * 82} ${Math.sin(b) * 82} ${px} ${py}` : `M${px} ${py}`;
  }
  sh(s, P(`${d}Z`), WAX, 14);
  sh(s, el(0, -4, 54), WAX, 8);
  line(s, el(0, -4, 47), 2, '#f0a09a');
  for (const k of [-1, 1]) at(s, 0, -8, .86, k * .72, blade);
  sh(s, P('M-172 34 Q0 58 172 34 L166 88 Q0 112 -166 88Z'), ['#fff6dc', '#f3e0b4', '#b08a50'], 8);
  line(s, P('M-160 44 Q0 66 160 44 M-156 80 Q0 102 156 80'), 1.6, '#8a5a1c');
};
