import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { buildPosterSvg, posterDays } from './eventPoster';

const month = new Date(2026, 11, 1);
const parse = (svg: string) => new new JSDOM('').window.DOMParser().parseFromString(svg, 'image/svg+xml');

describe('affiche des évènements', () => {
  test('des semaines entières, lundi en tête', () => {
    const days = posterDays(month);
    expect(days.length % 7).toBe(0);
    expect(days[0].getDay()).toBe(1);
    expect(days.filter((d) => d.getMonth() === 11)).toHaveLength(31);
  });

  test('titres et CSS hostiles restent du texte, le document reste du XML valide', () => {
    const { svg } = buildPosterSvg({
      month,
      locale: 'fr-FR',
      title: '<script>alert(1)</script> & \u0000\uD800',
      css: '</style><script>x()</script> .a::after{content:"<&"}',
      banner: 'https://exemple.test/a.png',
      events: [{ title: '"><img src=x>', kind: 'server_event', start: new Date(2026, 11, 5, 20) }],
    });
    const doc = parse(svg);
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.getElementsByTagName('script')).toHaveLength(0);
    expect(doc.getElementsByTagName('img')).toHaveLength(0);
    expect(svg).not.toContain('exemple.test');
    expect(() => encodeURIComponent(svg)).not.toThrow();
  });

  test('un évènement sur plusieurs jours est répété, le surplus est compté', () => {
    const at = (day: number, hour = 0) => new Date(2026, 11, day, hour);
    const events = [
      { title: 'marathon', kind: 'server_event', start: at(10, 18), end: at(13) },
      ...[1, 2, 3, 4, 5].map((i) => ({ title: `e${i}`, kind: 'giveaway', start: at(20, i) })),
    ];
    const { svg } = buildPosterSvg({ month, locale: 'fr-FR', title: 't', events });
    expect(svg.match(/marathon/g)).toHaveLength(3);
    expect(svg).toContain('<div class="more">+2</div>');
  });
});
