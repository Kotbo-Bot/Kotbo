/**
 * Pixel art dessiné en texte : chaque calque est une grille de caractères
 * (un caractère = un pixel, '.' = transparent) posée en (x, y).
 * Les pixels voisins de même couleur sont fusionnés en bandes horizontales
 * pour limiter le nombre de rectangles SVG.
 */
export interface PixelLayer {
  x: number;
  y: number;
  rows: readonly string[];
}

export interface PixelRun {
  x: number;
  y: number;
  width: number;
  fill: string;
}

export function pixelRuns(layers: readonly PixelLayer[], palette: Readonly<Record<string, string>>): PixelRun[] {
  const runs: PixelRun[] = [];
  for (const { x, y, rows } of layers) {
    rows.forEach((row, j) => {
      let i = 0;
      while (i < row.length) {
        const fill = palette[row[i]];
        let end = i + 1;
        while (end < row.length && row[end] === row[i]) end++;
        if (fill) runs.push({ x: x + i, y: y + j, width: end - i, fill });
        i = end;
      }
    });
  }
  return runs;
}
