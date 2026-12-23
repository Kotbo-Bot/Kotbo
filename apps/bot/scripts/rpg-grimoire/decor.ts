// Ornements et paysages des pages : lierre, barres d'or, arches, montagnes, carte.
import type { Canvas } from '@napi-rs/canvas';
import {
  black,
  createCanvas,
  cut,
  el,
  H,
  hatch,
  INK,
  line,
  mix,
  P,
  type Path2D,
  RED,
  rng,
  rr,
  sh,
  type Sheet,
  Sheet as Planche,
  W,
  wash,
  type X,
} from './ink.ts';
type S = Sheet;
export function gold(s: S, p: Path2D, x: number, y: number, q: number) {
  cut(s, p);
  const g = s.c.createLinearGradient(x - q, y - q, x + q, y + q);
  [[0, '#c98f30'], [.22, '#f7d168'], [.36, '#fff4ae'], [.5, '#e6b043'], [.72, '#fbdc7c'], [1, '#c08a30']].forEach(([a, b]) =>
    g.addColorStop(a as number, b as string)
  );
  s.c.fillStyle = g;
  s.c.fill(p);
  s.m.fill(p);
  line(s, p, 1.8);
}
/** Écriture du verso, qui transparaît à peine. */
export function verso() {
  const v = createCanvas(W, H), k = v.getContext('2d');
  k.translate(W, 0);
  k.scale(-1, 1);
  const r = rng(3);
  k.strokeStyle = '#000';
  k.lineWidth = 1.7;
  k.lineCap = 'round';
  for (let y = 160; y < 590; y += 25) {
    for (let x = 70; x < 1130;) {
      const w = 18 + r() * 58;
      if (!(x + w > 570 && x < 640)) {
        k.beginPath();
        k.moveTo(x, y);
        for (let t = 0; t < w; t += 5) k.quadraticCurveTo(x + t + 1, y - (r() < .18 ? 15 : 8) * r() - 2, x + t + 5, y + (r() < .1 ? 7 : 0));
        k.stroke();
      }
      x += w + 9;
    }
  }
  return k.getImageData(0, 0, W, H).data;
}
/** Éclaboussure d'encre : gouttes effilées, jamais une étoile régulière. */
export function splash(s: S, x: number, y: number, R: number, col: string, seed: number) {
  const r = rng(seed);
  let d = '';
  const n = 22;
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.283 + (r() - .5) * .2, a2 = a + 3.14 / n, l = R * (i % 3 ? .55 + r() * .35 : .95 + r() * .55);
    d += `${i ? 'L' : 'M'}${x + Math.cos(a - .09) * R * .4} ${y + Math.sin(a - .09) * R * .4} Q${x + Math.cos(a) * l * .6} ${y + Math.sin(a) * l * .6} ${
      x + Math.cos(a) * l
    } ${y + Math.sin(a) * l} Q${x + Math.cos(a + .05) * l * .55} ${y + Math.sin(a + .05) * l * .55} ${x + Math.cos(a2) * R * .38} ${
      y + Math.sin(a2) * R * .38
    }`;
  }
  black(s, P(d + 'Z'), col);
  for (let i = 0; i < R * .5; i++) {
    const a = r() * 6.283, D = R * (1 + r() * 1.3), q = 1 + r() * r() * 7;
    black(s, el(x + Math.cos(a) * D, y + Math.sin(a) * D * .85, q, q * (.6 + r() * .4), a), col);
  }
}
/** Coup de pinceau sec le long d'un arc. */
export function brush(s: S, c0: number[], w0: number, w1: number, col: string, seed: number, n = 26) {
  const r = rng(seed);
  const [x0, y0, x1, y1, x2, y2, x3, y3] = c0;
  const B = (t: number, a: number, b: number, c: number, d: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
  for (let i = 0; i < n; i++) {
    const o = (i / (n - 1) - .5) * 2;
    let t = r() * .12 * (1 + Math.abs(o) * 2);
    const e = 1 - r() * .1;
    while (t < e) {
      const L = .12 + r() * .5;
      const pts = [];
      for (let u = t; u < Math.min(e, t + L); u += .02) {
        const px = B(u, x0, x1, x2, x3),
          py = B(u, y0, y1, y2, y3),
          qx = B(u + .01, x0, x1, x2, x3) - px,
          qy = B(u + .01, y0, y1, y2, y3) - py,
          h = Math.hypot(qx, qy) || 1,
          w = (w0 + (w1 - w0) * u) * Math.sin(Math.PI * Math.min(1, .12 + u * .82)) * o;
        pts.push([px - qy / h * w, py + qx / h * w]);
      }
      if (pts.length > 1) line(s, P('M' + pts.map((q) => q.join(' ')).join('L')), 1.6 + r() * 3.2, col);
      t += L + r() * .07;
    }
  }
}
export function pine(s: S, x: number, y: number, h: number, col = ['#8fa06a', '#66794a', '#2f4030']) {
  sh(s, P(`M${x - 3} ${y} L${x - 2} ${y - h * .3} L${x + 3} ${y - h * .3} L${x + 4} ${y}Z`), ['#a98560', '#7a5a3e', '#3c281c'], 2);
  for (let i = 3; i >= 0; i--) {
    const t = y - h + i * h * .19, w = h * (.11 + i * .06), b = t + h * .33;
    sh(
      s,
      P(`M${x} ${t} L${x - w * .5} ${b - h * .1} L${x - w} ${b} L${x - w * .55} ${b - h * .03} L${x - w * .2} ${b + h * .02} L${x + w * .2} ${b - h * .03} L${
        x + w * .5
      } ${b + h * .02} L${x + w} ${b} L${x + w * .5} ${b - h * .1}Z`),
      col,
      h * .07,
    );
  }
}
export function cloud(s: S, x: number, y: number, k: number, col = '#e9d6ae') {
  s.save();
  s.translate(x, y);
  s.scale(k);
  const p = P('M-120 20 C-150 10 -130 -22 -100 -14 C-100 -46 -50 -56 -36 -30 C-20 -66 40 -58 40 -24 C64 -44 104 -26 92 2 C124 -4 134 24 108 26Z');
  cut(s, p);
  wash(s, p, col);
  line(s, p, 2);
  for (
    const d of [
      'M-88 -8 C-84 -26 -60 -26 -60 -10 C-62 0 -74 -2 -72 -10',
      'M-14 -18 C-8 -40 24 -36 22 -16 C18 -4 4 -8 8 -18',
      'M58 -4 C62 -20 84 -16 80 -2',
      'M-96 12 L-20 12',
      'M-60 19 L60 19',
      'M4 8 L84 10',
    ]
  ) line(s, P(d), 1.5);
  s.restore();
}
export function mountain(s: S, x: number, y: number, w: number, h: number, col = '#c49a6c', snow = true) {
  const p = P(
    `M${x - w} ${y} L${x - w * .62} ${y - h * .4} L${x - w * .5} ${y - h * .38} L${x - w * .2} ${y - h * .82} L${x - w * .12} ${y - h * .8} L${x} ${y - h} L${
      x + w * .18
    } ${y - h * .7} L${x + w * .26} ${y - h * .72} L${x + w * .5} ${y - h * .4} L${x + w * .62} ${y - h * .42} L${x + w} ${y}Z`,
  );
  cut(s, p);
  wash(s, p, col);
  const d = P(
    `M${x} ${y - h} L${x + w * .18} ${y - h * .7} L${x + w * .26} ${y - h * .72} L${x + w * .5} ${y - h * .4} L${x + w * .62} ${y - h * .42} L${x + w} ${y} L${
      x + w * .1
    } ${y} L${x + w * .2} ${y - h * .3} L${x - w * .02} ${y - h * .42} L${x + w * .06} ${y - h * .7}Z`,
  );
  wash(s, d, mix(col, '#5e4038', .42));
  hatch(s, d, 6, 1.4, true);
  if (snow) {
    const n = P(
      `M${x - w * .2} ${y - h * .82} L${x - w * .12} ${y - h * .8} L${x} ${y - h} L${x + w * .12} ${y - h * .8} L${x + w * .05} ${y - h * .72} L${x} ${
        y - h * .78
      } L${x - w * .07} ${y - h * .68} L${x - w * .14} ${y - h * .74} L${x - w * .24} ${y - h * .68}Z`,
    );
    wash(s, n, '#fff6e4');
  }
  for (const [a, b, c] of [[-.4, .3, .2], [-.3, .46, .2], [-.55, .2, .14], [-.14, .56, .18]]) {
    line(s, P(`M${x + w * a} ${y - h * b} L${x + w * (a - c * .5)} ${y - h * (b - c)}`), 1.4);
  }
  line(s, p, 2.4);
}
export function ground(s: S, y: number, col: string, seed: number, pebble = true) {
  const r = rng(seed);
  const p = P(`M0 ${y + 4} C200 ${y - 12} 380 ${y + 10} 600 ${y} S1000 ${y - 8} 1200 ${y + 6} L1200 675 L0 675Z`);
  cut(s, p);
  wash(s, p, col);
  line(s, P(`M0 ${y + 4} C200 ${y - 12} 380 ${y + 10} 600 ${y} S1000 ${y - 8} 1200 ${y + 6}`), 2.2);
  for (let i = 0; i < 110; i++) {
    const x = r() * W, z = y + 10 + r() * (640 - y), l = 8 + r() * 52 * ((z - y) / 120 + .3);
    line(s, P(`M${x} ${z} Q${x + l / 2} ${z - 3} ${x + l} ${z + 1}`), .9 + r() * 1.3);
  }
  if (pebble) {
    for (let i = 0; i < 16; i++) {
      const x = r() * W, z = y + 26 + r() * 90, q = 5 + r() * 12;
      sh(
        s,
        P(`M${x - q} ${z} Q${x - q} ${z - q * .8} ${x - q * .2} ${z - q * .8} Q${x + q} ${z - q * .9} ${x + q} ${z}Z`),
        ['#efd9ae', '#bd9a6e', '#6e5038'],
        4,
      );
    }
  }
}
export function fig(s: S, d: (s: S) => void, x: number, y: number, k: number, wd = 230) {
  const e = P(`M${x - wd * k} ${y - 2} Q${x} ${y - 30 * k} ${x + wd * k} ${y - 2} Q${x} ${y + 34 * k} ${x - wd * k} ${y - 2}Z`);
  wash(s, e, '#8d6a4a');
  hatch(s, e, 4.6, 1.6);
  hatch(s, e, 6.5, 1.3, true);
  const t = new Planche();
  t.translate(x, y);
  t.scale(k);
  d(t);
  for (const [name, points] of Object.entries(t.marks)) (s.marks[name] ??= []).push(...points);
  const flat = (z: Canvas) => {
    const n = createCanvas(W, H);
    (n.getContext('2d')).putImageData(z.getContext('2d').getImageData(0, 0, W, H), 0, 0);
    return n;
  };
  const tC = flat(t.C), tL = flat(t.L);
  const m = createCanvas(W, H), q = m.getContext('2d');
  q.drawImage(tC, 0, 0);
  q.drawImage(tL, 0, 0);
  const base = createCanvas(W, H), b = base.getContext('2d');
  b.drawImage(m, 0, 0);
  const sil = (col: string) => {
    const z = createCanvas(W, H), n = z.getContext('2d');
    n.drawImage(m, 0, 0);
    n.globalCompositeOperation = 'source-in';
    n.fillStyle = col;
    n.fillRect(0, 0, W, H);
    return flat(z);
  };
  // halo de papier, puis contour plus gras en bas à droite
  const hal = sil('#fff');
  for (let i = 0; i < 16; i++) s.l.drawImage(hal, Math.cos(i * .393) * 6.5, Math.sin(i * .393) * 6.5);
  const o = sil(INK);
  for (let i = 0; i < 14; i++) s.l.drawImage(o, Math.cos(i * .449) * 1.6 + .9, Math.sin(i * .449) * 1.6 + .9);
  s.l.drawImage(hal, 0, 0);
  s.c.drawImage(hal, 0, 0);
  s.m.globalCompositeOperation = 'destination-out';
  s.m.drawImage(hal, 0, 0);
  s.m.globalCompositeOperation = 'source-over';
  s.c.drawImage(tC, 0, 0);
  s.l.drawImage(tL, 0, 0);
}
export const BLUE = '#3560a8', ORG = '#dd5a30', ROSE = '#b8606c', GRN = '#6b9465';
const LEAF = P('M0 1 C-3 -3 -9 -1 -11 -6 C-8 -7 -7 -9 -6 -11 C-3 -11 -2 -15 0 -19 C2 -15 3 -11 6 -11 C7 -9 8 -7 11 -6 C9 -1 3 -3 0 1Z');
export function leaf(s: S, x: number, y: number, a: number, z: number, col: string) {
  s.save();
  s.translate(x, y);
  s.rotate(a);
  s.scale(z);
  if (col === 'or') gold(s, LEAF, 0, -9, 11);
  else {
    cut(s, LEAF);
    wash(s, LEAF, col);
    line(s, LEAF, 1.5);
    line(s, P('M0 0 L0 -13 M0 -5 L-6 -7 M0 -5 L6 -7'), 1, '#fff4dc');
  }
  s.restore();
}
export function ball(s: S, x: number, y: number, q: number) {
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + .6;
    line(s, P(`M${x} ${y} L${x + Math.cos(a) * q * 2.2} ${y + Math.sin(a) * q * 2.2}`), 1);
  }
  gold(s, el(x, y, q), x, y, q);
}
type V = [number, number];
const curve = (p: V[], n = 14) => {
  const o: V[] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)];
    for (let j = 0; j < n; j++) {
      const t = j / n, t2 = t * t, t3 = t2 * t;
      o.push(
        [0, 1].map((k) => .5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3)) as V,
      );
    }
  }
  o.push(p[p.length - 1]);
  return o;
};
/** Tige de lierre effilée, avec vrilles, feuilles trilobées et besants d'or. */
export function vine(s: S, pts: V[], w0: number, seed: number, o: { col?: string; every?: number; side?: number } = {}) {
  const q = curve(pts), r = rng(seed), cols = [ORG, 'or', BLUE, GRN, 'or'], n = q.length, ev = o.every ?? 7;
  const A = (i: number) => {
    const a = q[Math.max(0, i - 1)], b = q[Math.min(n - 1, i + 1)];
    return Math.atan2(b[1] - a[1], b[0] - a[0]);
  };
  for (let i = ev; i < n - 1; i += ev) {
    const [x, y] = q[i],
      k = (i / ev | 0) % 2 ? 1 : -1,
      sd = o.side ?? k,
      a = A(i) + sd * (1.1 + r() * .3),
      l = 17 + r() * 11,
      ex = x + Math.cos(a) * l,
      ey = y + Math.sin(a) * l,
      c = cols[(i / ev | 0) % 5];
    line(s, P(`M${x} ${y} Q${x + Math.cos(a - sd * .8) * l * .7} ${y + Math.sin(a - sd * .8) * l * .7} ${ex} ${ey}`), 1.8);
    leaf(s, ex, ey, a + 1.57 + sd * .35, 1.25, c);
    if (i % 2) ball(s, x + Math.cos(a + sd * 1.1) * l * .62, y + Math.sin(a + sd * 1.1) * l * .62, 3);
  }
  const L: string[] = [], R: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = A(i) + 1.57, w = Math.max(1.1, w0 * (1 - i / n * .86)) / 2;
    L.push(`${q[i][0] + Math.cos(a) * w} ${q[i][1] + Math.sin(a) * w}`);
    R.unshift(`${q[i][0] - Math.cos(a) * w} ${q[i][1] - Math.sin(a) * w}`);
  }
  const p = P(`M${L.join('L')}L${R.join('L')}Z`);
  cut(s, p);
  wash(s, p, o.col ?? BLUE);
  line(s, p, 1.7);
  if (w0 > 6) line(s, P('M' + q.slice(0, n * .6 | 0).map((v) => v.join(' ')).join('L')), 1.1, '#fff4dc');
}
/** Barre d'or à compartiments bleus et roses, filigranée de blanc. */
export function bar(s: S, x: number, y: number, L: number, v = false, b = 15) {
  s.save();
  s.translate(x, y);
  if (v) s.both((q) => q.transform(0, 1, 1, 0, 0, 0));
  gold(s, rr(0, -b / 2, L, b, 2), L / 2, 0, L / 2);
  const n = Math.max(1, Math.round(L / 92)), l = L / n;
  for (let i = 0; i < n; i++) {
    const X0 = i * l + 6, w = l - 12, p = rr(X0, -b / 2 + 3.6, w, b - 7.2, 1);
    cut(s, p);
    wash(s, p, [BLUE, ROSE][i % 2]);
    line(s, p, 1.2);
    let d = '';
    for (let u = X0 + 5; u < X0 + w - 6; u += 10) d += `M${u} 1.6 q2.5 -4 5 0`;
    line(s, P(d), 1.1, '#fff4dc');
  }
  s.restore();
}
/** Écoinçon étoilé d'où partent les tiges. */
export function star(s: S, x: number, y: number, R: number, col = BLUE, fn?: () => void) {
  let d = '';
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * 6.283 + .196 * 0, k = i % 2 ? R * .8 : R * 1.12;
    d += `${i ? 'L' : 'M'}${x + Math.cos(a) * k} ${y + Math.sin(a) * k}`;
  }
  gold(s, P(d + 'Z'), x, y, R);
  const e = el(x, y, R * .66);
  cut(s, e);
  wash(s, e, col);
  line(s, e, 1.5);
  if (fn) fn();
  else for (let i = 0; i < 4; i++) leaf(s, x, y, i * 1.571 + .785, R / 34, i % 2 ? ORG : 'or');
}
/** Bordure complète : barres, étoiles d'angle, lierre qui déborde dans la marge. */
export function border(s: S, x: number, y: number, w: number, h: number) {
  bar(s, x, y, w);
  bar(s, x, y + h, w);
  bar(s, x, y, h, true);
  bar(s, x + w, y, h, true);
  for (const [a, b, c] of [[x, y, BLUE], [x + w, y, ROSE], [x, y + h, ROSE], [x + w, y + h, BLUE]] as const) star(s, a, b, 19, c);
}
/** Fond de miniature : losanges bleus et or. */
export function diaper(s: S, p: Path2D, x: number, y: number, w: number, h: number, z = 30, a = '#2f5596', b = '#b04a3a') {
  s.save();
  cut(s, p);
  wash(s, p, a);
  s.clip(p);
  for (let j = 0; j <= h / z * 2 + 1; j++) {
    for (let i = -1; i <= w / z + 1; i++) {
      const X0 = x + i * z + (j % 2) * z / 2, Y0 = y + j * z / 2;
      const d = P(`M${X0} ${Y0 - z / 2 + 1.5} L${X0 + z / 2 - 1.5} ${Y0} L${X0} ${Y0 + z / 2 - 1.5} L${X0 - z / 2 + 1.5} ${Y0}Z`);
      if ((i + (j >> 1) + (j % 2 ? j : 0)) % 2 === 0 && j % 2 === 0) wash(s, d, b);
      if (j % 2) {
        s.c.fillStyle = '#e2b04a';
        s.c.fill(el(X0, Y0, z * .13));
        s.m.fill(el(X0, Y0, z * .13));
        for (let k = 0; k < 4; k++) {
          const c = k * 1.571;
          s.c.fill(el(X0 + Math.cos(c) * z * .2, Y0 + Math.sin(c) * z * .2, z * .07));
          s.m.fill(el(X0 + Math.cos(c) * z * .2, Y0 + Math.sin(c) * z * .2, z * .07));
        }
      }
    }
  }
  s.c.strokeStyle = '#dba63e';
  s.c.lineWidth = 2;
  s.m.lineWidth = 2;
  for (let i = -Math.ceil(h / z) - 1; i <= (w + h) / z + 1; i++) {
    for (const k of [1, -1]) {
      const d = P(k > 0 ? `M${x + i * z - z / 2} ${y} L${x + i * z - z / 2 + h} ${y + h}` : `M${x + i * z - z / 2} ${y} L${x + i * z - z / 2 - h} ${y + h}`);
      s.c.stroke(d);
      s.m.stroke(d);
    }
  }
  s.restore();
}
/** Bourg fortifié : église, maisons à colombages, porte et palissade. */
export function village(s: S, x: number, y: number) {
  s.save();
  s.translate(x, y);
  s.scale(1.22);
  const W0 = ['#fffaf0', '#f3e2ba', '#b3935f'], ST = ['#fbf4e4', '#d3c4a4', '#83715a'];
  const house = (x: number, y: number, w: number, h: number, d: number, c: string, smoke = false) => {
    const R = [mix(c, '#ffffff', .35), c, mix(c, '#1c0f0a', .5)], p = w * .62;
    if (smoke) {
      sh(s, rr(x + w * .5 + d * .55, y - h - p - 7, 8, 17, 1), ST, 2);
      line(s, P(`M${x + w * .5 + d * .55 + 4} ${y - h - p - 10} c-7 -7 7 -10 1 -18 c-5 -7 6 -9 3 -16`), 1.5, '#8a6a4c');
    }
    sh(s, P(`M${x + w} ${y} L${x + w} ${y - h} L${x + w + d} ${y - h - 5} L${x + w + d} ${y - 5}Z`), ['#ead3a4', '#d2b684', '#8a6c44'], 4);
    sh(s, P(`M${x} ${y} L${x} ${y - h} L${x + w / 2} ${y - h - p} L${x + w} ${y - h} L${x + w} ${y}Z`), W0, 3);
    line(
      s,
      P(`M${x + 2} ${y - h} L${x + w - 2} ${y - h} M${x + w * .5} ${y - h} L${x + w * .5} ${y - h - p * .7} M${x + w * .28} ${y - h} L${x + w * .5} ${
        y - h - p * .55
      } L${x + w * .72} ${y - h} M${x + w * .68} ${y} L${x + w * .68} ${y - h} M${x + w * .68} ${y - h * .5} L${x + w} ${y - h * .5}`),
      1.6,
    );
    const r = P(`M${x + w / 2} ${y - h - p - 3} L${x + w / 2 + d} ${y - h - p - 8} L${x + w + d + 5} ${y - h} L${x + w + 5} ${y - h + 5}Z`);
    sh(s, r, R, 5);
    for (let i = 1; i < 4; i++) line(s, P(`M${x + w / 2 + (w / 2 + 5) * i / 4} ${y - h - p - 3 + (p + 8) * i / 4} l${d} -5`), 1.1);
    line(s, P(`M${x - 4} ${y - h + 5} L${x + w / 2} ${y - h - p - 3} L${x + w + 5} ${y - h + 5}`), 4.6);
    line(s, P(`M${x - 3} ${y - h + 4} L${x + w / 2} ${y - h - p - 2} L${x + w + 4} ${y - h + 4}`), 2.2, mix(c, '#ffffff', .25));
    black(
      s,
      P(`M${x + w * .2} ${y} L${x + w * .2} ${y - h * .55} Q${x + w * .33} ${y - h * .8} ${x + w * .46} ${y - h * .55} L${x + w * .46} ${y}Z`),
      '#5a3520',
    );
    const q = rr(x + w + d * .35, y - h * .72, d * .3, h * .34, 1);
    cut(s, q);
    wash(s, q, '#f4c04e');
    line(s, q, 1.4);
    line(s, P(`M${x + w + d * .5} ${y - h * .72} L${x + w + d * .5} ${y - h * .38}`), 1);
  };
  for (const [a, c, h] of [[-88, -22, 40], [-74, -34, 44], [88, -26, 42], [74, -38, 38]]) pine(s, a, c, h);
  house(-66, -34, 24, 17, 20, '#4f7ea6');
  house(44, -32, 22, 16, 18, '#c98a34');
  // église
  sh(s, P('M6 -24 L6 -52 L46 -57 L46 -29Z'), ST, 4);
  sh(s, P('M-2 -70 L36 -75 L52 -54 L8 -48Z'), ['#8fb0dc', '#4a6fa8', '#1d3768'], 5);
  for (const a of [17, 29, 40]) {
    const q = P(`M${a - 3} -33 L${a - 3} -43 Q${a} -49 ${a + 3} -44 L${a + 3} -34Z`);
    cut(s, q);
    wash(s, q, '#f4c04e');
    line(s, q, 1.3);
  }
  sh(s, rr(-16, -84, 24, 62, 1), ST, 4);
  sh(s, P('M-20 -83 L-4 -122 L12 -83Z'), ['#8fb0dc', '#4a6fa8', '#1d3768'], 4);
  line(s, P('M-4 -122 L-4 -135 M-9 -130 L1 -130'), 2.2);
  black(s, P('M-9 -64 L-9 -73 Q-4 -80 1 -73 L1 -64Z'));
  const ro = el(-4, -51, 5.4);
  cut(s, ro);
  wash(s, ro, '#b5434a');
  line(s, ro, 1.5);
  line(s, P('M-4 -56 L-4 -46 M-9 -51 L1 -51'), 1);
  black(s, P('M-9 -22 L-9 -32 Q-4 -39 1 -32 L1 -22Z'), '#5a3520');
  house(-50, -6, 30, 21, 24, '#b8453f', true);
  house(24, -4, 28, 20, 22, '#b8453f');
  // puits sur la place
  sh(s, rr(1, -14, 14, 9, 2), ST, 2);
  line(s, P('M2 -14 L2 -25 M14 -14 L14 -25'), 1.6);
  sh(s, P('M-2 -24 L8 -32 L18 -24Z'), ['#d9a070', '#9a6238', '#4a2c18'], 2);
  // palissade et porte
  const pal = (a: number, b2: number) => {
    for (let u = a; u < b2; u += 11) {
      sh(
        s,
        P(`M${u} ${9 - Math.abs(u) * .07} L${u} ${-7 - Math.abs(u) * .07} L${u + 5.5} ${-13 - Math.abs(u) * .07} L${u + 11} ${-7 - Math.abs(u) * .07} L${
          u + 11
        } ${9 - Math.abs(u) * .07}Z`),
        ['#f0d3a4', '#cda16a', '#8a6238'],
        1,
      );
    }
  };
  pal(-95, -20);
  pal(21, 94);
  for (const k of [-18, 10]) sh(s, rr(k, -22, 10, 32, 1), ['#d9b483', '#94683c', '#4a2f1a'], 3);
  sh(s, P('M-23 -21 L1 -33 L25 -21 L22 -17 L-20 -17Z'), ['#e8806a', '#b8453f', '#5c1a1a'], 3);
  line(s, P('M1 -33 L1 -48'), 2);
  sh(s, P('M2 -48 L17 -44 L2 -39Z'), ['#ffe9a0', '#dca63a', '#8a5a1c'], 2);
  line(s, P('M-7 10 Q-9 17 -14 21 M9 10 Q12 17 20 21'), 1.6, '#8a6a4c');
  s.restore();
}

const F = (hi: string, b: string, d: string) => [hi, b, d];
export function snail(s: S, x: number, y: number, k: number) {
  s.save();
  s.translate(x, y);
  s.scale(k, Math.abs(k));
  sh(
    s,
    P('M-70 0 C-50 -6 -40 -14 -30 -14 L34 -14 C48 -16 46 -46 56 -58 C64 -68 82 -62 82 -48 C82 -36 72 -34 72 -20 C70 -4 60 0 48 0Z'),
    F('#f0dcae', '#cda873', '#7d5a38'),
    6,
  );
  for (const d of ['M62 -60 Q62 -78 56 -88', 'M74 -60 Q80 -76 86 -84']) line(s, P(d), 2.6);
  for (const [a, b] of [[56, -90], [87, -86]]) sh(s, el(a, b, 4), F('#fff', ORG, '#7a2a18'), 2);
  black(s, el(74, -50, 2.4));
  line(s, P('M81 -44 Q76 -40 72 -42'), 1.6);
  sh(s, el(-2, -46, 42, 39), F('#9fbce0', BLUE, '#1d3768'), 9);
  let d = '';
  for (let t = 0; t < 15.5; t += .25) {
    const q = 39 * (1 - t / 16.4);
    d += `${t ? 'L' : 'M'}${-2 + Math.cos(t + .4) * q} ${-46 + Math.sin(t + .4) * q * .93}`;
  }
  line(s, P(d), 5, INK);
  line(s, P(d), 2.8, '#f3c968');
  s.restore();
}
export function rabbit(s: S, x: number, y: number, k: number, tool: 'lance' | 'cor' | 'plume' = 'lance') {
  s.save();
  s.translate(x, y);
  s.scale(k, Math.abs(k));
  const W1 = F('#ffffff', '#e4d8c6', '#9a8876');
  sh(s, el(-27, -34, 9, 8), W1, 3);
  for (const e of ['M-3 -112 C-20 -136 -22 -164 -12 -170 C0 -162 4 -134 6 -114Z', 'M7 -113 C2 -140 8 -168 18 -170 C26 -158 20 -132 16 -112Z']) {
    sh(s, P(e), W1, 4);
  }
  sh(s, P('M-18 -72 C-32 -46 -30 -14 -22 -10 L-26 0 L6 0 L4 -8 C6 -20 2 -26 8 -30 L12 -8 L10 0 L36 0 L26 -10 C26 -30 28 -54 18 -74Z'), W1, 8);
  sh(s, P('M-15 -84 C-22 -60 -24 -44 -28 -36 L26 -36 C22 -52 20 -66 16 -84Z'), F('#f39a6c', ORG, '#7a2a18'), 6);
  line(s, P('M-24 -46 L23 -46'), 3, '#f3c968');
  sh(s, P('M-16 -90 C-20 -112 -6 -122 10 -118 C22 -116 36 -106 36 -98 C36 -88 22 -84 12 -82 C0 -78 -12 -80 -16 -90Z'), W1, 6);
  black(s, el(14, -104, 2.8));
  black(s, el(35, -99, 2.4));
  line(s, P('M34 -94 Q28 -90 24 -91'), 1.5);
  if (tool === 'lance') {
    line(s, P('M-52 -40 L118 -84'), 6.4);
    line(s, P('M-52 -40 L118 -84'), 3.4, '#f0d9a8');
    sh(s, P('M114 -92 L146 -91 L118 -75Z'), F('#fff', '#c3cad3', '#6d7687'), 2);
    sh(s, P('M82 -76 L86 -112 L62 -104 L48 -108 L52 -68Z'), F('#8fb0dc', BLUE, '#1d3768'), 4);
  }
  if (tool === 'cor') sh(s, P('M34 -97 C60 -100 82 -112 100 -134 C112 -132 118 -112 112 -100 C86 -88 60 -88 34 -91Z'), F('#ffe9a0', '#dca63a', '#8a5a1c'), 4);
  if (tool === 'plume') {
    sh(s, P('M44 -64 C48 -92 62 -110 82 -118 C82 -96 70 -76 50 -62Z'), F('#fff', GRN, '#2f4a35'), 3);
    line(s, P('M34 -42 L76 -112'), 1.8);
  }
  sh(s, P('M-6 -76 C2 -64 20 -58 38 -58 C46 -60 46 -70 38 -72 C22 -72 14 -78 8 -84Z'), F('#f39a6c', ORG, '#7a2a18'), 4);
  sh(s, el(43, -64, 6.5), W1, 2);
  s.restore();
}
/** Phylactère : ruban déroulé portant un titre. */
export function phyl(s: S, x: number, y: number, w: number, h: number) {
  for (const k of [-1, 1]) {
    sh(
      s,
      P(`M${x + k * (w / 2 - 16)} ${y + 10} L${x + k * (w / 2 + 30)} ${y + 12} L${x + k * (w / 2 + 17)} ${y + h / 2 + 11} L${x + k * (w / 2 + 30)} ${
        y + h + 10
      } L${x + k * (w / 2 - 16)} ${y + h + 10}Z`),
      ['#f1dfb6', '#d5b47c', '#8c6a40'],
      6,
    );
  }
  sh(s, P(`M${x - w / 2} ${y + 3} Q${x} ${y - 7} ${x + w / 2} ${y + 3} L${x + w / 2} ${y + h} Q${x} ${y + h - 10} ${x - w / 2} ${y + h}Z`), [
    '#fffaf0',
    '#fbf0d6',
    '#c7a878',
  ], 5);
  line(
    s,
    P(`M${x - w / 2 + 7} ${y + 9} Q${x} ${y - 1} ${x + w / 2 - 7} ${y + 9} M${x - w / 2 + 7} ${y + h - 7} Q${x} ${y + h - 17} ${x + w / 2 - 7} ${y + h - 7}`),
    1.1,
    ORG,
  );
}
/** Arche de miniature : fond losangé, colonnettes, sol dallé. */
export function niche(s: S, x: number, y: number, ww: number, h: number) {
  const p = P(
    `M${x} ${y + h} L${x} ${y + ww * .42} C${x} ${y + ww * .1} ${x + ww * .3} ${y + 6} ${x + ww / 2} ${y - 14} C${x + ww * .7} ${y + 6} ${x + ww} ${
      y + ww * .1
    } ${x + ww} ${y + ww * .42} L${x + ww} ${y + h}Z`,
  );
  s.save();
  gold(s, p, x + ww / 2, y + h / 2, ww / 2);
  s.restore();
  const i = 11,
    q = P(
      `M${x + i} ${y + h - i} L${x + i} ${y + ww * .42} C${x + i} ${y + ww * .15} ${x + ww * .32} ${y + 20} ${x + ww / 2} ${y + 3} C${x + ww * .68} ${y + 20} ${
        x + ww - i
      } ${y + ww * .15} ${x + ww - i} ${y + ww * .42} L${x + ww - i} ${y + h - i}Z`,
    );
  diaper(s, q, x, y - 20, ww, h + 20, 34, '#2f5596', '#8d3b4a');
  s.save();
  s.clip(q);
  const f = P(`M${x} ${y + h - 64} L${x + ww} ${y + h - 64} L${x + ww} ${y + h} L${x} ${y + h}Z`);
  cut(s, f);
  wash(s, f, '#d8bd8a');
  line(s, f, 2);
  for (let k = -6; k <= 6; k++) line(s, P(`M${x + ww / 2 + k * 26} ${y + h - 64} L${x + ww / 2 + k * 52} ${y + h}`), 1.2, '#7a5238');
  line(s, P(`M${x} ${y + h - 42} L${x + ww} ${y + h - 42}`), 1.2, '#7a5238');
  s.restore();
  line(s, q, 2.2);
  for (const k of [-1, 1]) {
    const cx = x + ww / 2 + k * (ww / 2 - 3);
    sh(s, rr(cx - 9, y + ww * .42, 18, h - ww * .42 - 6, 2), ['#fff8e6', '#e9d3a6', '#a07c50'], 5);
    sh(s, rr(cx - 14, y + ww * .42 - 12, 28, 16, 3), ['#ffe9a0', '#dca63a', '#8a5a1c'], 3);
    sh(s, rr(cx - 14, y + h - 14, 28, 16, 3), ['#ffe9a0', '#dca63a', '#8a5a1c'], 3);
  }
  for (const k of [-1, 1]) leaf(s, x + ww / 2 + k * ww * .36, y + ww * .09, k * .7, 1.5, k < 0 ? ORG : GRN);
  leaf(s, x + ww / 2, y - 12, 0, 1.7, 'or');
}

export function halo(s: S, x: number, y: number, R: number, col: string, seed: number) {
  const r = rng(seed);
  s.c.globalAlpha = .22;
  for (let i = 0; i < 16; i++) wash(s, el(x + (r() - .5) * R * 1.1, y + (r() - .5) * R, R * (.35 + r() * .4), R * (.3 + r() * .35), r() * 3), col);
  s.c.globalAlpha = 1;
}

/** Cartouche à angles rentrants, filet double. */
export function panel(s: S, x: number, y: number, w: number, h: number, col = '#f9edcf') {
  const c = (i: number, q = 11) =>
    `M${x + i + q} ${y + i} L${x + w - i - q} ${y + i} Q${x + w - i - q} ${y + i + q} ${x + w - i} ${y + i + q} L${x + w - i} ${y + h - i - q} Q${
      x + w - i - q
    } ${y + h - i - q} ${x + w - i - q} ${y + h - i} L${x + i + q} ${y + h - i} Q${x + i + q} ${y + h - i - q} ${x + i} ${y + h - i - q} L${x + i} ${
      y + i + q
    } Q${x + i + q} ${y + i + q} ${x + i + q} ${y + i}Z`;
  const p = P(c(0));
  cut(s, p);
  wash(s, p, col);
  line(s, p, 2.4);
  line(s, P(c(5)), 1, '#a5835c');
  for (const [a, b] of [[x + w / 2, y], [x + w / 2, y + h]]) {
    const d = P(`M${a - 7} ${b} L${a} ${b - 6} L${a + 7} ${b} L${a} ${b + 6}Z`);
    cut(s, d);
    wash(s, d, ORG);
    line(s, d, 1.5);
  }
}
