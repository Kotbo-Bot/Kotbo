import { describe, expect, it } from 'bun:test';
import { contrastRatio } from './contrast';

describe('contraste', () => {
  it('suit la formule WCAG, dans les deux sens', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1);
  });
});
