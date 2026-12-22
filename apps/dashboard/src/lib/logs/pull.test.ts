import { expect, test } from 'bun:test';
import { PULL_THRESHOLD, stretch } from './pull';

test('le tirage résiste, reste borné et demande un geste franc', () => {
  expect(stretch(-30)).toBe(0);
  expect(stretch(40)).toBeLessThan(PULL_THRESHOLD);
  expect(stretch(200)).toBeGreaterThanOrEqual(PULL_THRESHOLD);
  expect(stretch(10_000)).toBe(90);
});
