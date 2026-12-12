/** Contour festonné d'un rectangle à coins arrondis : mêmes vagues que le sticker rond, à la taille réelle. */
export function scallopPolygon(width: number, height: number, radius = 30, depth = 5, wave = 24): string {
  const r = Math.min(radius, width / 2, height / 2);
  const w = width - 2 * r;
  const h = height - 2 * r;
  const arc = (Math.PI / 2) * r;
  const total = 2 * (w + h) + 4 * arc;
  // Nombre entier de vagues, pour que le contour se referme sans cassure.
  const step = total / Math.max(1, Math.round(total / wave));

  // [longueur, point à la distance d, normale vers l'extérieur] : 4 côtés et 4 coins, dans le sens horaire.
  const side = (len: number, x: number, y: number, dx: number, dy: number) =>
    [len, (d: number) => [x + dx * d, y + dy * d, dy, -dx]] as const;
  const corner = (cx: number, cy: number, from: number) =>
    [arc, (d: number) => {
      const a = from + d / r;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a), Math.cos(a), Math.sin(a)];
    }] as const;
  const parts = [
    side(w, r, 0, 1, 0), corner(width - r, r, -Math.PI / 2),
    side(h, width, r, 0, 1), corner(width - r, height - r, 0),
    side(w, width - r, height, -1, 0), corner(r, height - r, Math.PI / 2),
    side(h, 0, height - r, 0, -1), corner(r, r, Math.PI),
  ];

  const points: string[] = [];
  let start = 0;
  let s = 0;
  for (const [len, at] of parts) {
    for (; s < start + len; s += 2) {
      const [x, y, nx, ny] = at(s - start);
      const inset = depth * (1 - Math.abs(Math.sin((Math.PI * s) / step)));
      points.push(`${(x - nx * inset).toFixed(1)}px ${(y - ny * inset).toFixed(1)}px`);
    }
    start += len;
  }
  return `polygon(${points.join(', ')})`;
}
