import { describe, expect, test } from 'bun:test';
import { swipeAxis, swipeTarget } from './swipe';

describe('swipeAxis', () => {
  test('attend un geste franc, puis tranche', () => {
    expect(swipeAxis(4, 6)).toBeNull();
    expect(swipeAxis(-30, 8)).toBe('x');
    expect(swipeAxis(12, 40)).toBe('y');
  });
});

describe('swipeTarget', () => {
  test('un quart de largeur ou un coup sec change de page', () => {
    expect(swipeTarget(-120, 600, 390, 0, 4)).toBe(1);
    expect(swipeTarget(120, 600, 390, 2, 4)).toBe(1);
    expect(swipeTarget(-50, 80, 390, 0, 4)).toBe(1);
  });

  test('un petit geste lent ou une butée ne changent rien', () => {
    expect(swipeTarget(-50, 600, 390, 0, 4)).toBeNull();
    expect(swipeTarget(200, 300, 390, 0, 4)).toBeNull();
    expect(swipeTarget(-200, 300, 390, 3, 4)).toBeNull();
  });
});
