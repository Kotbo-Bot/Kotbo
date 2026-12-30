import { describe, expect, test } from 'bun:test';
import { loadImage } from '@napi-rs/canvas';

// @napi-rs/canvas 0.1.x arrêtait le processus sur ces fichiers au lieu de lever une erreur.
describe('décodage d\'une image abîmée', () => {
  const signatures = {
    png: '89504e470d0a1a0a',
    jpeg: 'ffd8ffe000104a464946',
    gif: '47494638396140004000',
    webp: '524946461000000057454250',
    bmp: '424d360000000000',
    ico: '00000100010040400000',
  };

  for (const [format, signature] of Object.entries(signatures)) {
    test(`${format} : erreur rattrapable`, async () => {
      const bytes = Buffer.concat([Buffer.from(signature, 'hex'), Buffer.alloc(40, 0xab)]);
      await expect(loadImage(bytes)).rejects.toThrow();
    });
  }
});
