/**
 * GIF de la roue jointe a l'annonce d'une loterie.
 *
 * La roue ne tire rien : le gagnant est deja connu, elle ralentit et s'arrete dans sa part
 * (ou dans la part "Autres" s'il y a ete regroupe), puis une derniere image le montre.
 *
 * Sobre par construction : 360 px, une quarantaine d'images, la roue et ses avatars dessines
 * une seule fois puis tournes, une palette calculee une fois pour la rotation. Un rendu a la
 * fois, borne dans le temps ; tout echec rend `null` et l'annonce part sans GIF.
 */
import { setImmediate as nextTick } from 'node:timers/promises';
import { createCanvas, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { canvasInitial } from '../../utils/canvasFonts.js';
import { GIFEncoder, applyPalette, quantize, type GifPalette } from 'gifenc';
import {
  lotteryWheelEase,
  lotteryWheelSliceOf,
  lotteryWheelSlices,
  lotteryWheelStopTurns,
  type LotteryWheelSlice,
} from '@kotbo/shared';
import { logger } from '../../utils/logger.js';
import { loadRemoteImage } from '../../utils/remoteImage.js';
import { createRenderGate } from '../../utils/renderGate.js';
import { UI, ensureFonts, fitText, font } from '../system/ogImageService.js';

const SIZE = 360;
const CENTER = SIZE / 2;
const RADIUS = 158;
const SPIN_FRAMES = 42;
const SPIN_FRAME_MS = 60;
const FINAL_FRAME_MS = 4_000;
/** Tours complets avant l'arret. */
const SPINS = 4;
const RENDER_TIMEOUT_MS = 8_000;
const IMAGE_TIMEOUT_MS = 2_000;
const AVATAR_MAX = 52;
const AVATAR_MIN = 18;
const COLORS = ['#818cf8', '#f472b6', '#34d399', '#fbbf24', '#60a5fa', '#f87171', '#a78bfa', '#2dd4bf'] as const;
const OTHERS_COLOR = '#52525b';

export interface WheelPerson {
  name: string;
  avatarUrl: string | null;
}

export interface WheelInput {
  entries: ReadonlyArray<{ userId: string; tickets: number }>;
  winnerId: string;
  /** Noms et avatars des membres montres (parts nommees et gagnant) ; un absent garde une initiale. */
  people: (userIds: readonly string[]) => Promise<ReadonlyMap<string, WheelPerson>>;
  othersLabel: (count: number) => string;
  random: () => number;
}

const gate = createRenderGate(1);

/** Image de l'angle `angle` (radians, origine en haut, sens horaire) au rayon `distance`. */
function polar(angle: number, distance: number): [number, number] {
  return [CENTER + Math.cos(angle - Math.PI / 2) * distance, CENTER + Math.sin(angle - Math.PI / 2) * distance];
}

function circleImage(ctx: SKRSContext2D, img: Image | null, label: string, x: number, y: number, size: number) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, size / 2, 0, Math.PI * 2);
  ctx.closePath();
  if (img) {
    ctx.clip();
    ctx.drawImage(img, x - size / 2, y - size / 2, size, size);
  } else {
    ctx.fillStyle = UI.cardRaised;
    ctx.fill();
    ctx.fillStyle = UI.text;
    ctx.font = font(Math.round(size * 0.45), 'semibold');
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(canvasInitial(label), x, y);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(x, y, size / 2, 0, Math.PI * 2);
  ctx.strokeStyle = UI.background;
  ctx.lineWidth = 2;
  ctx.stroke();
}

/** Couleur d'une part nommee ; la derniere evite celle de la premiere, sa voisine sur le cercle. */
function sliceColor(index: number, count: number): string {
  const color = index % COLORS.length;
  return COLORS[index > 0 && index === count - 1 && color === 0 ? 2 : color];
}

/** La roue immobile, dessinee une fois : chaque image la reprend tournee. */
function drawWheel(
  slices: readonly LotteryWheelSlice[],
  input: WheelInput,
  people: ReadonlyMap<string, WheelPerson>,
  avatars: ReadonlyMap<string, Image | null>,
): Canvas {
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');

  slices.forEach((slice, index) => {
    const from = slice.start * Math.PI * 2;
    const to = slice.end * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(CENTER, CENTER);
    ctx.arc(CENTER, CENTER, RADIUS, from - Math.PI / 2, to - Math.PI / 2);
    ctx.closePath();
    ctx.fillStyle = slice.userId === null ? OTHERS_COLOR : sliceColor(index, slices.length);
    ctx.fill();
    if (slices.length > 1) {
      ctx.strokeStyle = UI.background;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    const middle = (from + to) / 2;
    const arc = (to - from) * RADIUS * 0.66;
    if (slice.userId === null) {
      if (arc < 16) return;
      ctx.save();
      ctx.translate(CENTER, CENTER);
      ctx.rotate(middle - Math.PI / 2);
      ctx.font = font(13, 'semibold');
      ctx.fillStyle = UI.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, input.othersLabel(slice.members), RADIUS * 0.6), RADIUS * 0.62, 0);
      ctx.restore();
      return;
    }
    const size = Math.min(AVATAR_MAX, arc * 0.8);
    if (size < AVATAR_MIN) return;
    const [x, y] = polar(middle, RADIUS * 0.66);
    circleImage(ctx, avatars.get(slice.userId) ?? null, people.get(slice.userId)?.name ?? '?', x, y, size);
  });

  ctx.beginPath();
  ctx.arc(CENTER, CENTER, RADIUS, 0, Math.PI * 2);
  ctx.strokeStyle = UI.borderStrong;
  ctx.lineWidth = 4;
  ctx.stroke();
  return canvas;
}

function drawFrame(ctx: SKRSContext2D, wheel: Canvas, turns: number) {
  ctx.fillStyle = UI.card;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.save();
  ctx.translate(CENTER, CENTER);
  ctx.rotate(turns * Math.PI * 2);
  ctx.drawImage(wheel, -CENTER, -CENTER);
  ctx.restore();

  ctx.beginPath();
  ctx.arc(CENTER, CENTER, 14, 0, Math.PI * 2);
  ctx.fillStyle = UI.background;
  ctx.fill();

  // Pointeur en haut, pointe vers le centre.
  ctx.beginPath();
  ctx.moveTo(CENTER - 13, 4);
  ctx.lineTo(CENTER + 13, 4);
  ctx.lineTo(CENTER, 34);
  ctx.closePath();
  ctx.fillStyle = UI.text;
  ctx.fill();
  ctx.strokeStyle = UI.background;
  ctx.lineWidth = 2;
  ctx.stroke();
}

function drawWinner(ctx: SKRSContext2D, winner: WheelPerson, avatar: Image | null) {
  ctx.fillStyle = 'rgba(9, 9, 11, 0.72)';
  ctx.fillRect(0, 0, SIZE, SIZE);
  circleImage(ctx, avatar, winner.name, CENTER, CENTER - 22, 112);
  ctx.font = font(24, 'title');
  ctx.fillStyle = UI.text;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitText(ctx, winner.name, SIZE - 48), CENTER, CENTER + 66);
}

async function draw(input: WheelInput, slices: readonly LotteryWheelSlice[], stop: LotteryWheelSlice): Promise<Buffer> {
  ensureFonts();
  const deadline = Date.now() + RENDER_TIMEOUT_MS;
  const shown = [...new Set([...slices.flatMap((slice) => (slice.userId ? [slice.userId] : [])), input.winnerId])];
  const people = await input.people(shown);
  const winner = people.get(input.winnerId) ?? { name: '?', avatarUrl: null };
  const avatars = new Map(await Promise.all(shown.map(async (userId) =>
    [userId, await loadRemoteImage(people.get(userId)?.avatarUrl, IMAGE_TIMEOUT_MS)] as const)));

  const wheel = drawWheel(slices, input, people, avatars);
  const finalTurns = lotteryWheelStopTurns(stop, SPINS, input.random);
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');
  const gif = GIFEncoder();

  let palette: GifPalette | null = null;
  for (let frame = 0; frame < SPIN_FRAMES; frame += 1) {
    if (Date.now() > deadline) throw new Error('Rendu trop long');
    drawFrame(ctx, wheel, finalTurns * lotteryWheelEase(frame / (SPIN_FRAMES - 1)));
    const rgba = ctx.getImageData(0, 0, SIZE, SIZE).data;
    const first = palette === null;
    palette ??= quantize(rgba, 256);
    gif.writeFrame(applyPalette(rgba, palette), SIZE, SIZE, first ? { palette, delay: SPIN_FRAME_MS, repeat: -1 } : { delay: SPIN_FRAME_MS });
    // Rend la main entre deux images : le bot continue de repondre pendant le rendu.
    await nextTick();
  }

  drawWinner(ctx, winner, avatars.get(input.winnerId) ?? null);
  const last = ctx.getImageData(0, 0, SIZE, SIZE).data;
  // Palette propre a la derniere image : l'avatar du gagnant n'a pas les couleurs de la roue.
  const lastPalette = quantize(last, 256);
  gif.writeFrame(applyPalette(last, lastPalette), SIZE, SIZE, { palette: lastPalette, delay: FINAL_FRAME_MS });
  gif.finish();
  return Buffer.from(gif.bytes());
}

/** GIF de la roue, ou `null` (rien a tirer, echec, delai depasse) : l'annonce part alors sans lui. */
export async function renderLotteryWheel(input: WheelInput): Promise<Buffer | null> {
  const slices = lotteryWheelSlices(input.entries);
  const stop = lotteryWheelSliceOf(slices, input.winnerId);
  if (!stop) return null;
  try {
    return await gate(() => Promise.race([
      draw(input, slices, stop),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Rendu trop long')), RENDER_TIMEOUT_MS)),
    ]));
  } catch (error) {
    logger.warn('Lottery', 'Roue de la loterie non rendue :', error);
    return null;
  }
}
