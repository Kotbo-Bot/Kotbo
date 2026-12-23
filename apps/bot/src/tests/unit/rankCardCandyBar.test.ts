import { describe, expect, test } from 'bun:test';
import { drawCandyCaneBar } from '../../services/progression/rankCardCandyBar.js';

const BAR = { x: 250, y: 175, width: 639, height: 22 };
const HOLLY_GREEN = '#15803d';

type Rect = { x: number; y: number; width: number; height: number; color: string };

/** Contexte de dessin minimal : la barre n'est faite que de rectangles. */
function paint(progress: number): Rect[] {
  const rects: Rect[] = [];
  const ctx = {
    fillStyle: '',
    fillRect(x: number, y: number, width: number, height: number) {
      rects.push({ x, y, width, height, color: this.fillStyle });
    },
  };
  drawCandyCaneBar(ctx as unknown as Parameters<typeof drawCandyCaneBar>[0], { ...BAR, progress });
  return rects;
}

const hollyStart = (progress: number) =>
  Math.min(...paint(progress).filter((rect) => rect.color === HOLLY_GREEN).map((rect) => rect.x));

describe('barre d XP en sucre d orge', () => {
  test('rien ne deborde sur les cotes, meme a 100 %', () => {
    for (const progress of [0, 0.01, 0.5, 0.97, 1]) {
      const rects = paint(progress);
      expect(Math.min(...rects.map((rect) => rect.x))).toBeGreaterThanOrEqual(BAR.x);
      expect(Math.max(...rects.map((rect) => rect.x + rect.width))).toBeLessThanOrEqual(BAR.x + BAR.width);
    }
  });

  test('la neige ne monte pas jusqu au texte d XP', () => {
    expect(Math.min(...paint(1).map((rect) => rect.y))).toBeGreaterThanOrEqual(BAR.y - 10);
  });

  test('sans progression, ni houx ni sucre d orge', () => {
    expect(paint(0).some((rect) => rect.color === HOLLY_GREEN)).toBe(false);
    expect(new Set(paint(0).map((rect) => rect.color)).size).toBeLessThanOrEqual(3);
  });

  test('le houx avance avec la progression', () => {
    expect(hollyStart(0.5)).toBeGreaterThan(hollyStart(0.2));
    expect(hollyStart(0.8)).toBeGreaterThan(hollyStart(0.5));
  });
});
