import { describe, expect, test } from 'bun:test';
import { isApplePlatform } from './platform';

describe('isApplePlatform', () => {
  test('reconnait macOS et iOS', () => {
    expect(isApplePlatform({ platform: 'MacIntel' })).toBe(true);
    expect(isApplePlatform({ platform: 'iPad' })).toBe(true);
  });

  test('laisse Ctrl à Windows, Linux et hors navigateur', () => {
    expect(isApplePlatform({ platform: 'Win32' })).toBe(false);
    expect(isApplePlatform({ platform: 'Linux x86_64' })).toBe(false);
    expect(isApplePlatform({})).toBe(false);
  });
});
