import { describe, expect, test } from 'bun:test';
import { MAX_ZOOM, clampView, zoomAbout } from './imageZoom';

const image = { width: 400, height: 200 };
const stage = { width: 600, height: 400 };

describe('zoom d’une preuve', () => {
  test('le point visé reste sous le curseur', () => {
    const view = zoomAbout({ s: 1, x: 0, y: 0 }, 4, 100, 0, image, stage);
    expect(view).toEqual({ s: 4, x: -300, y: 0 });
  });

  test('le zoom reste borné et une image plus petite que la scène reste centrée', () => {
    expect(zoomAbout({ s: 1, x: 0, y: 0 }, 100, 0, 0, image, stage).s).toBe(MAX_ZOOM);
    expect(zoomAbout({ s: 3, x: 200, y: 50 }, 0.1, 0, 0, image, stage)).toEqual({ s: 1, x: 0, y: 0 });
  });

  test('le déplacement ne sort pas l’image de la scène', () => {
    expect(clampView({ s: 2, x: 999, y: -999 }, image, stage)).toEqual({ s: 2, x: 100, y: -0 });
  });
});
