// Le livre lui-même : bureau, reliure de cuir, tranche et double page bombée.
import { black, createCanvas, cut, el, H, INK, line, P, RED, rng, rr, sh, type Sheet, vn, W, wash, type X } from './ink.ts';
import { gold, verso } from './decor.ts';
type S = Sheet;
type Layer = Uint8ClampedArray;
export const PX0 = 52, PX1 = 1128, PY0 = 34, PY1 = 742, GX = 590;
export type Icon =
  | 'sword'
  | 'map'
  | 'beast'
  | 'scroll'
  | 'hero'
  | 'coin'
  | 'fish'
  | 'flag'
  | 'book'
  | 'heart'
  | 'shield'
  | 'boot'
  | 'star'
  | 'bolt'
  | 'ring'
  | 'lock';
export function icon(s: S, t: Icon, x: number, y: number, k = 1) {
  s.save();
  s.translate(x, y);
  s.scale(k);
  const A = ['#fff', '#c3cad3', '#6d7687'],
    G = ['#ffe9a0', '#dca63a', '#8a5a1c'],
    K = ['#e8605a', '#a8272f', '#5a1024'],
    L = ['#b98a60', '#7d573a', '#3e291b'],
    B = ['#8fb0d0', '#3f6795', '#1f3558'],
    V = ['#a9c07a', '#6f8f45', '#34502a'];
  if (t === 'sword') {
    s.rotate(.7);
    sh(s, P('M-3.5 6 L-4 -17 L0 -24 L4 -17 L3.5 6Z'), A, 3);
    sh(s, P('M-11 5 L11 5 L10 10 L-10 10Z'), G, 2);
    sh(s, rr(-2.5, 10, 5, 10, 2), L, 2);
    sh(s, el(0, 22, 4), K, 2);
  }
  if (t === 'map') {
    sh(s, P('M-20 -13 L-7 -18 L7 -13 L20 -18 L20 13 L7 18 L-7 13 L-20 18Z'), ['#fff6dc', '#e8d09c', '#a9824c'], 4);
    line(s, P('M-7 -18 L-7 13 M7 -13 L7 18'), 1.4);
    line(s, P('M-15 8 L-11 3 M-4 2 L1 4 M4 0 L10 -5'), 2.4, RED);
    line(s, P('M11 -11 L17 -5 M17 -11 L11 -5'), 2.6, RED);
  }
  if (t === 'beast') {
    sh(
      s,
      P('M-12 -10 C-24 -14 -22 -24 -17 -25 C-16 -18 -10 -16 -6 -15Z M12 -10 C24 -14 22 -24 17 -25 C16 -18 10 -16 6 -15Z'),
      ['#fff', '#e2cfae', '#94806c'],
      2,
    );
    sh(s, P('M-15 -8 C-14 -20 14 -20 15 -8 C15 2 9 6 8 14 L-8 14 C-9 6 -15 2 -15 -8Z'), ['#fff8e4', '#e7d3a6', '#9d7f52'], 5);
    black(s, el(-6.5, -4, 4.2, 5, .2));
    black(s, el(6.5, -4, 4.2, 5, -.2));
    black(s, P('M0 1 L-2.6 6 L2.6 6Z'));
    line(s, P('M-4 9 L-4 14 M0 9 L0 14 M4 9 L4 14'), 1.5);
  }
  if (t === 'scroll') {
    sh(s, P('M-13 -16 L13 -16 L13 15 L-13 15Z'), ['#fff6dc', '#e8d09c', '#a9824c'], 4);
    sh(s, rr(-18, -21, 36, 8, 4), ['#fff6dc', '#dcc088', '#94703e'], 3);
    sh(s, rr(-18, 12, 36, 8, 4), ['#fff6dc', '#dcc088', '#94703e'], 3);
    line(s, P('M-8 -8 L8 -8 M-8 -2 L7 -2 M-8 4 L3 4'), 1.5);
    sh(s, el(9, 6, 4.5), K, 2);
  }
  if (t === 'hero' || t === 'shield') {
    sh(s, P('M-16 -18 Q0 -25 16 -18 Q19 9 0 23 Q-19 9 -16 -18Z'), G, 3);
    sh(s, P('M-11 -14 Q0 -19 11 -14 Q13 6 0 16 Q-13 6 -11 -14Z'), t === 'hero' ? B : K, 4);
    sh(s, P('M0 -11 L3 -3 L10 -1 L3 2 L0 11 L-3 2 L-10 -1 L-3 -3Z'), G, 1);
  }
  if (t === 'coin') {
    for (const [a, b] of [[7, 9], [-8, 5], [2, -6]]) {
      sh(s, el(a, b, 12, 10), G, 3);
      line(s, el(a, b, 7.5, 6), 1.2);
    }
  }
  if (t === 'fish') {
    sh(s, P('M-20 0 C-10 -14 8 -12 13 -2 L23 -11 L21 0 L23 11 L13 3 C8 13 -10 13 -20 0Z'), B, 4);
    black(s, el(-11, -2, 2));
    line(s, P('M-4 -7 Q0 0 -4 7 M2 -5 Q5 0 2 5'), 1.3);
  }
  if (t === 'flag') {
    line(s, P('M-12 -23 L-12 23'), 3.4);
    sh(s, P('M-11 -21 C-2 -26 6 -14 19 -20 L14 -8 L19 3 C6 8 -2 -3 -11 2Z'), K, 4);
  }
  if (t === 'heart') sh(s, P('M0 18 C-24 2 -20 -18 -8 -17 C-3 -17 0 -13 0 -9 C0 -13 3 -17 8 -17 C20 -18 24 2 0 18Z'), K, 5);
  if (t === 'boot') sh(s, P('M-8 -20 L7 -20 L7 2 C16 4 21 8 20 16 L-10 16Z'), L, 4);
  if (t === 'star') sh(s, P('M0 -21 L6 -7 L21 -6 L9 4 L13 19 L0 10 L-13 19 L-9 4 L-21 -6 L-6 -7Z'), G, 4);
  if (t === 'ring') {
    line(s, el(0, 6, 13), 9);
    line(s, el(0, 6, 13), 5, '#e2b04a');
    sh(s, P('M-9 -14 L-5 -21 L5 -21 L9 -14 L0 -4Z'), B, 3);
  }
  if (t === 'lock') {
    line(s, P('M-9 -2 L-9 -10 C-9 -24 9 -24 9 -10 L9 -2'), 8);
    line(s, P('M-9 -2 L-9 -10 C-9 -24 9 -24 9 -10 L9 -2'), 4, '#d5dae2');
    sh(s, rr(-15, -4, 30, 24, 3), G, 4);
    black(s, el(0, 6, 3.6));
    black(s, P('M-1.8 7 L1.8 7 L3 14 L-3 14Z'));
  }
  if (t === 'bolt') sh(s, P('M4 -22 L-13 4 L-2 4 L-5 22 L13 -6 L2 -6Z'), G, 3);
  s.restore();
}
/** Fond l'illustration dans la page, comme un lavis qui s'arrête. */
export function fade(s: S, x0: number, y0: number, x1: number, y1: number, q = 46) {
  for (const c of [s.c, s.l]) {
    const I = c.getImageData(0, 0, W, H), D = I.data;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4 + 3;
        if (!D[i]) continue;
        const e = Math.min(x - x0, x1 - x, y - y0, y1 - y) + (vn(x / 30, y / 30) - .5) * q * 1.1 + (vn(x / 7, y / 7) - .5) * 9;
        D[i] = e <= 0 ? 0 : e < q * .5 ? D[i] * (e / (q * .5)) : D[i];
      }
    }
    c.putImageData(I, 0, 0);
  }
}
/** Tirage : le bureau, la reliure, la tranche, puis la double page bombée. */
export function printBook(s: S) {
  const MA = s.m.getImageData(0, 0, W, H).data,
    C = s.c.getImageData(0, 0, W, H).data,
    L = s.l.getImageData(0, 0, W, H).data,
    VE = verso(),
    tint = [246, 231, 198];
  const out = createCanvas(W, H), k = out.getContext('2d'), O = k.createImageData(W, H), D = O.data;
  const S4 = (Q: Layer, x: number, y: number, c: number) => {
    x = Math.max(0, Math.min(W - 1.01, x));
    y = Math.max(0, Math.min(H - 1.01, y));
    const i = x | 0, j = y | 0, u = x - i, v = y - j, a = (j * W + i) * 4 + c;
    return (Q[a] * (1 - u) + Q[a + 4] * u) * (1 - v) + (Q[a + W * 4] * (1 - u) + Q[a + W * 4 + 4] * u) * v;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4,
        u = Math.min(1.1, Math.abs(x - GX) / 538),
        dip = 15 * Math.exp(-u * 11) + 7 * u * u - 2,
        Y = y - dip,
        fine = vn(x / 2.1, y / 2.6),
        fib = vn(x / 17, y / 1.6);
      const cand = 1.16 - Math.hypot(x + 40, (y + 40) * 1.15) / 1750; // lumière de la bougie
      const tear = 3 + vn(x / 40 + 5, y / 40) * 5 + (vn(x / 8, y / 8) - .5) * 4 + Math.max(0, vn(x / 80 + 60, y / 80 + 20) - .74) * 46;
      const raw = Math.min(x - PX0, PX1 - x, Y - PY0, PY1 - Y), ed = raw - tear;
      let R = 0, G = 0, B = 0, page = ed >= 0;
      if (page) {
        let pg = .95 + vn(x / 210 + 7, y / 210) * .09 - .05 * (vn(x / 46, y / 46) - .5) + .045 * (fine - .5) + .03 * (fib - .5);
        const soft = ed + (vn(x / 36 + 8, y / 36) - .5) * 44;
        if (soft < 70) pg -= (1 - Math.max(soft, 0) / 70) ** 1.7 * .2;
        if (ed < 1.8) pg += .14;
        else if (ed < 7) pg -= .12 * (1 - (ed - 1.8) / 5.2);
        const stn = vn(x / 130 + 40, y / 130 + 9);
        if (stn > .68) pg -= (stn - .68) * .3;
        const sp = vn(x / 5.2 + 90, y / 5.2);
        if (sp > .87 && vn(x / 70, y / 70 + 33) > .5) pg -= (sp - .87) * 1.1;
        const gd = x - GX - (vn(3, y / 70) - .5) * 2;
        pg *= 1 - .62 * Math.exp(-Math.abs(gd) / (gd < 0 ? 20 : 27)) + .055 * Math.exp(-(((Math.abs(gd) - 118) / 70) ** 2)); // creux et bombé
        pg -= S4(VE, x, Y * 675 / H, 3) / 255 * .05 * vn(x / 40, y / 40 + 3) * 1.5;
        R = tint[0] * pg;
        G = tint[1] * (pg - (1 - pg) * .06);
        B = tint[2] * (pg - (1 - pg) * .22);
        const dx = (vn(x / 33 + 3, y / 33) - .5) * 2 + (vn(x / 9, y / 9 + 50) - .5) * .7,
          dy = (vn(x / 33 + 90, y / 33 + 4) - .5) * 2 + (vn(x / 9 + 30, y / 9) - .5) * .7;
        const worn = Math.max(0, vn(x / 3.2 + 20, y / 3.2) * .55 + vn(x / 60 + 33, y / 60) * .75 - .92) * 2;
        const cx = x + dx * 1.7 + 2,
          cy = Y + dy * 1.7 + 1.6,
          ca = S4(C, cx, cy, 3) / 255,
          c0 = S4(C, cx, cy, 0),
          c1 = S4(C, cx, cy, 1),
          c2 = S4(C, cx, cy, 2),
          shine = ca > .8 && MA[((Math.max(0, Math.min(H - 1, Y | 0))) * W + x) * 4 + 3] > 128 && c0 - c2 > 24 && c1 > c0 * .55;
        if (shine) {
          const q = (.95 + .07 * vn(x / 48, y / 48) + .05 * fine) * (1 - .5 * Math.exp(-Math.abs(gd) / 18));
          R = c0 * q;
          G = c1 * q;
          B = c2 * q;
        } else if (ca > .01) {
          const q = Math.max(0, Math.min(1, ca * (1 - Math.min(.7, worn)) * (1.06 - .3 * vn(x / 62 + 11, y / 62 + 70) - .16 * (fine - .35))));
          R *= 1 - q + q * c0 / 255;
          G *= 1 - q + q * c1 / 255;
          B *= 1 - q + q * c2 / 255;
          // un lavis posé sur un papier jauni garde sa clarté
          R = R * 1.03;
          G = G * 1.03;
          B = B * 1.03;
        }
        ink(x + dx * .62, Y + dy * .62, 1 - Math.min(.25, worn * .3));
      } else {
        const dn = Y - PY1 + tear, sd = Math.max(PX0 - x, x - PX1) + tear, up = PY0 - Y + tear, q = Math.max(dn, sd, up * 2.4);
        if (q < 21 && up < 5) { // tranche : des dizaines de feuillets inégaux
          const st = (q + (vn(x / 26, y / 26) - .5) * 2.4) / 3.1,
            fr = st - Math.floor(st),
            n = Math.floor(st),
            v = (.98 - .055 * n) * (fr < .24 ? .5 : .84 + .16 * fr) + (vn(x / 3, y / 3) - .5) * .12;
          R = 214 * v;
          G = 180 * v;
          B = 126 * v;
          if (q < 3) {
            R *= .62;
            G *= .6;
            B *= .58;
          }
        } else {
          const e = Math.max(
            18 - x,
            x - 1184,
            y - 786,
            14 - y,
            Math.hypot(Math.max(0, 46 - x), Math.max(0, 42 - y)) - 28,
            Math.hypot(Math.max(0, x - 1156), Math.max(0, 42 - y)) - 28,
            Math.hypot(Math.max(0, 46 - x), Math.max(0, y - 758)) - 28,
            Math.hypot(Math.max(0, x - 1156), Math.max(0, y - 758)) - 28,
          );
          if (e < 0) {
            const gr = .72 + .42 * vn(x / 6, y / 6) + .3 * (vn(x / 2, y / 2) - .5) + .25 * (vn(x / 60, y / 60) - .5);
            let v = gr * (e > -5 ? 1.35 + e * .05 : 1);
            const se = Math.abs(e + 9), tq = ((x + y) % 17) / 17;
            if (se < 1.8 && tq < .62) v = 1.9;
            else if (se < 3.2) v *= .55;
            if (q < 30) v *= .35 + .65 * Math.max(0, q - 21) / 9;
            R = 104 * v;
            G = 56 * v;
            B = 32 * v;
          } else {
            const pl = y / 127 + .2,
              fr = pl - Math.floor(pl),
              v = (.55 + .5 * vn(x / 110 + Math.floor(pl) * 9, y / 3.4) + .2 * (vn(x / 30, y / 1.7) - .5)) * (fr < .025 ? .25 : 1) *
                (.35 + .65 * Math.min(1, e / 15));
            R = 84 * v;
            G = 52 * v;
            B = 33 * v;
          }
        }
        const oa = S4(C, x - 5, y - 6, 3);
        if (oa > 40 && S4(C, x, y, 3) < 40) {
          R *= .6;
          G *= .6;
          B *= .6;
        }
        const ca = S4(C, x, y, 3) / 255;
        if (ca > .02) {
          const n = .88 + .2 * fine;
          R = R * (1 - ca) + S4(C, x, y, 0) * ca * n;
          G = G * (1 - ca) + S4(C, x, y, 1) * ca * n;
          B = B * (1 - ca) + S4(C, x, y, 2) * ca * n;
          if (x > PX1 - 6 && x < PX1 + 14) {
            const z = .5 + .5 * Math.max(0, x - PX1) / 14;
            R *= z;
            G *= z;
            B *= z;
          }
        }
        ink(x, y, 1);
      }
      function ink(lx: number, ly: number, kk: number) {
        const al = S4(L, lx, ly, 3) / 255;
        if (al < .01) return;
        const un = (c: number) => 255 - (255 - S4(L, lx, ly, c)) * al, r0 = un(0), g0 = un(1), b0 = un(2), a = 1 - Math.min(r0, g0, b0) / 255;
        if (a < .01) return;
        const la = Math.min(1, a * 1.12) * kk * (1 - .22 * Math.max(0, fine - .6)), z = (v: number) => Math.max(0, (v - (1 - a) * 255) / a);
        R = R * (1 - la) + z(r0) * la;
        G = G * (1 - la) + z(g0) * la;
        B = B * (1 - la) + z(b0) * la;
      }
      const li = page ? Math.min(1.04, .86 + cand * .17) : Math.max(.3, cand);
      D[i] = R * li * 1.02;
      D[i + 1] = G * li;
      D[i + 2] = B * li * .97;
      D[i + 3] = 255;
    }
  }
  k.putImageData(O, 0, 0);
  return out;
}

export function medal(s: S, x: number, y: number, R: number, bg: string, boss: boolean, d: (s: S) => void) {
  gold(s, el(x, y, R + 7), x, y, R + 7);
  if (boss) {
    for (let i = 0; i < 8; i++) {
      const a = i * .785 + .39;
      sh(s, el(x + Math.cos(a) * (R + 6), y + Math.sin(a) * (R + 6), 6), ['#fff', RED, '#5a1024'], 3);
    }
  }
  const q = el(x, y, R);
  cut(s, q);
  wash(s, q, bg);
  s.save();
  s.clip(q);
  for (let i = 0; i < 9; i++) line(s, P(`M${x - R} ${y - R + i * R / 4} L${x + R} ${y - R + i * R / 4}`), .9);
  s.translate(x, y);
  d(s);
  s.restore();
  line(s, q, 2.4);
}
/** Cercle d'arcane : anneaux, runes et étoile. */
export function circle(s: S, x: number, y: number, R: number, n = 7, seed = 1, col = INK) {
  const r = rng(seed);
  for (const [k, z] of [[1, 2.4], [.95, 1], [.79, 1.8], [.45, 1.3]]) line(s, el(x, y, R * k), z, col);
  const m = 22;
  for (let i = 0; i < m; i++) {
    const a = i / m * 6.283, z = R * .055;
    s.save();
    s.translate(x + Math.cos(a) * R * .87, y + Math.sin(a) * R * .87);
    s.rotate(a + 1.57);
    let d = '';
    for (let j = 0; j < 3 + r() * 2; j++) {
      d += `M${(r() * 2 - 1 | 0) * z + (r() < .5 ? z : -z) * .6} ${(r() * 3 - 1.5 | 0) * z} L${(r() * 2 - 1) * z} ${(r() < .5 ? -1 : 1) * z * 1.3} `;
    }
    line(s, P(d), 1.7, col);
    s.restore();
  }
  const st = (k: number) => {
    let d = '';
    for (let i = 0; i <= n; i++) {
      const a = i * k / n * 6.283 - 1.57;
      d += `${i ? 'L' : 'M'}${x + Math.cos(a) * R * .79} ${y + Math.sin(a) * R * .79}`;
    }
    line(s, P(d), 1.4, col);
  };
  st(n > 5 ? 3 : 2);
  if (n > 6) st(2);
  for (let i = 0; i < n; i++) {
    const a = i / n * 6.283 - 1.57;
    const e = el(x + Math.cos(a) * R * .79, y + Math.sin(a) * R * .79, R * .06);
    cut(s, e);
    line(s, e, 1.6, col);
  }
}
