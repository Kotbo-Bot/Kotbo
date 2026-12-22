import { describe, expect, test } from 'bun:test';
import { WHOLE_CHART, ZOOM_MAX, pan, zoomAt } from './chartView';

describe('cadrage de la carte', () => {
  test('le point visé reste sous le curseur', () => {
    expect(zoomAt(WHOLE_CHART, 2, { x: 0.5, y: 0.25 })).toEqual({ zoom: 2, x: -0.5, y: -0.25 });
  });

  test('le zoom reste entre la carte entière et le maximum', () => {
    expect(zoomAt(WHOLE_CHART, 100, { x: 0, y: 0 }).zoom).toBe(ZOOM_MAX);
    const back = zoomAt({ zoom: 2, x: -0.9, y: -0.6 }, 0.1, { x: 0.1, y: 0.1 });
    expect(back.zoom).toBe(1);
    expect(back.x + 0).toBe(0);
    expect(back.y + 0).toBe(0);
  });

  test('la carte ne sort pas de son cadre', () => {
    expect(pan({ zoom: 2, x: -0.5, y: -0.5 }, 5, 5)).toEqual({ zoom: 2, x: 0, y: 0 });
    expect(pan({ zoom: 2, x: -0.5, y: -0.5 }, -5, -5)).toEqual({ zoom: 2, x: -1, y: -1 });
  });
});
