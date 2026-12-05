import { describe, expect, test } from 'bun:test';
import { barStyle, dayPanels, dismisses, swipeDirection } from './mobile';
import type { PlanningBlock } from './types';

const block = (key: string, start: Date, end: Date, allDay = false): PlanningBlock => ({
  key, type: 'meeting', title: key, start, end, allDay, color: 'red', owners: [], movable: false, resizable: false,
});
const at = (day: number, hour: number, minute = 0) => new Date(2026, 5, day, hour, minute);

describe('planning mobile', () => {
  test('le balayage avance vers la gauche et ignore les gestes courts', () => {
    expect(swipeDirection(-80, 70)).toBe(1);
    expect(swipeDirection(80, 70)).toBe(-1);
    expect(swipeDirection(-70, 70)).toBe(0);
  });

  test('une feuille se ferme sur un long tiré ou un coup sec', () => {
    expect(dismisses(120, 2000)).toBe(true);
    expect(dismisses(50, 40)).toBe(true);
    expect(dismisses(50, 600)).toBe(false);
    expect(dismisses(10, 5)).toBe(false);
  });

  test('les jours voisins partagent la plage horaire et les journées entières sont à part', () => {
    const { panels, range, bannerCount } = dayPanels(
      [block('tot', at(9, 6), at(9, 7)), block('rappel', at(10, 18), at(10, 18)), block('abs', at(10, 0), at(10, 23), true)],
      [at(9, 0), at(10, 0)],
    );
    expect(range).toEqual({ start: 360, end: 1380 });
    expect(bannerCount).toBe(1);
    expect(panels[1].timed.map((x) => [x.key, x.end - x.start])).toEqual([['rappel', 56]]);
    expect(panels[1].banners.map((x) => x.key)).toEqual(['abs']);
  });

  test('la barre reste dans la plage', () => {
    expect(barStyle({ start: 0, end: 1440 }, { start: 600, end: 1200 })).toBe('left:0%;width:100%');
    expect(barStyle({ start: 900, end: 1050 }, { start: 600, end: 1200 })).toBe('left:50%;width:25%');
  });
});
