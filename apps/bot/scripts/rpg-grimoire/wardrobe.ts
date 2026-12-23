// Ce que le joueur choisit de porter : coiffes et blasons, posés à l'affichage sur n'importe quelle pose.
import { el, line, P, sh, type Sheet } from './ink.ts';
import { at, BLOOD, type Draw, FIRE, flame, type Tone } from './skills.ts';

const GOLD: Tone = ['#ffe9a0', '#dca63a', '#8a5a1c'], IVORY: Tone = ['#ffffff', '#f3e8cc', '#b09a70'], LEAF: Tone = ['#c4d87a', '#7f9f46', '#3b5a2c'];
const AZURE: Tone = ['#8fb0dc', '#3560a8', '#1d3768'], STONE: Tone = ['#c8ccd6', '#8a90a0', '#454a5c'], HORN: Tone = ['#fffbea', '#d8c49a', '#7a6238'], ROSE: Tone = ['#ffd0d8', '#d8607a', '#7a2038'];

/** Coiffes. L'origine est au front, large de 40 de chaque côté. */
export const HEADGEAR: Record<string, Draw> = {
  crown: (s) => {
    sh(s, P('M-43 4 L-50 -44 L-27 -20 L-17 -56 L0 -24 L17 -56 L27 -20 L50 -44 L43 4 Q0 18 -43 4Z'), GOLD, 7);
    line(s, P('M-43 -8 Q0 5 43 -8'), 1.8);
    for (const [x, y, tone] of [[-26, 0, BLOOD], [0, 4, AZURE], [26, 0, BLOOD]] as const) sh(s, el(x, y, 5.5, 5), tone, 2);
    for (const [x, y] of [[-50, -46], [-17, -58], [17, -58], [50, -46]] as const) sh(s, el(x, y, 5), GOLD, 2);
  },
  laurel: (s) => {
    line(s, P('M-46 -14 Q0 22 46 -14'), 4);
    for (const k of [-1, 1]) {
      for (const [x, y, a] of [[10, 5, 1.1], [23, 0, .9], [35, -8, .7], [45, -20, .4], [50, -34, .1]] as const) {
        for (const d of [-1, 1]) at(s, k * x, y, .95, k * a + d * .55 * k, () => sh(s, P('M0 2 C-8 -6 -7 -18 0 -26 C7 -18 8 -6 0 2Z'), LEAF, 3));
      }
    }
    sh(s, el(0, 5, 5), GOLD, 2);
  },
  horns: (s) => {
    for (const k of [-1, 1]) {
      sh(s, P(`M${k * 30} 6 C${k * 58} 10 ${k * 84} -16 ${k * 78} -66 C${k * 68} -40 ${k * 54} -28 ${k * 34} -22Z`), HORN, 7);
      for (const [a, b] of [[44, -2], [56, -10], [66, -22]] as const) line(s, P(`M${k * a} ${b + 8} Q${k * (a - 1)} ${b - 6} ${k * (a - 6)} ${b - 16}`), 1.6);
      sh(s, el(k * 33, -8, 9, 16), GOLD, 3);
    }
  },
  feather: (s) => {
    sh(s, P('M-44 -6 Q0 10 44 -6 L43 8 Q0 24 -43 8Z'), ['#c99a68', '#8a6240', '#432c1c'], 4);
    for (const [a, k, tone] of [[-.75, .82, AZURE], [-.38, 1, BLOOD]] as const) {
      at(s, -30, 0, k, a, () => {
        sh(s, P('M-4 4 C-20 -24 -20 -66 4 -96 C22 -70 20 -30 6 4Z'), tone, 6);
        line(s, P('M1 4 Q-2 -44 4 -88'), 2.4, '#fff6dc');
        line(s, P('M-1 -24 L-11 -36 M-1 -44 L-11 -56 M0 -20 L11 -34 M1 -42 L12 -56'), 1.5);
      });
    }
    sh(s, el(-30, 3, 8), GOLD, 3);
  },
  flowers: (s) => {
    line(s, P('M-45 -10 Q0 18 45 -10'), 5, '#3b5a2c');
    for (const [x, y, a] of [[-33, -4, -.9], [-10, 5, 2.4], [12, 5, .5], [35, -4, 1]] as const) at(s, x, y, .8, a, () => sh(s, P('M0 2 C-8 -6 -7 -18 0 -26 C7 -18 8 -6 0 2Z'), LEAF, 3));
    for (const [x, y, k, tone] of [[-42, -14, .9, IVORY], [-22, -2, 1.1, ROSE], [1, 4, 1.2, IVORY], [23, -2, 1.1, ROSE], [43, -14, .9, IVORY]] as const) {
      at(s, x, y, k, 0, () => {
        for (let i = 0; i < 5; i++) sh(s, el(Math.cos(i * 1.257 - 1.57) * 7.5, Math.sin(i * 1.257 - 1.57) * 7.5, 6), tone, 2);
        sh(s, el(0, 0, 4.4), GOLD, 1.5);
      });
    }
  },
};

/** Écu rond : l'anneau d'or, l'ivoire, puis la figure. */
const badge = (figure: Draw): Draw => (s) => {
  sh(s, el(0, 0, 29), GOLD, 5);
  sh(s, el(0, 0, 23.5), IVORY, 4);
  figure(s);
};
/** Blasons, d'un rayon de 29. */
export const CRESTS: Record<string, Draw> = {
  moon: badge((s) => sh(s, P('M6 -18 C-16 -18 -22 10 -4 18 C6 21 14 16 17 9 C4 14 -8 2 6 -18Z'), AZURE, 5)),
  sun: badge((s) => {
    for (let i = 0; i < 8; i++) at(s, 0, 0, 1, i * Math.PI / 4, () => sh(s, P('M-4.5 -10 L0 -21 L4.5 -10Z'), FIRE, 2));
    sh(s, el(0, 0, 10), FIRE, 4);
  }),
  lily: badge((s) => {
    for (const k of [-1, 1]) sh(s, P(`M${k * 2} 4 C${k * 6} -14 ${k * 20} -12 ${k * 17} 3 C${k * 14} -3 ${k * 9} -2 ${k * 6} 6Z`), AZURE, 3);
    sh(s, P('M0 -20 C9 -8 7 0 3 8 L6 18 L-6 18 L-3 8 C-7 0 -9 -8 0 -20Z'), AZURE, 4);
    sh(s, P('M-11 5 L11 5 L11 10 L-11 10Z'), GOLD, 2);
  }),
  rose: badge((s) => {
    for (let i = 0; i < 5; i++) sh(s, el(Math.cos(i * 1.257 - 1.57) * 10, Math.sin(i * 1.257 - 1.57) * 10, 8), BLOOD, 3);
    sh(s, el(0, 0, 6), GOLD, 2);
  }),
  tower: badge((s) => {
    sh(s, P('M-12 17 L-10 -6 L-14 -6 L-14 -18 L-7 -18 L-7 -12 L-3 -12 L-3 -18 L3 -18 L3 -12 L7 -12 L7 -18 L14 -18 L14 -6 L10 -6 L12 17Z'), STONE, 5);
    sh(s, P('M-4 17 L-4 6 Q0 0 4 6 L4 17Z'), ['#5a4030', '#33231a', '#1a100a'], 2);
  }),
  flame: badge((s) => at(s, 0, 2, .4, 0, () => sh(s, P(flame), FIRE, 9))),
  skull: badge((s) => {
    sh(s, P('M-15 -3 C-17 -24 17 -24 15 -3 C15 5 9 6 8 16 L-8 16 C-9 6 -15 5 -15 -3Z'), ['#ffffff', '#d6cbb0', '#7a6a4c'], 4);
    for (const x of [-6, 6]) sh(s, el(x, -3, 4, 4.6), ['#3b2218', '#2a1710', '#120a06'], 1);
    line(s, P('M-3 10 L-3 16 M3 10 L3 16 M0 3 L-1.5 6 L1.5 6Z'), 1.6);
  }),
  heart: badge((s) => sh(s, P('M0 17 C-24 1 -20 -17 -8 -17 C-3 -17 0 -13 0 -9 C0 -13 3 -17 8 -17 C20 -17 24 1 0 17Z'), BLOOD, 4)),
};
