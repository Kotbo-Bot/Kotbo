import { describe, expect, test } from 'bun:test';
import { parseChartArea } from '@kotbo/shared';
import { WHOLE_CHART, ZOOM_MAX, coversView, detailArea, pan, zoomAt } from './chartView';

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

  test('la carte entière n a pas besoin de détail', () => {
    expect(detailArea(WHOLE_CHART)).toBeNull();
  });

  test('un zoom léger garde le fond, plus fin que ne le serait un détail', () => {
    expect(detailArea(zoomAt(WHOLE_CHART, 1.8, { x: 0.5, y: 0.5 }))).toBeNull();
  });

  test('un détail couvre sa vue, un petit déplacement, mais pas un grand ni un fort zoom', () => {
    const view = zoomAt(WHOLE_CHART, 3, { x: 0.5, y: 0.5 });
    const area = detailArea(view)!;
    expect(coversView(area, view)).toBe(true);
    expect(coversView(area, pan(view, 0.1, -0.1))).toBe(true);
    expect(coversView(area, pan(view, 0.5, 0))).toBe(false);
    expect(coversView(area, zoomAt(view, 1.6, { x: 0.5, y: 0.5 }))).toBe(false);
  });

  test('le détail demandé est accepté par le bot, même contre un bord ou au zoom maximal', () => {
    for (const zoom of [2, 2.7, ZOOM_MAX]) {
      for (const point of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0.3, y: 0.8 }]) {
        const view = zoomAt(WHOLE_CHART, zoom, point);
        const area = detailArea(view)!;
        expect(coversView(area, view)).toBe(true);
        expect(parseChartArea([area.x, area.y, area.zoom].join(','))).toEqual(area);
      }
    }
  });
});
