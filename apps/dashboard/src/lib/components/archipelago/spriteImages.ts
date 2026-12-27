/** Les dessins du jeu, changés en images que la page peut animer. */
import type { ArchipelagoFoeKind } from '@kotbo/shared';
import { FOE_SPRITES, boat, kraken, whiteWhale, type Pet, type Sprite, type WornDecors } from '@kotbo/shared/archipelago/sprites';

/** Ce qu'occupe un dessin autour de son point d'ancrage, dans ses propres unités. */
type Frame = { left: number; top: number; width: number; height: number };

const BOAT_FRAME: Frame = { left: -46, top: -66, width: 94, height: 82 };
const KRAKEN_FRAME: Frame = { left: -63, top: -54, width: 126, height: 78 };
const WHALE_FRAME: Frame = { left: -62, top: -52, width: 112, height: 68 };
const FOE_FRAMES: Record<ArchipelagoFoeKind, Frame> = {
  CORSAIR: { left: -34, top: -58, width: 68, height: 72 },
  GHOST_SHIP: { left: -34, top: -58, width: 68, height: 72 },
  LAVA_SERPENT: { left: -48, top: -58, width: 100, height: 74 },
  ICE_GIANT: { left: -54, top: -56, width: 110, height: 72 },
  GIANT_CRAB: { left: -42, top: -50, width: 84, height: 62 },
};
/** Pixels par unité : net même au zoom maximal. */
const DENSITY = 4;

const images = new Map<string, string>();

function spriteImage(key: string, sprite: Sprite, frame: Frame): string {
  const known = images.get(key);
  if (known) return known;
  const canvas = document.createElement('canvas');
  canvas.width = frame.width * DENSITY;
  canvas.height = frame.height * DENSITY;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(DENSITY, DENSITY);
  ctx.translate(-frame.left, -frame.top);
  sprite(ctx);
  const url = canvas.toDataURL();
  images.set(key, url);
  return url;
}

export const boatImage = (colors: readonly [string, string], pet: Pet | null, decor: WornDecors): string =>
  spriteImage(`boat:${colors.join()}:${pet}:${Object.values(decor).join()}`, boat(colors, { pet, decor }), BOAT_FRAME);
export const krakenImage = (): string => spriteImage('kraken', kraken, KRAKEN_FRAME);
export const whaleImage = (): string => spriteImage('whale', whiteWhale, WHALE_FRAME);
export const foeImage = (kind: ArchipelagoFoeKind): string => spriteImage(`foe:${kind}`, FOE_SPRITES[kind], FOE_FRAMES[kind]);

/** Décalage qui pose le point d'ancrage du dessin à l'endroit voulu. */
const anchor = ({ left, top, width, height }: Frame): string => `translate(${(left / width) * 100}%, ${(top / height) * 100}%)`;
export const BOAT_ANCHOR = anchor(BOAT_FRAME);
export const KRAKEN_ANCHOR = anchor(KRAKEN_FRAME);
export const WHALE_ANCHOR = anchor(WHALE_FRAME);
export const foeAnchor = (kind: ArchipelagoFoeKind): string => anchor(FOE_FRAMES[kind]);
