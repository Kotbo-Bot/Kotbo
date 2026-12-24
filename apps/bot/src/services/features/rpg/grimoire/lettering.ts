/**
 * Écriture gothique du livre RPG, tracée à la plume large.
 *
 * Chaque lettre est un squelette de points ; la plume, tenue en biais, donne les pleins et
 * les déliés. Rien à embarquer ni à licencier, et le rendu est le même sur toute machine.
 */
import { Path2D } from '@napi-rs/canvas';

type Point = [number, number];
/** Largeur, puis les traits. Unité : la largeur de plume. La capitale fait 7 unités de haut. */
type Glyph = [number, Point[][]];

const stem = (x: number): Point[] => [[x - .45, -4.85], [x, -4.4], [x, -.55], [x + .45, -.1]],
  tall: Point[] = [[-.45, -7.3], [0, -6.9], [0, -.55], [.45, -.1]];
const arch = (x: number): Point[] => [[x - 2, -4.1], [x - .5, -4.95], [x, -4.4], [x, -.55], [x + .45, -.1]];
const bowl: Point[] = [[3, -6], [1.6, -7], [0, -5.6], [0, -1.3], [1.5, 0], [3, -1]], bar: Point[] = [[1.15, -5.9], [1.15, -1.1]];
const LETTERS: Record<string, Glyph> = {
  a: [2, [[[0, -4.2], [.9, -4.95], [2, -4.3], [2, -.55], [2.45, -.1]], [[2, -2.9], [.2, -2.2], [0, -.8], [.6, -.05], [2, -.9]]]],
  b: [2, [[[-.45, -7.3], [0, -6.9], [0, -.8], [.9, 0]], [[0, -4], [1.2, -4.95], [2, -4.2], [2, -.8], [.9, 0]]]],
  c: [1.6, [[[1.8, -4.3], [1, -4.95], [0, -4.2], [0, -.8], [.9, 0], [1.8, -.7]]]],
  d: [2, [[[.9, -4.8], [0, -4.1], [0, -.8], [.9, 0]], [[.1, -7], [2, -4.7], [2, -.8], [.9, 0]]]],
  e: [1.6, [[[1.8, -.7], [.9, 0], [0, -.8], [0, -4.2], [1, -4.95], [1.8, -4.1], [1.6, -3.2], [0, -2.3]]]],
  f: [1.1, [[[1.7, -6.6], [.9, -7.2], [0, -6.4], [0, -.3]], [[-.8, -4.7], [1.3, -4.7]]]],
  g: [2, [[[.9, -4.95], [0, -4.2], [0, -1.5], [.8, -.8], [2, -1.6]], [[.9, -4.95], [2, -4.3], [2, .9], [1, 1.8], [-.2, 1.1]]]],
  h: [2, [tall, [[0, -4.1], [1.5, -4.95], [2, -4.3], [2, -.4], [1.4, 1.1]]]],
  i: [0, [stem(0), [[-.1, -6.3], [.35, -6.8]]]],
  j: [0, [[[-.45, -4.85], [0, -4.4], [0, .9], [-.8, 1.7]], [[-.1, -6.3], [.35, -6.8]]]],
  k: [1.8, [tall, [[0, -3.6], [1.2, -4.95], [1.8, -4.2], [1.5, -3.2], [.2, -2.6]], [[.5, -2.6], [1.6, -.7], [2.2, -.1]]]],
  l: [0, [tall]],
  m: [4, [stem(0), arch(2), arch(4)]],
  n: [2, [stem(0), arch(2)]],
  o: [2, [[[.9, -4.95], [0, -4.2], [0, -.8], [.9, 0]], [[.9, -4.95], [2, -4.2], [2, -.8], [.9, 0]]]],
  p: [2, [[[-.45, -4.85], [0, -4.4], [0, 2]], [[0, -4.1], [1.2, -4.95], [2, -4.2], [2, -.8], [.9, 0], [0, -.5]]]],
  q: [2, [[[.9, -4.95], [0, -4.2], [0, -.8], [.9, 0], [2, -.8]], [[.9, -4.95], [2, -4.3], [2, 2]]]],
  r: [1.2, [stem(0), [[0, -4.1], [1, -4.95], [1.45, -4.45]]]],
  s: [1.7, [[[1.7, -4.3], [1, -4.95], [0, -4.1], [.1, -3.1], [1.7, -1.9], [1.8, -.8], [.9, 0], [0, -.7]]]],
  t: [1, [[[0, -6], [0, -.8], [.7, 0], [1.3, -.5]], [[-.7, -4.7], [1.2, -4.7]]]],
  u: [2, [[[-.45, -4.85], [0, -4.4], [0, -.8], [.8, 0], [2, -.9]], stem(2)]],
  v: [2, [[[-.4, -5.4], [0, -4.6], [0, -.9], [.9, 0], [2, -.9], [2, -4.2], [1.3, -4.95]]]],
  w: [4, [[[-.4, -5.4], [0, -4.6], [0, -.9], [.9, 0], [2, -.9], [2, -4.8]], [[2, -.9], [2.9, 0], [4, -.9], [4, -4.2], [3.3, -4.95]]]],
  x: [1.8, [[[-.3, -4.85], [1.9, -.1]], [[1.8, -4.7], [0, -.2]]]],
  y: [2, [[[-.4, -5.2], [0, -4.6], [0, -.9], [.9, 0], [2, -.9]], [[1.6, -4.95], [2, -4.4], [2, .4], [.4, 1.9]]]],
  z: [1.7, [[[0, -4.7], [1.7, -4.7], [0, -.2], [1.8, -.2]]]],
  A: [3, [[[-.4, 0], [.3, -.6], [.3, -5], [1.6, -7], [3, -5.8], [3, -.6], [3.5, -.1]], [[.3, -3.2], [3, -3.2]]]],
  B: [3, [[[.4, -6.6], [.4, -.4]], [[-.6, -6.4], [1.8, -7], [2.8, -6], [2.4, -4.6], [.6, -3.8], [2.6, -3.4], [3.1, -1.2], [1.6, 0], [
    -.5,
    -.3,
  ]]]],
  C: [2.9, [bowl, bar]],
  D: [3.2, [[[-.6, -6.5], [1.4, -7], [3.2, -5.2], [3.2, -1.6], [1.5, 0], [-.5, -.3]], [[.7, -6.3], [.7, -.7]]]],
  E: [2.9, [bowl, bar, [[1.1, -3.7], [2.6, -3.9]]]],
  F: [2.4, [[[.6, -6.4], [.6, -.6], [-.3, .1]], [[-.7, -6], [.6, -6.9], [1.9, -6.2], [3, -7]], [[.6, -3.7], [2.3, -3.9]]]],
  G: [3, [bowl, bar, [[3, -.9], [3, -3.4], [2, -3.6]]]],
  H: [3, [[[-.6, -7], [0, -6.5], [0, -.5], [.5, 0]], [[0, -3.7], [1.8, -4.8], [2.9, -3.8], [2.9, -.6], [2, 1]]]],
  I: [1, [[[.6, -6.6], [.6, -.7], [-.4, 0]], [[-.5, -6.1], [.6, -6.8], [1.6, -6.9]]]],
  J: [1.4, [[[.9, -6.6], [.9, .4], [-.3, 1.4]], [[-.4, -6.1], [.9, -6.8], [1.9, -6.9]]]],
  K: [2.9, [[[-.5, -7], [0, -6.6], [0, -.5], [.5, 0]], [[0, -3.6], [2.6, -7]], [[.9, -4], [2.5, -.8], [3.2, -.1]]]],
  L: [2.6, [[[1.3, -6.7], [.4, -7.2], [.4, -.9]], [[-.5, -.1], [.7, -.8], [1.9, 0], [2.9, -1]]]],
  M: [4, [[[-.4, 0], [.1, -.6], [.1, -5.4], [1.1, -7], [2, -5.8], [2, -.4]], [[2, -5.6], [3.1, -7], [4, -5.8], [4, -.6], [4.5, -.1]]]],
  N: [2.9, [[[-.4, 0], [0, -.5], [0, -6.4]], [[-.6, -7], [0, -6.6], [2.9, -.3]], [[3.3, -7], [2.9, -6.4], [2.9, -.3]]]],
  O: [3.2, [[[1.6, -7], [0, -5.4], [0, -1.5], [1.6, 0], [3.2, -1.5], [3.2, -5.4], [1.6, -7]]]],
  P: [2.9, [[[.4, -6.4], [.4, 1]], [[-.6, -6.4], [1.8, -7], [3, -5.8], [3, -3.9], [1.6, -2.9], [.4, -3.3]]]],
  Q: [3.2, [[[1.6, -7], [0, -5.4], [0, -1.5], [1.6, 0], [3.2, -1.5], [3.2, -5.4], [1.6, -7]], [[1.6, -1.4], [3.7, .9]]]],
  R: [2.9, [[[.4, -6.4], [.4, -.6], [-.3, 0]], [[-.6, -6.4], [1.8, -7], [2.9, -5.8], [2.7, -4.2], [1.2, -3.4], [2.5, -.9], [3.3, -.1]]]],
  S: [3, [[[3, -6], [1.6, -7], [.1, -5.8], [.4, -4.4], [2.7, -3], [3.1, -1.4], [1.6, 0], [-.1, -1]]]],
  T: [2.8, [[[-.5, -6.1], [.8, -6.9], [2.1, -6.2], [3.3, -7]], [[1.4, -5.9], [.2, -4.4], [.2, -1.2], [1.5, 0], [2.9, -1]]]],
  U: [3, [[[-.5, -6.9], [.1, -6.2], [.1, -1.2], [1.5, 0], [3, -1.4], [3, -6], [2.3, -7]]]],
  V: [3, [[[-.5, -6.9], [.1, -6.2], [.1, -1.2], [1.5, 0], [3, -1.4], [3, -6], [2.3, -7]]]],
  W: [4.1, [[[-.5, -6.9], [.1, -6.2], [.1, -1.2], [1, 0], [2, -1]], [[1.5, -6.9], [2, -6.2], [2, -1.2], [3, 0], [4.1, -1.4], [4.1, -6], [
    3.5,
    -7,
  ]]]],
  X: [3, [[[-.3, -6.8], [.4, -6.6], [2.8, -.4], [3.4, -.1]], [[3, -7], [.1, -.1]], [[.6, -3.5], [2.4, -3.5]]]],
  Y: [3, [[[-.5, -6.9], [.1, -6.2], [.1, -4], [1.5, -2.9], [3, -4]], [[2.5, -7], [3, -6.3], [3, -.9], [1.6, .9], [.2, .2]]]],
  Z: [2.8, [[[-.2, -6.2], [.8, -6.9], [2, -6.5], [3, -6.9], [0, -.3], [1, -.1], [2, -.6], [3.1, -.1]], [[.6, -3.6], [2.3, -3.6]]]],
};
const SIGNS: Record<string, Glyph> = {
  '0': [2, [[[1, -6.6], [0, -5.6], [0, -1], [1, 0], [2, -1], [2, -5.6], [1, -6.6]]]],
  '1': [.6, [[[-.5, -5.6], [.4, -6.6], [.4, -.5], [.8, -.1]]]],
  '2': [1.9, [[[0, -5.5], [1, -6.6], [1.9, -5.5], [1.6, -3.8], [0, -.3], [2, -.3]]]],
  '3': [1.9, [[[0, -5.8], [1, -6.6], [1.8, -5.6], [.8, -3.8], [1.9, -2.4], [1.8, -.9], [.8, 0], [0, -.8]]]],
  '4': [2, [[[1.5, -6.6], [0, -2.2], [2.4, -2.2]], [[1.5, -4], [1.5, 0]]]],
  '5': [1.9, [[[1.9, -6.3], [.2, -6.3], [.1, -3.7], [1.4, -3.9], [1.9, -2.6], [1.8, -.9], [.8, 0], [0, -.8]]]],
  '6': [2, [[[1.6, -6.6], [.1, -4.6], [0, -1], [1, 0], [2, -1], [2, -2.8], [1, -3.7], [0, -2.8]]]],
  '7': [1.8, [[[0, -6.3], [1.9, -6.3], [.6, 0]]]],
  '8': [2, [[[1, -6.6], [.1, -5.6], [.1, -4.4], [1, -3.5], [1.9, -4.4], [1.9, -5.6], [1, -6.6]], [
    [1, -3.4],
    [0, -2.5],
    [0, -1],
    [1, 0],
    [2, -1],
    [2, -2.5],
    [1, -3.4],
  ]]],
  '9': [2, [[[2, -3.6], [1, -2.8], [0, -3.8], [0, -5.6], [1, -6.6], [2, -5.6], [1.9, -2], [.6, 0]]]],
  '-': [1.6, [[[0, -2.6], [1.6, -2.6]]]],
  '’': [.2, [[[.1, -7], [.1, -6.2], [-.3, -5.5]]]],
  ',': [.2, [[[.1, -.3], [-.4, .8]]]],
  '.': [.2, [[[0, -.4], [.2, -.2]]]],
  '!': [.3, [[[0, -7], [0, -2]], [[0, -.4], [.2, -.2]]]],
  '/': [1.8, [[[1.9, -7], [0, .4]]]],
  '?': [1.7, [[[0, -5.8], [1, -7], [1.8, -5.8], [.8, -3.8], [.8, -2]], [[.7, -.4], [.95, -.2]]]],
  '+': [2, [[[0, -3], [2, -3]], [[1, -4.1], [1, -1.9]]]],
};

/** Accents, décomposés par Unicode puis posés sur la lettre qui précède. */
const ACCENTS: Record<string, Point[][]> = {
  '\u0301': [[[0.7, -6.1], [1.7, -7.3]]],
  '\u0300': [[[0.3, -7.2], [1.3, -6.2]]],
  '\u0302': [[[0.2, -6.1], [1, -7.1], [1.8, -6.1]]],
  '\u0303': [[[0, -6.2], [0.7, -6.9], [1.3, -6.3], [2, -7]]],
  '\u0308': [[[0.1, -6.6], [0.35, -6.35]], [[1.6, -6.6], [1.85, -6.35]]],
  '\u0327': [[[1, 0.2], [1.2, 1], [0.4, 1.5]]],
};
/** Demi-largeurs de la plume : elle est plus épaisse à l'horizontale. */
const NIB = { x: 0.62 * 0.8, y: 0.52 * 0.8 };
const SPACE = 2.2;
const LETTER_GAP = 1.95;
const CAPITAL_GAP = 2.15;

const glyphOf = (char: string): Glyph | undefined => LETTERS[char] ?? SIGNS[char];

const decompose = (text: string): string[] => [
  ...text.replace(/œ/g, 'oe').replace(/Œ/g, 'Oe').replace(/æ/g, 'ae').replace(/Æ/g, 'Ae').replace(/'/g, '’').normalize('NFD'),
];

/** Vrai si chaque signe du texte existe ici : sinon, mieux vaut une police ordinaire qu'un nom à trous. */
export function canLetter(text: string): boolean {
  return decompose(text).every((char) => char === ' ' || char in ACCENTS || glyphOf(char) !== undefined);
}

/** Libellé de Discord ramené à du texte seul : ni emoji, ni gras, ni italique. */
export function plainText(text: string): string {
  return text
    .replace(/<a?:\w+:\d+>/g, '')
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}]|\uFE0F|\u200D/gu, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pseudo tel que les polices du livre savent l'écrire, ou `fallback` s'il n'en reste rien.
 *
 * Les alphabets absents des polices sortiraient en carrés barrés. Les lettres décoratives
 * (« 𝓛𝔂𝓻𝓪 ») sont ramenées à leurs lettres ordinaires. Le vrai pseudo reste dans le texte.
 */
export function legibleName(name: string, fallback: string): string {
  const kept = name
    .normalize('NFKC')
    .replace(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Mn}\x20-\x7E’]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return /[\p{L}\p{N}]/u.test(kept) ? kept : fallback;
}

/** Tracé du texte, ligne de base à zéro. `pen` : largeur de plume en pixels. */
export function letterPath(text: string, pen: number): { path: Path2D; width: number } {
  const path = new Path2D();
  let x = 0;
  let previous = 0;

  const stroke = (from: Point, to: Point, offset: number) => {
    const [x0, y0, x1, y1] = [offset + from[0], from[1], offset + to[0], to[1]];
    const quad: Point[] = [[x0 - NIB.x, y0 + NIB.y], [x0 + NIB.x, y0 - NIB.y], [x1 + NIB.x, y1 - NIB.y], [x1 - NIB.x, y1 + NIB.y]];
    // Tous les traits tournent dans le même sens : sinon leurs croisements se creusent.
    const area = quad.reduce((sum, point, i) => sum + point[0] * quad[(i + 1) % 4][1] - quad[(i + 1) % 4][0] * point[1], 0);
    if (area < 0) quad.reverse();
    quad.forEach(([px, py], i) => (i === 0 ? path.moveTo(px * pen, py * pen) : path.lineTo(px * pen, py * pen)));
    path.closePath();
  };
  const trace = (lines: Point[][], offset: number) => {
    for (const line of lines) for (let i = 1; i < line.length; i++) stroke(line[i - 1], line[i], offset);
  };

  for (const char of decompose(text)) {
    if (char === ' ') {
      x += SPACE;
      continue;
    }
    if (char in ACCENTS) {
      trace(ACCENTS[char], previous);
      continue;
    }
    const glyph = glyphOf(char);
    if (!glyph) continue;
    previous = x;
    trace(glyph[1], x);
    x += glyph[0] + (/[A-Z]/.test(char) ? CAPITAL_GAP : LETTER_GAP);
  }

  return { path, width: Math.max(0, x - LETTER_GAP) * pen };
}

/** Coupe un nom en deux lignes, à l'espace le plus proche du milieu. */
export function splitName(name: string): string[] {
  const spaces = [...name.matchAll(/\s/g)].map(({ index }) => index);
  if (spaces.length === 0) return [name];
  const middle = name.length / 2;
  const cut = spaces.reduce((best, at) => (Math.abs(at - middle) < Math.abs(best - middle) ? at : best));
  return [name.slice(0, cut), name.slice(cut + 1)];
}

/** Coupe un texte entre les mots, sans isoler une ponctuation française. `maxWidth` dépend de la ligne : une lettrine rétrécit les premières. */
export function wrapText(text: string, maxWidth: (line: number) => number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/(?<!«)\s+(?![»:;!?])/).filter(Boolean)) {
    const longer = current ? `${current} ${word}` : word;
    if (current && measure(longer) > maxWidth(lines.length)) {
      lines.push(current);
      current = word;
    } else current = longer;
  }
  return current ? [...lines, current] : lines;
}
