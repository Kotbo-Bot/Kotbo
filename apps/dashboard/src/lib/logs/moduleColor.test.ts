import { describe, test, expect } from 'bun:test';
import { moduleColor } from './moduleColor';

describe('moduleColor', () => {
  test('stable, sans tenir compte de la casse ni des espaces', () => {
    expect(moduleColor('Sanctions')).toBe(moduleColor('  sanctions '));
  });
  test('toujours une couleur hexadécimale', () => {
    for (const name of ['', 'Tickets', 'Modération', '🙂']) expect(moduleColor(name)).toMatch(/^#[0-9a-f]{6}$/);
  });
});
