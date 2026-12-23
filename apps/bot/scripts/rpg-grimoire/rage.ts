// Le boss acculé : la scène s'assombrit, des flammes montent derrière lui, sa peau se fend.
import { cut, el, line, P, rng, sh, type Sheet, wash } from './ink.ts';
import { SCENE } from './fatal.ts';
import { at, BLOOD, type Draw, FIRE, flame, spark } from './skills.ts';

/** Ciel d'orage. Le bot le pose à demi transparent sur le décor. */
export const gloom: Draw = (s) => {
  s.clip(SCENE);
  cut(s, SCENE);
  wash(s, SCENE, '#3a0f1c');
};
/** Éclairs et braises, par-dessus. */
export const embers: Draw = (s) => {
  s.clip(SCENE);
  for (const d of ['M250 176 L214 262 L246 258 L206 352 L286 240 L252 244 L292 176Z', 'M560 176 L536 236 L558 234 L530 300 L588 220 L564 224 L590 176Z']) sh(s, P(d), ['#fff6c8', '#f0b83c', '#b8481c'], 6);
  const r = rng(9);
  for (let i = 0; i < 26; i++) {
    const [x, y] = [120 + r() * 940, 220 + r() * 380];
    if (i % 4) sh(s, el(x, y, 2.5 + r() * 3), FIRE, 1);
    else spark(s, x, y, 5 + r() * 4, '#ffcf6a');
  }
};

/** Couronne de flammes, posée aux pieds et cachée en partie par le boss. */
export const aura: Draw = (s) => {
  for (const [tones, reach, size] of [[BLOOD, 1, 1], [FIRE, .82, .8]] as const) {
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * (1.08 - i / 10 * 1.16), x = Math.cos(a) * 218 * reach, y = -150 - Math.sin(a) * 206 * reach;
      at(s, x, y, (1.5 + (i % 2) * .5) * size, Math.cos(a) * .55, () => sh(s, P(flame), [...tones], 9));
    }
  }
};

/** Fêlures incandescentes. Le bot ne les garde que sur le corps de la créature. */
export const cracks: Draw = (s) => {
  const r = rng(31);
  const fissure = (x: number, y: number, a: number, length: number): string => {
    let d = `M${x} ${y}`;
    for (let i = 0; i < length; i++) {
      a += (r() - .5) * 1.5;
      x += Math.cos(a) * (16 + r() * 16);
      y += Math.sin(a) * (16 + r() * 16);
      d += ` L${x} ${y}`;
    }
    return d;
  };
  for (const [x, y] of [[-140, -90], [-60, -210], [40, -120], [120, -240], [-110, -330], [60, -380], [150, -70], [-20, -40], [10, -290], [-190, -200], [200, -160]] as const) {
    const d = fissure(x, y, r() * 6.28, 5) + fissure(x, y, r() * 6.28, 4);
    line(s, P(d), 9, '#5a0f12');
    line(s, P(d), 5.5, '#f0702c');
    line(s, P(d), 2.2, '#fff0a0');
  }
};
