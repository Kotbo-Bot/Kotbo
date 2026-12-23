// Les petites créatures des marges, comme les copistes en cachaient dans leurs manuscrits. Hautes de 90 environ, pieds à 0,0.
import { rabbit, snail } from './decor.ts';
import { el, f, line, P, sh, type Sheet } from './ink.ts';
import { at, type Draw, type Tone } from './skills.ts';

const DARK = '#1d1320';
const FROG: Tone = ['#c4dc8a', '#7fa84a', '#3a5a24'], SPIKES: Tone = ['#b8957a', '#76543e', '#35231a'], CREAM: Tone = ['#ffffff', '#ecdcc0', '#a08a68'], GOLD: Tone = ['#ffe9a0', '#dca63a', '#8a5a1c'];
const RED: Tone = ['#ee7a5a', '#c23f30', '#64201c'], BLUE: Tone = ['#9fbce0', '#3560a8', '#1d3768'], OWL: Tone = ['#d8b48a', '#97704a', '#4a3220'], STEEL: Tone = ['#ffffff', '#c3ccd8', '#66718a'], CAT: Tone = ['#8a8298', '#4a4458', '#1e1a2a'];

const eyes = (s: Sheet, points: readonly (readonly [number, number])[], r: number): void => {
  for (const [x, y] of points) {
    sh(s, el(x, y, r), CREAM, 1);
    f(s, el(x - r * .2, y, r * .5), DARK);
  }
};

export const MARGINS: Record<string, Draw> = {
  /** L'escargot chevalier, lance baissée. Il regarde le livre. */
  'snail-knight': (s) => {
    s.save();
    s.scale(-1, 1);
    snail(s, 0, 0, .8);
    line(s, P('M-6 -30 L112 -46'), 6);
    line(s, P('M-6 -30 L112 -46'), 3, '#f0d9a8');
    sh(s, P('M110 -54 L136 -50 L112 -38Z'), STEEL, 2);
    sh(s, P('M46 -44 C44 -66 70 -68 71 -46 L70 -34 L48 -34Z'), STEEL, 4);
    line(s, P('M54 -46 L71 -45'), 2.6);
    sh(s, P('M52 -58 C44 -76 24 -72 18 -62 C30 -60 40 -52 56 -52Z'), RED, 3);
    s.restore();
  },
  'rabbit-lance': (s) => rabbit(s, 24, 0, -.62, 'lance'),
  'rabbit-horn': (s) => rabbit(s, 10, 0, -.62, 'cor'),
  'rabbit-scribe': (s) => rabbit(s, 6, 0, -.62, 'plume'),
  'frog-king': (s) => {
    for (const k of [-1, 1]) sh(s, P(`M${k * 14} -26 C${k * 46} -40 ${k * 52} -8 ${k * 30} -4 L${k * 50} 0 L${k * 12} 0Z`), FROG, 5);
    sh(s, P('M-28 -8 C-34 -46 34 -46 28 -8 Q0 6 -28 -8Z'), FROG, 7);
    sh(s, P('M-17 -8 C-18 -30 18 -30 17 -8 Q0 0 -17 -8Z'), CREAM, 4);
    sh(s, P('M-36 -48 C-38 -70 38 -70 36 -48 C34 -34 -34 -34 -36 -48Z'), FROG, 6);
    for (const k of [-1, 1]) sh(s, el(k * 19, -66, 11), FROG, 3);
    eyes(s, [[-19, -67], [19, -67]], 7);
    line(s, P('M-24 -47 Q0 -38 24 -47'), 2.4);
    sh(s, P('M-13 -66 L-17 -86 L-6 -76 L0 -90 L6 -76 L17 -86 L13 -66Z'), GOLD, 3);
  },
  hedgehog: (s) => {
    sh(s, P('M-36 -6 L-48 -18 L-38 -22 L-46 -38 L-32 -36 L-34 -54 L-18 -46 L-12 -64 L0 -50 L14 -64 L18 -46 L36 -54 L34 -36 L50 -36 L42 -22 L56 -16 L44 -4 Q0 6 -36 -6Z'), SPIKES, 8);
    for (const d of ['M-20 -30 L-26 -42', 'M-2 -34 L-4 -48', 'M16 -32 L20 -44', 'M30 -20 L42 -28', 'M4 -18 L6 -30']) line(s, P(d), 1.8);
    sh(s, P('M-24 -34 C-50 -34 -60 -18 -70 -12 C-62 -2 -40 0 -22 -2Z'), CREAM, 4);
    f(s, el(-70, -13, 4.4), DARK);
    f(s, el(-46, -21, 3), DARK);
    for (const x of [-26, 0, 26]) sh(s, el(x, -1, 8, 4), CREAM, 2);
    sh(s, el(8, -66, 12, 11), RED, 4);
    line(s, P('M8 -76 Q8 -84 13 -86'), 2.4);
  },
  'owl-scholar': (s) => {
    sh(s, P('M-28 -4 C-40 -50 -30 -84 0 -84 C30 -84 40 -50 28 -4 Q0 6 -28 -4Z'), OWL, 8);
    for (const k of [-1, 1]) sh(s, P(`M${k * 26} -80 L${k * 32} -98 L${k * 8} -84Z`), OWL, 3);
    sh(s, P('M-15 -10 C-20 -40 20 -40 15 -10 Q0 -2 -15 -10Z'), CREAM, 3);
    for (const k of [-1, 1]) sh(s, el(k * 12, -64, 12.5), CREAM, 3);
    for (const k of [-1, 1]) line(s, el(k * 12, -64, 9.5), 2.4, '#8a5a1c');
    for (const k of [-1, 1]) f(s, el(k * 11, -63, 4.4), DARK);
    sh(s, P('M-4 -58 L4 -58 L0 -48Z'), GOLD, 1);
    sh(s, P('M-36 -30 L0 -22 L36 -30 L36 -6 L0 2 L-36 -6Z'), BLUE, 4);
    sh(s, P('M-32 -32 Q-14 -34 0 -26 Q14 -34 32 -32 L32 -28 Q14 -30 0 -22 Q-14 -30 -32 -28Z'), CREAM, 1);
    line(s, P('M0 -22 L0 1'), 2);
  },
  'cat-sorcerer': (s) => {
    sh(s, P('M22 -8 C54 -4 60 -34 46 -48 C54 -50 64 -40 62 -22 C58 6 34 4 18 0Z'), CAT, 4);
    sh(s, P('M-20 0 C-28 -34 -16 -50 2 -50 C22 -50 32 -26 26 0Z'), CAT, 7);
    sh(s, P('M-28 -56 L-26 -80 L-12 -70 L6 -70 L20 -80 L22 -56 C18 -40 -24 -40 -28 -56Z'), CAT, 5);
    for (const x of [-14, 8]) {
      f(s, el(x, -57, 5, 5.5), '#ffd94a');
      f(s, el(x, -57, 1.6, 5), DARK);
    }
    line(s, P('M-7 -49 L-3 -47 L1 -49 M-26 -50 L-40 -54 M-26 -47 L-40 -45 M20 -50 L34 -54 M20 -47 L34 -45'), 1.6);
    sh(s, P('M-34 -68 Q-3 -82 30 -68 Q-2 -60 -34 -68Z'), BLUE, 3);
    at(s, 0, -72, 1, .12, () => sh(s, P('M-19 0 Q-4 -30 8 -46 Q8 -20 17 0 Q0 7 -19 0Z'), BLUE, 5));
    sh(s, el(0, -80, 4), GOLD, 1);
  },
};
