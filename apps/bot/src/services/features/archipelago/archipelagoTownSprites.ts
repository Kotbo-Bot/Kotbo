/**
 * Bâtiments de la ville et décors de fête. Même convention que les dessins partagés, posés au
 * sol en (0, 0) : ils restent ici, car seul le bot les dessine.
 */

import {
  AMBER, AZURE, CORAL, CREAM, GROUND_SHADOW, SNOW, WOOD, box, oval, polygon, stroke, windowColor,
  type BuildingFinish, type Sprite, type SpriteContext, type TwoTone,
} from '@kotbo/shared/archipelago/sprites';

const DARK_WOOD = '#6b442c';
const PLANK = '#b9824f';
const PLANK_GAP = '#94633a';
const IRON = '#46536b';
const WATER_SHADOW = 'rgba(10, 80, 110, 0.25)';

export const hut = ({ snow }: BuildingFinish): Sprite => (ctx) => {
  const [roof, roofShade] = snow ? SNOW : ['#f0cf7e', '#d3ab58'];
  oval(ctx, 4, 2, 14, 4.5, GROUND_SHADOW);
  polygon(ctx, [[-9, -1], [2, 2], [2, -9], [-9, -11]], '#c99a63');
  polygon(ctx, [[2, 2], [10, -2], [10, -11], [2, -9]], '#a97c4b');
  polygon(ctx, [[-13, -9], [2, -5], [1, -23]], roof);
  polygon(ctx, [[2, -5], [13, -10], [1, -23]], roofShade);
  polygon(ctx, [[-6, -0.2], [-2, 0.9], [-2, -6.4], [-6, -7.3]], DARK_WOOD);
};

export const igloo: Sprite = (ctx) => {
  oval(ctx, 4, 2, 16, 5, GROUND_SHADOW);
  ctx.save();
  box(ctx, -13, -18, 26, 20, [13, 13, 4, 4], '#d3e6f1');
  ctx.beginPath();
  ctx.roundRect(-13, -18, 26, 20, [13, 13, 4, 4]);
  ctx.clip();
  oval(ctx, -4, -10, 14, 14, '#f7fcff');
  stroke(ctx, '#b5d0e0', 1, () => {
    for (const y of [-11, -5]) {
      ctx.moveTo(-14, y);
      ctx.quadraticCurveTo(0, y + 3, 14, y);
    }
  });
  ctx.restore();
  box(ctx, -10, -9, 9, 11, [4.5, 4.5, 1, 1], '#c3dbe8');
  box(ctx, -8, -7, 5, 9, [2.5, 2.5, 0, 0], '#4f7d99');
};

export const stall = ([awning]: TwoTone, { snow }: BuildingFinish): Sprite => (ctx) => {
  oval(ctx, 3, 2, 17, 4.5, GROUND_SHADOW);
  for (const x of [-12, 11]) box(ctx, x, -17, 2, 18, 0.5, WOOD);
  box(ctx, -13, -7, 27, 8, 1, PLANK);
  for (const [x, color] of [[-8, CORAL[0]], [-3, AMBER[0]], [2, '#6fbf5f'], [7, CORAL[0]]] as const) oval(ctx, x, -8, 2.6, 2.4, color);
  for (let index = 0; index < 5; index++) box(ctx, -15 + index * 6.2, -23, 6.2, 9, [0, 0, 3, 3], index % 2 === 0 ? awning : CREAM);
  if (snow) box(ctx, -16, -25.5, 33, 5, 2.5, SNOW[0]);
};

export const mill = ([roof, roofShade]: TwoTone, finish: BuildingFinish): Sprite => (ctx) => {
  oval(ctx, 7, 2, 15, 5, GROUND_SHADOW);
  polygon(ctx, [[-9, 0], [9, 0], [6, -32], [-6, -32]], finish.walls[0]);
  polygon(ctx, [[2, 0], [9, 0], [6, -32], [2, -32]], finish.walls[1]);
  polygon(ctx, [[-8, -31], [0, -42], [8, -31]], roof);
  polygon(ctx, [[0, -31], [0, -42], [8, -31]], roofShade);
  if (finish.snow) polygon(ctx, [[-5.5, -34.5], [0, -42], [5.5, -34.5], [2, -36], [-2, -33.5]], SNOW[0]);
  box(ctx, -2.5, -8, 5, 8, [2.5, 2.5, 0, 0], WOOD);
  oval(ctx, 0, -18, 2.2, 2.2, windowColor(finish));
  ctx.save();
  ctx.translate(0, -32);
  ctx.rotate(0.42);
  for (let blade = 0; blade < 4; blade++) {
    ctx.rotate(Math.PI / 2);
    box(ctx, -0.8, -22, 1.6, 22, 0.8, WOOD);
    box(ctx, 0.8, -21, 5.5, 15, 0.6, '#ffffff');
    box(ctx, 0.8, -14, 5.5, 1, 0.2, '#d8c9ad');
  }
  ctx.restore();
  oval(ctx, 0, -32, 2.2, 2.2, DARK_WOOD);
};

/** L'hôtel de ville et son horloge, fierté du grand port. */
export const townHall = ([roof, roofShade]: TwoTone, [spire, spireShade]: TwoTone, finish: BuildingFinish): Sprite => (ctx) => {
  const [wall, wallShade] = finish.walls;
  oval(ctx, 9, 3, 28, 7, GROUND_SHADOW);
  polygon(ctx, [[-22, -3], [6, 3], [6, -16], [-22, -20]], wall);
  polygon(ctx, [[6, 3], [24, -4], [24, -21], [6, -16]], wallShade);
  polygon(ctx, [[-25, -19], [5, -13], [15, -29], [-14, -34]], roof);
  polygon(ctx, [[5, -13], [27, -20], [15, -29]], roofShade);
  if (finish.snow) {
    polygon(ctx, [[-22, -22], [8, -17], [15, -29], [-14, -34]], SNOW[0]);
    polygon(ctx, [[15, -29], [8, -17], [24, -22]], SNOW[1]);
  }
  for (const x of [-18, -10, -2]) {
    const y = -6 + (x + 22) * 0.2;
    polygon(ctx, [[x, y], [x + 4, y + 1], [x + 4, y - 6], [x, y - 7]], windowColor(finish));
  }
  box(ctx, -8, -52, 13, 30, 1, wall);
  box(ctx, 0, -52, 5, 30, 0, wallShade);
  polygon(ctx, [[-10, -51], [-1.5, -66], [7, -51]], spire);
  polygon(ctx, [[-1.5, -51], [-1.5, -66], [7, -51]], spireShade);
  if (finish.snow) polygon(ctx, [[-6.5, -57], [-1.5, -66], [3.5, -57], [0, -59], [-3, -56]], SNOW[0]);
  oval(ctx, -1.5, -43, 4, 4, finish.glow ? '#ffe9a8' : '#ffffff');
  stroke(ctx, IRON, 1.1, () => {
    ctx.moveTo(-1.5, -46);
    ctx.lineTo(-1.5, -43);
    ctx.lineTo(0.8, -42);
  });
  box(ctx, -2, -75, 1, 9, 0.4, WOOD);
  polygon(ctx, [[-1.2, -75], [8, -72], [-1.2, -69]], AMBER[0]);
};

/** Ponton qui descend sur `length` depuis la terre. `wide` lui ajoute le quai du grand port. */
export const jetty = (length: number, wide: boolean): Sprite => (ctx) => {
  for (const x of [-7, 5]) box(ctx, x, length - 6, 2.4, 13, 1, DARK_WOOD);
  box(ctx, -8, -4, 16, length + 4, 1, PLANK);
  for (let y = 0; y < length - 1; y += 5) box(ctx, -8, y, 16, 0.9, 0, PLANK_GAP);
  if (!wide) return;
  for (const x of [-28, -14, 13, 26]) box(ctx, x, length + 4, 2.4, 9, 1, DARK_WOOD);
  box(ctx, -30, length - 4, 60, 11, 1, PLANK);
  for (let x = -25; x < 30; x += 5) box(ctx, x, length - 4, 0.9, 11, 0, PLANK_GAP);
  box(ctx, 17, length - 12, 9, 9, 1, '#d9a05f');
  box(ctx, 17, length - 8.5, 9, 1.6, 0, WOOD);
  box(ctx, -26, length - 10, 7, 7, 1, '#c98a4d');
};

function glow(ctx: SpriteContext, x: number, y: number, radius: number): void {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, 'rgba(255, 219, 130, 0.55)');
  light.addColorStop(1, 'rgba(255, 219, 130, 0)');
  ctx.fillStyle = light;
  ctx.beginPath();
  ctx.ellipse(x, y, radius, radius, 0, 0, Math.PI * 2);
  ctx.fill();
}

const BULBS = [CORAL[0], AMBER[0], '#5cc9a7', AZURE[0]];
/** Lampions tendus entre deux mâts. */
export const garland = (width: number): Sprite => (ctx) => {
  const half = width / 2;
  for (const x of [-half, half]) box(ctx, x - 1, -36, 2, 37, 0.8, WOOD);
  stroke(ctx, IRON, 1, () => {
    ctx.moveTo(-half, -35);
    ctx.quadraticCurveTo(0, -19, half, -35);
  });
  const count = Math.round(width / 9);
  for (let index = 1; index < count; index++) {
    const along = index / count;
    const [x, y] = [-half + width * along, -30 + 32 * along * (1 - along)];
    glow(ctx, x, y, 9);
    box(ctx, x - 1.8, y - 4.4, 3.6, 1.3, 0.4, IRON);
    oval(ctx, x, y, 3.4, 3.7, BULBS[index % BULBS.length]);
    oval(ctx, x - 1, y - 0.8, 1, 1.8, 'rgba(255, 255, 255, 0.55)');
  }
};

export const floatingLantern: Sprite = (ctx) => {
  glow(ctx, 0, -6, 22);
  oval(ctx, 0, 4, 12, 3.4, WATER_SHADOW);
  polygon(ctx, [[-10, 1], [10, 1], [7, 5], [-7, 5]], WOOD);
  box(ctx, -6.5, -14, 13, 15, 2.5, '#ffb84d');
  box(ctx, -3, -12, 6, 11, 2, '#fff0b8');
  box(ctx, -7.5, -15.5, 15, 3, 1, CORAL[0]);
};

export const pumpkin: Sprite = (ctx) => {
  oval(ctx, 0, 5, 15, 4, WATER_SHADOW);
  oval(ctx, -6, -3, 8, 8, '#e8792c');
  oval(ctx, 6, -3, 8, 8, '#d5661f');
  oval(ctx, 0, -3, 7, 9, '#f68f3c');
  stroke(ctx, '#5a8a45', 3, () => {
    ctx.moveTo(0, -11);
    ctx.lineTo(2, -16);
  });
  const carved = '#ffe07a';
  polygon(ctx, [[-7, -4], [-3, -4], [-5, -8]], carved);
  polygon(ctx, [[3, -4], [7, -4], [5, -8]], carved);
  polygon(ctx, [[-7, 0], [-3, 1.5], [0, 0], [3, 1.5], [7, 0], [4, 4], [-4, 4]], carved);
};

export const gift: Sprite = (ctx) => {
  oval(ctx, 0, 4, 14, 4, WATER_SHADOW);
  box(ctx, -10, -9, 20, 13, 1.5, CORAL[0]);
  box(ctx, 3, -9, 7, 13, 1.5, CORAL[1]);
  box(ctx, -11.5, -13, 23, 5.5, 1.5, '#f98877');
  box(ctx, -2.2, -13, 4.4, 17, 0, AMBER[0]);
  stroke(ctx, AMBER[0], 2.4, () => {
    for (const side of [-1, 1]) {
      ctx.moveTo(0, -13);
      ctx.quadraticCurveTo(10 * side, -23, 8 * side, -14);
      ctx.lineTo(0, -13);
    }
  });
};

export const autumnTree: Sprite = (ctx) => {
  oval(ctx, 4, 1, 11, 4, GROUND_SHADOW);
  box(ctx, -1.5, -7, 3, 8, 1, WOOD);
  oval(ctx, 0, -15, 9, 10, '#c9642f');
  oval(ctx, -2.5, -17, 6.5, 7.5, '#ee8d3f');
};

export const deadTree: Sprite = (ctx) => {
  oval(ctx, 4, 1, 9, 3.5, GROUND_SHADOW);
  stroke(ctx, '#5d4a5c', 2.4, () => {
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -20);
    ctx.moveTo(0, -9);
    ctx.lineTo(-8, -17);
    ctx.lineTo(-8, -22);
    ctx.moveTo(0, -13);
    ctx.lineTo(7, -21);
  });
};

/** Trois chauves-souris, qui volent au-dessus de leur point d'ancrage. */
export const bats: Sprite = (ctx) => {
  ctx.fillStyle = '#4a3a5e';
  for (const [x, y, size] of [[0, -62, 1], [24, -74, 0.7], [-24, -76, 0.8]] as const) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    ctx.moveTo(0, 3 * size);
    ctx.quadraticCurveTo(-5 * size, -size, -12 * size, 4 * size);
    ctx.quadraticCurveTo(-11 * size, -6 * size, -3 * size, -4 * size);
    ctx.lineTo(-1.5 * size, -7 * size);
    ctx.lineTo(1.5 * size, -7 * size);
    ctx.lineTo(3 * size, -4 * size);
    ctx.quadraticCurveTo(11 * size, -6 * size, 12 * size, 4 * size);
    ctx.quadraticCurveTo(5 * size, -size, 0, 3 * size);
    ctx.fill();
    ctx.restore();
  }
};

export const christmasTree: Sprite = (ctx) => {
  oval(ctx, 7, 2, 18, 5, GROUND_SHADOW);
  box(ctx, -2.5, -6, 5, 8, 1, WOOD);
  for (const [y, half] of [[-4, 17], [-16, 14], [-28, 10]] as const) {
    polygon(ctx, [[-half, y], [0, y - 19], [half, y]], '#2f8a62');
    polygon(ctx, [[-half, y], [0, y - 19], [2, y]], '#46a874');
  }
  for (const [x, y, color] of [[-9, -7, CORAL[0]], [1, -9, AMBER[0]], [10, -6, '#8fd0ff'], [-6, -19, AMBER[0]], [6, -20, CORAL[0]], [0, -31, '#8fd0ff']] as const) oval(ctx, x, y, 2.3, 2.3, color);
  polygon(ctx, Array.from({ length: 10 }, (_, index) => {
    const [radius, angle] = [index % 2 === 0 ? 6.5 : 2.8, -Math.PI / 2 + (index * Math.PI) / 5];
    return [radius * Math.cos(angle), -49 + radius * Math.sin(angle)] as const;
  }), AMBER[0]);
};
