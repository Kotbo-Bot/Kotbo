// Moteur de gravure : deux calques, couleur (lavis) et encre (trait), réunis à l'impression.
import { createCanvas, Path2D, type SKRSContext2D } from '@napi-rs/canvas';
export { createCanvas, Path2D };
export const W = 1200, H = 800, INK = '#3b2218', RED = '#b0322a';
export type X = SKRSContext2D;
export const P = (d: string) => new Path2D(d);
export function el(x: number, y: number, rx: number, ry = rx, rot = 0) {
  const p = new Path2D();
  p.ellipse(x, y, rx, ry, rot, 0, 7);
  return p;
}
export function rr(x: number, y: number, w: number, h: number, r: number) {
  const p = new Path2D();
  p.roundRect(x, y, w, h, r);
  return p;
}
export function rng(s: number) {
  return () => {
    s |= 0;
    s = s + 0x6D2B79F5 | 0;
    let t = Math.imul(s ^ s >>> 15, 1 | s);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const hx = (h: string) => {
  h = h.length === 4 ? '#' + [...h.slice(1)].map((q) => q + q).join('') : h;
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
};
export const mix = (a: string, b: string, t: number) => {
  const A = hx(a), B = hx(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
/** Une planche : les transformations s'appliquent aux deux calques. */
export class Sheet {
  C = createCanvas(W, H);
  L = createCanvas(W, H);
  c = this.C.getContext('2d');
  l = this.L.getContext('2d');
  M = createCanvas(W, H);
  m = this.M.getContext('2d');
  k = 1;
  st: number[] = [];
  /** Points relevés pendant le dessin, dans le repère de la planche : `[x, y, échelle, angle]`. */
  marks: Record<string, [number, number, number, number][]> = {};
  mark(name: string, x: number, y: number, k = 1) {
    const { a, b, c, d, e, f } = this.c.getTransform();
    (this.marks[name] ??= []).push([a * x + c * y + e, b * x + d * y + f, k * Math.hypot(a, b), Math.atan2(b, a)]);
  }
  both(fn: (q: X) => void) {
    fn(this.c);
    fn(this.l);
    fn(this.m);
  }
  save() {
    this.both((q) => q.save());
    this.st.push(this.k);
  }
  restore() {
    this.both((q) => q.restore());
    this.k = this.st.pop()!;
  }
  translate(x: number, y: number) {
    this.both((q) => q.translate(x, y));
  }
  rotate(a: number) {
    this.both((q) => q.rotate(a));
  }
  scale(a: number, b = a) {
    this.both((q) => q.scale(a, b));
    this.k *= Math.abs(a);
  }
  clip(p: Path2D) {
    this.both((q) => q.clip(p));
  }
}
export type S = Sheet;
const tone = (h: string) => mix(h, '#c2a07c', .2);
export const lum = (h: string) => {
  if (h[0] !== '#') return 1;
  const [a, b, c] = hx(h);
  return (a * .3 + b * .59 + c * .11) / 255;
};
export function cut(s: S, p: Path2D) {
  s.m.globalCompositeOperation = 'destination-out';
  s.m.fill(p);
  s.m.globalCompositeOperation = 'source-over';
  s.l.fillStyle = '#fff';
  s.l.fill(p);
}
export function wash(s: S, p: Path2D, col: string) {
  s.c.fillStyle = col;
  s.c.fill(p);
}
export function line(s: S, p: Path2D, w = 2, col = INK) {
  if (col !== '#fff' && lum(col) > .8) {
    s.c.strokeStyle = col;
    s.c.lineWidth = w / s.k;
    s.c.lineCap = 'round';
    s.c.lineJoin = 'round';
    s.c.stroke(p);
    col = '#fff';
  }
  s.l.strokeStyle = col;
  s.l.lineWidth = w / s.k;
  s.l.lineCap = 'round';
  s.l.lineJoin = 'round';
  s.l.stroke(p);
}
export function black(s: S, p: Path2D, col = INK) {
  if (lum(col) > .8) {
    wash(s, p, col);
    col = '#fff';
  }
  s.l.fillStyle = col;
  s.l.fill(p);
}
/** Hachures en arcs, d'épaisseur changeante : elles suivent le volume au lieu de le barrer. */
export function hatch(s: S, p: Path2D, gap: number, w: number, cross = false, cx = -900, cy = -500) {
  const l = s.l;
  l.save();
  l.clip(p);
  l.strokeStyle = INK;
  const g = gap / s.k;
  const X0 = cross ? 900 : cx, Y0 = cross ? -700 : cy;
  const D = Math.hypot(X0, Y0);
  const span = 700 / s.k;
  let i = 0;
  for (let r = D - span; r < D + span; r += g) {
    i++;
    // Un dessin très réduit s'étend au-delà du centre des arcs.
    if (r < 0) continue;
    l.lineWidth = w / s.k * (.75 + .5 * ((i * 7) % 5) / 5);
    l.beginPath();
    const a = Math.atan2(-Y0, -X0);
    l.arc(X0, Y0, r, a - .75, a + .75);
    l.stroke();
  }
  l.restore();
}
export function f(s: S, p: Path2D, col: string) {
  cut(s, p);
  if (col[0] !== '#') return;
  if (lum(col) < .24) black(s, p);
  else wash(s, p, tone(col));
}
export function st(s: S, p: Path2D, col: string, w: number) {
  const c = s.c;
  if (w >= 7) {
    s.l.save();
    line(s, p, w * s.k + 4.2);
    line(s, p, w * s.k, '#fff');
    s.l.restore();
    c.strokeStyle = tone(col);
    c.lineWidth = w;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.stroke(p);
  } else line(s, p, Math.min(2.2, .9 + w * .28));
}
/** Volume : lavis, ombre au lavis, hachures croisées dans le creux, contour plus gras côté ombre. */
export function sh(s: S, p: Path2D, [hi, b, d]: string[], o = 9, _ = 5) {
  const c = s.c, l = s.l, B = tone(b), oo = Math.max(o, 6 / s.k);
  c.save();
  c.clip(p);
  c.fillStyle = mix(B, tone(d), .62);
  c.fill(p);
  c.save();
  c.translate(-oo * 1.1, -oo * .9);
  c.fillStyle = B;
  c.fill(p);
  c.restore();
  c.save();
  c.translate(-oo * 2.6, -oo * 2.2);
  c.globalAlpha = .55;
  c.fillStyle = mix(B, tone(hi), .7);
  c.fill(p);
  c.restore();
  c.globalAlpha = .3;
  c.strokeStyle = tone(d);
  c.lineWidth = 5 / s.k;
  c.stroke(p);
  c.restore();
  cut(s, p);
  l.save();
  l.clip(p);
  const band = (k: number, fn: () => void) => {
    l.save();
    const q = new Path2D();
    q.rect(-3000, -3000, 6000, 6000);
    q.addPath(p, { a: 1, b: 0, c: 0, d: 1, e: -oo * k, f: -oo * k * .85 });
    l.clip(q, 'evenodd');
    fn();
    l.restore();
  };
  if (o * s.k > 8) band(.5, () => hatch(s, p, 6, 1.1, true));
  if (o * s.k > 2.6) band(1.15, () => hatch(s, p, 5, 1.25));
  if (o * s.k > 14) band(1.9, () => hatch(s, p, 10, .9));
  l.restore();
  // le trait : fin côté lumière, plein côté ombre
  line(s, p, 1.9);
  l.save();
  l.clip(p);
  l.translate(-1.1 / s.k, -1 / s.k);
  line(s, p, 3.4);
  l.restore();
}
// ───────── bruit et tirage
export const tab = (() => {
  const r = rng(99);
  return Float32Array.from({ length: 65536 }, () => r());
})();
export const vn = (x: number, y: number) => {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  const g = (p: number, q: number) => tab[(p & 255) + (q & 255) * 256];
  return (g(i, j) * (1 - a) + g(i + 1, j) * a) * (1 - b) + (g(i, j + 1) * (1 - a) + g(i + 1, j + 1) * a) * b;
};
