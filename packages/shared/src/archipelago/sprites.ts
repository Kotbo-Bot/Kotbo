/**
 * Dessins de L'Archipel, en aplats nets et sans image externe. Chaque dessin est posé au sol en
 * (0, 0) et monte vers les y négatifs ; la lumière vient de la gauche. Ce module ne place rien.
 * Partagé : le bot en compose ses images, la carte du dashboard les anime.
 */

/** Compagnons de bord, purement décoratifs. */
export const PETS = ['CRAB', 'PARROT', 'CAT'] as const;
export type Pet = (typeof PETS)[number];

/** Le nécessaire d'un contexte 2D : celui du bot et celui du navigateur conviennent tous les deux. */
export interface SpriteContext {
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineCap: string;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number): void;
  roundRect(x: number, y: number, width: number, height: number, radius: number | number[]): void;
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): { addColorStop(offset: number, color: string): void };
  fill(): void;
  stroke(): void;
  clip(): void;
}

type Point = readonly [number, number];
/** Couleur au soleil, puis à l'ombre. */
export type TwoTone = readonly [string, string];
export type Sprite = (ctx: SpriteContext) => void;

export const CORAL: TwoTone = ['#f2705d', '#d4533f'];
export const AMBER: TwoTone = ['#ffc857', '#e0a53a'];
export const AZURE: TwoTone = ['#5f9fe0', '#447fbd'];
const VIOLET: TwoTone = ['#a98be0', '#8a6bc4'];
const MINT: TwoTone = ['#5cc9a7', '#3fa587'];
/** Couleurs de voiles au choix du marin, dans l'ordre où elles défilent. */
export const SAIL_COLORS: readonly TwoTone[] = [CORAL, AMBER, AZURE, VIOLET, MINT];
/** Voiles des marins qui n'ont rien choisi. */
export const CREW_COLORS: readonly TwoTone[] = [AZURE, AMBER, VIOLET, MINT];

const GROUND_SHADOW = 'rgba(20, 70, 70, 0.2)';
const WOOD = '#8a5a3c';
const CREAM = '#fffaf0';

export function polygon(ctx: SpriteContext, points: readonly Point[], color: unknown): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [x, y] of points) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fill();
}

export function oval(ctx: SpriteContext, x: number, y: number, rx: number, ry: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

export function box(ctx: SpriteContext, x: number, y: number, w: number, h: number, radius: number | number[], color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
}

function stroke(ctx: SpriteContext, color: string, width: number, trace: () => void): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  trace();
  ctx.stroke();
}

export const tree: Sprite = (ctx) => {
  oval(ctx, 4, 1, 11, 4, GROUND_SHADOW);
  box(ctx, -1.5, -7, 3, 8, 1, WOOD);
  oval(ctx, 0, -15, 9, 10, '#3f9d57');
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, -15, 9, 10, 0, 0, Math.PI * 2);
  ctx.clip();
  oval(ctx, -3, -18, 8.5, 9, '#5cb865');
  ctx.restore();
};

export const pine: Sprite = (ctx) => {
  oval(ctx, 4, 1, 9, 3.5, GROUND_SHADOW);
  box(ctx, -1.5, -4, 3, 5, 1, WOOD);
  for (const [y, half] of [[-3, 9], [-10, 7.5], [-17, 5.5]] as const) {
    polygon(ctx, [[-half, y], [0, y - 12], [half, y]], '#2f8a62');
    polygon(ctx, [[-half, y], [0, y - 12], [1, y]], '#46a874');
  }
};

const PALM_LEAVES = [[-2.9, '#3f9d57'], [-0.2, '#3f9d57'], [-2.2, '#5cb865'], [-0.95, '#5cb865'], [2.5, '#4aab5e'], [0.6, '#4aab5e']] as const;

export const palm: Sprite = (ctx) => {
  oval(ctx, 6, 1, 10, 3.5, GROUND_SHADOW);
  stroke(ctx, '#a8713f', 3, () => {
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(0, -13, 5, -21);
  });
  for (const [angle, color] of PALM_LEAVES) {
    ctx.save();
    ctx.translate(5, -21);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(8, -6, 15, 1);
    ctx.quadraticCurveTo(7, 1, 0, 0);
    ctx.fill();
    ctx.restore();
  }
  oval(ctx, 4, -19, 2, 2, '#7a4a2b');
};

export const house = ([roof, roofShade]: TwoTone): Sprite => (ctx) => {
  oval(ctx, 5, 2, 16, 5, GROUND_SHADOW);
  polygon(ctx, [[-11, -3], [2, 1], [2, -11], [-11, -14]], CREAM);
  polygon(ctx, [[2, 1], [12, -3], [12, -14], [2, -11]], '#e6dcc9');
  polygon(ctx, [[-13, -13], [1, -9], [7, -21], [-6, -24]], roof);
  polygon(ctx, [[1, -9], [14, -13], [7, -21]], roofShade);
  polygon(ctx, [[-6, -2], [-2, -0.8], [-2, -7.5], [-6, -8.7]], WOOD);
  polygon(ctx, [[5, -4.5], [9, -6], [9, -10], [5, -8.7]], '#6fc3dc');
};

/** Hauteur de la lanterne du phare. */
export const LANTERN_Y = -54;

export const lighthouse = (lit: boolean): Sprite => (ctx) => {
  if (lit) {
    const glow = ctx.createRadialGradient(0, LANTERN_Y, 0, 0, LANTERN_Y, 95);
    glow.addColorStop(0, 'rgba(255, 236, 150, 0.85)');
    glow.addColorStop(1, 'rgba(255, 236, 150, 0)');
    for (const side of [-95, 95]) polygon(ctx, [[0, LANTERN_Y], [side, -78], [side, -34]], glow);
  }
  oval(ctx, 8, 2, 17, 5, GROUND_SHADOW);
  polygon(ctx, [[-9, 0], [9, 0], [6, -46], [-6, -46]], CREAM);
  const halfAt = (y: number) => 9 + (y * 3) / 46;
  for (const y of [-6, -26]) polygon(ctx, [[-halfAt(y), y], [halfAt(y), y], [halfAt(y - 10), y - 10], [-halfAt(y - 10), y - 10]], CORAL[0]);
  polygon(ctx, [[1.5, 0], [9, 0], [6, -46], [1, -46]], 'rgba(40, 40, 90, 0.13)');
  box(ctx, -9, -49, 18, 4, 1.5, '#46536b');
  box(ctx, -5, -58, 10, 9, 1, lit ? '#ffe07a' : '#9fb4c4');
  polygon(ctx, [[-8, -58], [0, -67], [8, -58]], CORAL[0]);
  polygon(ctx, [[0, -58], [0, -67], [8, -58]], CORAL[1]);
  box(ctx, -2.5, -8, 5, 8, 2, '#46536b');
};

export const volcano: Sprite = (ctx) => {
  oval(ctx, 14, 3, 60, 13, GROUND_SHADOW);
  polygon(ctx, [[-56, 2], [-17, -58], [17, -58], [56, 2], [20, 9], [-20, 9]], '#8d7484');
  polygon(ctx, [[6, 9], [4, -58], [17, -58], [56, 2], [20, 9]], '#705a6e');
  polygon(ctx, [[-56, 2], [-40, -22], [-28, -12], [-16, -26], [-2, -12], [12, -24], [26, -13], [40, -22], [56, 2], [20, 9], [-20, 9]], '#5fae5a');
  polygon(ctx, [[5, 9], [4, -17], [12, -24], [26, -13], [40, -22], [56, 2], [20, 9]], '#4a964f');
  oval(ctx, 0, -58, 17, 5, '#54404f');
  oval(ctx, 0, -57, 12, 3.2, '#ff8a4c');
  polygon(ctx, [[-7, -56], [2, -56], [0, -40], [-4, -32], [-6, -42]], '#ff8a4c');
  for (const [x, y, radius] of [[3, -70, 8], [10, -81, 11], [21, -93, 14]] as const) oval(ctx, x, y, radius, radius * 0.85, 'rgba(255, 255, 255, 0.88)');
};

const STONE: TwoTone = ['#d9c9a3', '#b39f7a'];
const STONE_TOP = '#eadfbf';
const MOSS = '#6fb35c';

/** Pyramide à degrés mangée par la jungle : gradins usés, escalier central, porte sombre. */
export const ruins: Sprite = (ctx) => {
  oval(ctx, 9, 5, 46, 10, GROUND_SHADOW);
  for (const [half, bottom, height] of [[38, 4, 12], [28, -8, 11], [18, -19, 10]] as const) {
    const top = bottom - height;
    polygon(ctx, [[-half, bottom], [half, bottom], [half - 4, top], [4 - half, top]], STONE[0]);
    polygon(ctx, [[half * 0.35, bottom], [half, bottom], [half - 4, top], [half * 0.35, top]], STONE[1]);
    box(ctx, 3 - half, top - 1.5, half * 2 - 6, 3, 1.5, STONE_TOP);
  }
  // Sanctuaire du sommet, dont un angle s'est effondré.
  polygon(ctx, [[-11, -30], [11, -30], [11, -38], [6, -40], [4, -45], [-11, -45]], STONE[0]);
  polygon(ctx, [[4, -30], [11, -30], [11, -38], [6, -40], [4, -45]], STONE[1]);
  box(ctx, -13, -47, 16, 3.5, 1.5, STONE_TOP);
  box(ctx, -5, -41, 7, 11, [3.5, 3.5, 0, 0], '#4b4250');

  polygon(ctx, [[-9, 5], [7, 5], [3, -29], [-6, -29]], STONE_TOP);
  stroke(ctx, STONE[1], 1.2, () => {
    for (let step = 0; step < 8; step++) {
      const y = 1 - step * 4;
      ctx.moveTo(-8 + step * 0.35, y);
      ctx.lineTo(6 - step * 0.45, y);
    }
  });
  // Mousse et lianes qui coulent des gradins, puis blocs tombés au pied.
  for (const [x, y, rx, ry] of [[-29, -8, 8, 3], [-20, -19, 6, 2.5], [22, -8, 6, 2.5], [13, -19, 4, 2], [-8, -46, 4, 2]] as const) oval(ctx, x, y, rx, ry, MOSS);
  stroke(ctx, MOSS, 2, () => {
    for (const [x, y, length] of [[-32, -7, 8], [-26, -7, 5], [-21, -18, 7], [24, -7, 7], [14, -18, 5]] as const) {
      ctx.moveTo(x, y);
      ctx.lineTo(x - 0.5, y + length);
    }
  });
  for (const [x, y, size] of [[31, 7, 8], [40, 5, 5], [-37, 8, 6]] as const) {
    polygon(ctx, [[x - size / 2, y], [x - size / 2 + 1, y - size * 0.7], [x + size / 2, y - size * 0.6], [x + size / 2 + 1, y]], STONE[0]);
    polygon(ctx, [[x + 1, y], [x + 1, y - size * 0.62], [x + size / 2, y - size * 0.6], [x + size / 2 + 1, y]], STONE[1]);
  }
};

export const chest: Sprite = (ctx) => {
  oval(ctx, 3, 1, 13, 4, GROUND_SHADOW);
  box(ctx, -10, -9, 20, 10, 1.5, '#a8693a');
  box(ctx, -10, -16, 20, 8, [5, 5, 0, 0], '#c98348');
  for (const [x, y, w, h] of [[-10, -9.5, 20, 2], [-2.5, -11, 5, 6], [-8, -16, 2, 17], [6, -16, 2, 17]] as const) box(ctx, x, y, w, h, 0, '#ffd257');
};

export const campfire: Sprite = (ctx) => {
  oval(ctx, 0, 0, 11, 4, GROUND_SHADOW);
  stroke(ctx, WOOD, 3, () => {
    ctx.moveTo(-7, 1);
    ctx.lineTo(6, -2);
    ctx.moveTo(7, 1);
    ctx.lineTo(-6, -2);
  });
  polygon(ctx, [[-6, -3], [-3, -12], [0, -20], [5, -11], [6, -3]], '#ff8a4c');
  polygon(ctx, [[-3, -3], [0, -12], [3, -3]], '#ffe07a');
};

export const wreck: Sprite = (ctx) => {
  oval(ctx, 0, 2, 30, 7, 'rgba(255, 255, 255, 0.55)');
  ctx.save();
  ctx.rotate(-0.2);
  polygon(ctx, [[-26, -9], [24, -7], [17, 5], [-18, 5]], '#9a6444');
  polygon(ctx, [[-26, -9], [24, -7], [22, -3], [-24, -4]], '#b97f58');
  box(ctx, -3, -38, 3, 32, 1, '#7a4a2b');
  polygon(ctx, [[0, -36], [17, -22], [11, -19], [13, -13], [0, -15]], '#f4ead6');
  oval(ctx, -12, 0, 3, 2.5, '#5f3b28');
  ctx.restore();
  oval(ctx, -10, 5, 17, 3.5, '#66d3e0');
  oval(ctx, 12, 6, 12, 3, '#66d3e0');
};

export const storm: Sprite = (ctx) => {
  oval(ctx, 0, 10, 27, 8, 'rgba(10, 60, 95, 0.35)');
  stroke(ctx, 'rgba(225, 242, 250, 0.8)', 2, () => {
    for (const x of [-17, -8, 9, 18]) {
      ctx.moveTo(x, -6);
      ctx.lineTo(x - 4, 5);
    }
  });
  for (const [x, y, radius] of [[-15, -14, 11], [14, -14, 12], [0, -21, 15]] as const) oval(ctx, x, y, radius, radius * 0.85, '#5d7288');
  box(ctx, -25, -16, 50, 11, 6, '#5d7288');
  for (const [x, y, radius] of [[-13, -18, 8], [-1, -25, 11]] as const) oval(ctx, x, y, radius, radius * 0.75, '#7d92a7');
  polygon(ctx, [[2, -7], [-6, 5], [0, 5], [-4, 15], [8, 1], [2, 1], [7, -7]], '#ffd257');
};

export const current: Sprite = (ctx) => {
  stroke(ctx, 'rgba(255, 255, 255, 0.75)', 3, () => {
    for (const y of [-9, 1, 11]) {
      const shift = y === 1 ? 6 : 0;
      ctx.moveTo(-22 + shift, y);
      ctx.bezierCurveTo(-12 + shift, y - 8, -4 + shift, y + 8, 8 + shift, y);
      ctx.moveTo(4 + shift, y - 5);
      ctx.lineTo(10 + shift, y - 1);
      ctx.lineTo(5 + shift, y + 5);
    }
  });
};

/** Ce que montre le bateau : une caisse par niveau de cale, un tonneau par niveau de vivres, une bande de fer par niveau de coque. */
export type BoatGear = { hold?: number; pantry?: number; hull?: number; pet?: Pet | null };

const crab: Sprite = (ctx) => {
  stroke(ctx, CORAL[1], 0.8, () => {
    for (const side of [-1, 1]) for (const reach of [3.4, 4.6]) {
      ctx.moveTo(side * 2, -1.6);
      ctx.lineTo(side * reach, 0);
    }
    for (const side of [-1, 1]) {
      ctx.moveTo(side * 2.6, -2.6);
      ctx.lineTo(side * 4.6, -4.6);
    }
  });
  for (const side of [-1, 1]) oval(ctx, side * 4.8, -5.6, 1.5, 1.3, CORAL[0]);
  oval(ctx, 0, -2.4, 3.6, 2.3, CORAL[0]);
  for (const x of [-1.2, 1.2]) {
    oval(ctx, x, -4.6, 0.95, 1.05, CREAM);
    oval(ctx, x + 0.2, -4.5, 0.45, 0.55, '#2b2140');
  }
};

const parrot: Sprite = (ctx) => {
  polygon(ctx, [[-1.6, -2], [-4.4, 4.6], [-2, 4], [0.4, -0.6]], AZURE[1]);
  oval(ctx, 0, -3, 2.6, 3.7, MINT[0]);
  oval(ctx, -1.1, -2.6, 1.7, 2.9, MINT[1]);
  oval(ctx, 0.7, -7, 2.4, 2.3, CORAL[0]);
  oval(ctx, 1.4, -7.1, 1, 1, CREAM);
  oval(ctx, 1.6, -7.1, 0.45, 0.5, '#2b2140');
  polygon(ctx, [[2.6, -8], [5, -6.6], [3, -5.2]], AMBER[0]);
};

const cat: Sprite = (ctx) => {
  stroke(ctx, AMBER[1], 1.2, () => {
    ctx.moveTo(-2.4, -0.8);
    ctx.quadraticCurveTo(-6, -1, -5, -5.4);
  });
  oval(ctx, 0, -2.9, 2.9, 3.2, AMBER[0]);
  oval(ctx, 0.7, -2.2, 1.5, 2, CREAM);
  polygon(ctx, [[-2.2, -8], [-2, -11.2], [0.2, -9.2]], AMBER[1]);
  polygon(ctx, [[3, -8], [2.8, -11.2], [0.6, -9.2]], AMBER[1]);
  oval(ctx, 0.4, -7.3, 2.9, 2.5, AMBER[0]);
  for (const x of [-0.7, 1.6]) oval(ctx, x, -7.5, 0.45, 0.65, '#2b2140');
  oval(ctx, 0.5, -6.4, 0.5, 0.35, CORAL[0]);
};

/** Le perroquet se perche au mât, le crabe à la proue, le chat à la poupe, sur le chargement s'il y en a. */
function seatPet(ctx: SpriteContext, { pet, hold = 0, pantry = 0 }: BoatGear): void {
  if (!pet) return;
  const seats = {
    PARROT: { sprite: parrot, x: 0, y: -43 },
    CRAB: { sprite: crab, x: 19, y: hold > 2 ? -11 : -6 },
    CAT: { sprite: cat, x: -16.5, y: pantry > 2 ? -11 : -5 },
  } satisfies Record<Pet, { sprite: Sprite; x: number; y: number }>;
  const { sprite, x, y } = seats[pet];
  ctx.save();
  ctx.translate(x, y);
  sprite(ctx);
  ctx.restore();
}

export const boat = ([sail, sailShade]: TwoTone, gear?: BoatGear): Sprite => (ctx) => {
  stroke(ctx, 'rgba(255, 255, 255, 0.65)', 2, () => {
    ctx.moveTo(-20, 5);
    ctx.lineTo(-34, 8);
    ctx.moveTo(-18, 9);
    ctx.lineTo(-27, 12);
  });
  oval(ctx, 0, 6, 22, 5, 'rgba(10, 80, 110, 0.28)');
  for (let index = 0; index < (gear?.hold ?? 0); index++) box(ctx, 2.6 + index * 5.6, -11, 5.3, 6, 0.8, index % 2 ? '#c98f4e' : '#dba65f');
  for (let index = 0; index < (gear?.pantry ?? 0); index++) box(ctx, -7 - index * 4.6, -11, 4, 6, 1.6, index % 2 ? '#7a4a2b' : '#94603a');
  ctx.fillStyle = '#a8693a';
  ctx.beginPath();
  ctx.moveTo(-20, -5);
  ctx.lineTo(22, -6);
  ctx.quadraticCurveTo(16, 7, 8, 7);
  ctx.lineTo(-10, 7);
  ctx.quadraticCurveTo(-18, 6, -20, -5);
  ctx.fill();
  for (let index = 0; index < (gear?.hull ?? 0); index++) polygon(ctx, [[-12 + index * 9, -2], [-9 + index * 9, -2], [-9 + index * 9, 7], [-12 + index * 9, 6]], '#5d6b7a');
  polygon(ctx, [[-20, -5], [22, -6], [20, -2.5], [-19, -1.5]], CREAM);
  box(ctx, -1.2, -46, 2.6, 41, 1, '#7a4a2b');
  const canvas = (color: string, left: number, top: number, bulge: Point) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(left, top);
    ctx.quadraticCurveTo(bulge[0], bulge[1], left < 0 ? -15 : 19, -10);
    ctx.lineTo(left, -10);
    ctx.fill();
  };
  canvas(sail, 3, -43, [24, -24]);
  canvas(sailShade, 11, -34, [22, -22]);
  canvas(CREAM, -3, -37, [-16, -22]);
  if (gear) seatPet(ctx, gear);
};

export const bottle: Sprite = (ctx) => {
  oval(ctx, 2, 3, 17, 4, 'rgba(10, 80, 110, 0.28)');
  ctx.save();
  ctx.rotate(-0.42);
  box(ctx, -15, -13, 24, 13, 6, 'rgba(120, 205, 170, 0.92)');
  box(ctx, 7, -9.5, 10, 6, 1.5, 'rgba(120, 205, 170, 0.92)');
  box(ctx, 16, -9.8, 4.5, 6.6, 1.5, '#b98550');
  box(ctx, -10, -10, 14, 7, 1.5, CREAM);
  stroke(ctx, CORAL[1], 1, () => {
    ctx.moveTo(-7.5, -7.6);
    ctx.lineTo(1.5, -7.6);
    ctx.moveTo(-7.5, -5.2);
    ctx.lineTo(-1, -5.2);
  });
  box(ctx, -12, -12, 17, 1.8, 0.9, 'rgba(255, 255, 255, 0.6)');
  ctx.restore();
  stroke(ctx, 'rgba(255, 255, 255, 0.8)', 1.6, () => {
    ctx.moveTo(-20, 4);
    ctx.quadraticCurveTo(-12, 8, -3, 5);
    ctx.quadraticCurveTo(6, 2, 18, 6);
  });
};

export const castaway: Sprite = (ctx) => {
  oval(ctx, 0, 5, 24, 6, 'rgba(10, 80, 110, 0.28)');
  for (let index = 0; index < 5; index++) box(ctx, -21, -5 + index * 2.4, 42, 2.8, 1.4, index % 2 ? '#a8693a' : '#c08450');
  box(ctx, -15, -5.5, 2, 13, 0.6, '#e8cf9a');
  box(ctx, 13, -5.5, 2, 13, 0.6, '#e8cf9a');
  box(ctx, -15.4, -34, 2, 30, 0.8, WOOD);
  polygon(ctx, [[-13.4, -33], [1, -30], [-3, -26], [0, -21], [-13.4, -22]], CREAM);
  // Le marin agite le bras vers le bateau.
  box(ctx, 2, -13, 8, 9, 3, AZURE[0]);
  box(ctx, 2.4, -5, 3, 4, 1, '#4b5a6b');
  box(ctx, 6.6, -5, 3, 4, 1, '#4b5a6b');
  stroke(ctx, '#f0b98d', 2.2, () => {
    ctx.moveTo(3, -11);
    ctx.lineTo(-2, -19);
    ctx.moveTo(9.5, -11);
    ctx.lineTo(12.5, -6);
  });
  oval(ctx, 6, -17, 4, 4.2, '#f0b98d');
  ctx.fillStyle = AMBER[1];
  ctx.beginPath();
  ctx.ellipse(6, -18.4, 4.6, 3.6, 0, Math.PI, 0);
  ctx.fill();
  box(ctx, -8, -8.5, 7, 5.5, 1, '#dba65f');
};

export const whale: Sprite = (ctx) => {
  oval(ctx, 0, 4, 34, 7, 'rgba(10, 80, 110, 0.28)');
  polygon(ctx, [[-30, -6], [-42, -22], [-33, -20], [-29, -27], [-22, -9]], '#3d6f9e');
  ctx.fillStyle = '#4b83b5';
  ctx.beginPath();
  ctx.moveTo(-33, -2);
  ctx.bezierCurveTo(-24, -26, 22, -34, 32, -6);
  ctx.quadraticCurveTo(33, 4, 22, 4);
  ctx.lineTo(-22, 4);
  ctx.quadraticCurveTo(-31, 3, -33, -2);
  ctx.fill();
  ctx.fillStyle = '#e3eff7';
  ctx.beginPath();
  ctx.moveTo(32, -5);
  ctx.quadraticCurveTo(12, 1, -8, 4);
  ctx.lineTo(22, 4);
  ctx.quadraticCurveTo(33, 4, 32, -5);
  ctx.fill();
  polygon(ctx, [[2, -3], [-10, 6], [-1, 5], [9, -2]], '#3d6f9e');
  oval(ctx, 20, -9, 1.8, 2, '#17303f');
  oval(ctx, 20.6, -9.7, 0.6, 0.6, '#ffffff');
  stroke(ctx, 'rgba(255, 255, 255, 0.95)', 2.4, () => {
    ctx.moveTo(8, -24);
    ctx.quadraticCurveTo(8, -38, -1, -38);
    ctx.moveTo(8, -24);
    ctx.quadraticCurveTo(8, -38, 17, -38);
  });
  oval(ctx, -4, -36, 2, 2, '#ffffff');
  oval(ctx, 20, -35, 2, 2, '#ffffff');
};

/** Coque large et plate du marchand, tente rayée sur le pont. */
export const merchant: Sprite = (ctx) => {
  oval(ctx, 0, 6, 28, 6, 'rgba(10, 80, 110, 0.28)');
  polygon(ctx, [[-27, -6], [28, -7], [20, 7], [-19, 7]], '#8f5f8c');
  polygon(ctx, [[-27, -6], [28, -7], [26.5, -3], [-25, -2]], AMBER[0]);
  box(ctx, -16, -22, 1.8, 17, 0.5, WOOD);
  box(ctx, 14, -22, 1.8, 17, 0.5, WOOD);
  box(ctx, -12, -13, 7, 7, 1, '#dba65f');
  oval(ctx, -8.5, -14, 3, 2, CORAL[0]);
  box(ctx, -3, -11, 6, 5, 1, '#c98f4e');
  oval(ctx, 0, -12, 2.4, 1.8, MINT[0]);
  box(ctx, 6, -14, 5.5, 8, 2.4, VIOLET[1]);
  oval(ctx, 8.7, -17, 2.8, 2.9, '#f0b98d');
  oval(ctx, 8.7, -19.6, 3.3, 1.7, AMBER[1]);
  for (let index = 0; index < 6; index++) {
    const left = -20 + index * 6.6;
    const color = index % 2 ? CREAM : CORAL[0];
    polygon(ctx, [[left + 2, -30], [left + 7, -30], [left + 6.6, -21], [left, -21]], color);
    oval(ctx, left + 3.3, -21, 3.3, 2, color);
  }
};

export const pirates: Sprite = (ctx) => {
  oval(ctx, 0, 8, 32, 6, 'rgba(10, 80, 110, 0.32)');
  ctx.fillStyle = '#4d3a35';
  ctx.beginPath();
  ctx.moveTo(-28, -14);
  ctx.lineTo(-14, -8);
  ctx.lineTo(16, -8);
  ctx.lineTo(28, -15);
  ctx.quadraticCurveTo(24, 9, 12, 9);
  ctx.lineTo(-14, 9);
  ctx.quadraticCurveTo(-25, 8, -28, -14);
  ctx.fill();
  polygon(ctx, [[-28, -14], [-14, -8], [16, -8], [28, -15], [27, -10], [16, -4], [-14, -4], [-27, -10]], '#6d5148');
  for (const x of [-12, -1, 10]) {
    box(ctx, x, -1, 6, 5, 1, '#2b211f');
    oval(ctx, x + 3, 1.5, 1.7, 1.7, '#8693a0');
  }
  for (const x of [-11, 9]) box(ctx, x, x < 0 ? -48 : -42, 2.2, x < 0 ? 40 : 34, 1, '#3a2a26');
  const sheet = (left: number, top: number, width: number, height: number) => {
    ctx.fillStyle = '#39414f';
    ctx.beginPath();
    ctx.moveTo(left, top);
    ctx.lineTo(left + width, top);
    ctx.quadraticCurveTo(left + width + 5, top + height / 2, left + width, top + height);
    ctx.lineTo(left, top + height);
    ctx.quadraticCurveTo(left + 5, top + height / 2, left, top);
    ctx.fill();
  };
  sheet(-21, -45, 21, 28);
  sheet(2, -39, 17, 23);
  // Tête de mort de la grand-voile.
  oval(ctx, -8, -33, 5, 4.6, CREAM);
  box(ctx, -10.6, -31, 5.2, 4.4, 1, CREAM);
  oval(ctx, -9.9, -33, 1.3, 1.5, '#39414f');
  oval(ctx, -6.1, -33, 1.3, 1.5, '#39414f');
  stroke(ctx, CREAM, 1.5, () => {
    ctx.moveTo(-14, -25);
    ctx.lineTo(-2, -20.5);
    ctx.moveTo(-2, -25);
    ctx.lineTo(-14, -20.5);
  });
  polygon(ctx, [[-10, -48], [4, -51.5], [-10, -55]], CORAL[1]);
};

/** Kraken dressé hors de l'eau : quatre tentacules, une tête ronde et deux yeux fâchés. */
export const kraken: Sprite = (ctx) => {
  oval(ctx, 0, 6, 62, 17, 'rgba(10, 80, 110, 0.32)');
  const arm = (side: 1 | -1, base: number, bend: number, top: number, tip: number, width: number) => {
    const trace = () => {
      ctx.moveTo(side * base, 6);
      ctx.bezierCurveTo(side * (base + bend), -8, side * (base + bend), top, side * tip, top);
    };
    stroke(ctx, VIOLET[1], width, trace);
    stroke(ctx, VIOLET[0], width * 0.45, trace);
    for (const [step, y] of [[0.62, -6], [0.78, -17]] as const) oval(ctx, side * (base + bend * step), y, 2, 2, '#e9dcfb');
  };
  arm(-1, 40, 16, -40, 40, 9);
  arm(1, 40, 16, -46, 42, 9);
  arm(-1, 25, 12, -20, 24, 8);
  arm(1, 25, 12, -24, 25, 8);

  ctx.fillStyle = VIOLET[1];
  ctx.beginPath();
  ctx.moveTo(-21, 8);
  ctx.bezierCurveTo(-34, -56, 34, -56, 21, 8);
  ctx.fill();
  ctx.save();
  ctx.clip();
  oval(ctx, -7, -20, 23, 29, VIOLET[0]);
  for (const [x, y, r] of [[-12, -35, 3.4], [-3, -40, 2.2], [-16, -27, 2]] as const) oval(ctx, x, y, r, r * 0.85, '#c9b4f0');
  ctx.restore();
  for (const x of [-8, 8]) {
    oval(ctx, x, -15, 5.6, 6.2, CREAM);
    oval(ctx, x * 0.8, -13.6, 2.6, 3.4, '#2b2140');
    polygon(ctx, [[x - 7, x < 0 ? -23 : -17], [x + 7, x < 0 ? -17 : -23], [x + 7, -26], [x - 7, -26]], VIOLET[0]);
  }
  stroke(ctx, '#2b2140', 2, () => {
    ctx.moveTo(-5, -2);
    ctx.quadraticCurveTo(0, -6, 5, -2);
  });
  // L'écume cache le bas du corps.
  for (const [x, y, rx] of [[-40, 7, 11], [40, 7, 11], [-23, 9, 12], [23, 9, 12], [0, 10, 21]] as const) oval(ctx, x, y, rx, 4, 'rgba(255, 255, 255, 0.85)');
};
