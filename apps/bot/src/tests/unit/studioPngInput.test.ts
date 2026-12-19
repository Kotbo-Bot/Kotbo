import { describe, expect, it } from 'bun:test';
import { decodePng } from '../../services/studio/pngInput.js';

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]).toString('base64');

describe('decodePng', () => {
  it('accepte un PNG, avec ou sans préfixe data:', () => {
    expect(decodePng(png, 100)).toHaveLength(10);
    expect(decodePng(`data:image/png;base64,${png}`, 100)).toHaveLength(10);
  });

  it('refuse autre chose et les fichiers trop lourds', () => {
    expect(decodePng('data:image/svg+xml;base64,PHN2Zz4=', 100)).toBeNull();
    expect(decodePng('', 100)).toBeNull();
    expect(decodePng(png, 5)).toBeNull();
  });
});
