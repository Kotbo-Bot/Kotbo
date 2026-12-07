import { describe, expect, test } from 'bun:test';
import { WRAPPED_SLIDE_PRIORITY, type WrappedMemberSnapshot } from '@kotbo/contracts';
import { globalStory, barProgress, capByPriority, memberStory, nextIndex, slideDuration, smallStory, staffStory, swipeCloses, tapDirection } from './stories';
import { creditsOf, listeningPlan, PLAYLISTS, TRACKS, trackUrl } from './music';
import { nightShare, sinceDate } from './format';

const slide = (id: string, priority: number, data: unknown = {}) => ({ id, priority, data });
const snap = (slides: unknown[], small: unknown = null) => ({ slides, small, meta: {} }) as unknown as WrappedMemberSnapshot;

describe('plafond de longueur', () => {
  test('retire d’abord la priorité la plus faible, la plus tardive en cas d’égalité', () => {
    const items = [slide('a', 0), slide('b', 5), slide('c', 8), slide('d', 8), slide('e', 1)];
    const { kept, dropped } = capByPriority(items, 3);
    expect(kept.map((s) => s.id)).toEqual(['a', 'b', 'e']);
    expect(dropped.map((s) => s.id)).toEqual(['d', 'c']);
  });
  test('la priorité 0 n’est jamais retirée', () => {
    const { kept } = capByPriority([slide('a', 0), slide('b', 0), slide('c', 0)], 1);
    expect(kept).toHaveLength(3);
  });
  test('un Wrapped membre complet tient en 15', () => {
    const slides = Object.entries(WRAPPED_SLIDE_PRIORITY.member).map(([id, p]) => slide(id, p));
    expect(slides.length).toBeGreaterThan(15);
    const { items } = memberStory(snap(slides));
    expect(items).toHaveLength(15);
    expect(items.map((i) => i.id)).toContain('personality');
    expect(items.some((i) => i.id === 'streak')).toBe(false);
  });
});

describe('moteur de slides', () => {
  test('ignore un type inconnu et les doublons', () => {
    const { items } = memberStory(snap([slide('messages', 1), slide('inconnu', 1), slide('messages', 1)]));
    expect(items.map((i) => i.id)).toEqual(['messages']);
  });
  test('petit serveur : un seul écran qui n’avance pas seul', () => {
    const { route, items } = memberStory(snap([], { activeMembers: 12 }));
    expect(route).toBe('small');
    expect(slideDuration(items[0])).toBe(0);
    expect(smallStory().items).toHaveLength(1);
  });
  test('le quiz verrouille la slide, la personnalité dure plus longtemps', () => {
    const { items } = memberStory(snap([slide('favoriteChannel', 2), slide('personality', 0)]));
    expect(items[0].locked).toBe(true);
    expect(slideDuration(items[1])).toBe(8500);
  });
  test('la fiche staff s’ajoute en dernier pour son propriétaire seulement', () => {
    const staff = { slides: [slide('teamReport', 1)], sheets: { u1: { ticketsHandled: 3 } } } as never;
    expect(staffStory(staff, 'u1').items.map((i) => i.id)).toEqual(['teamReport', 'sheet']);
    expect(staffStory(staff, 'u2').items.map((i) => i.id)).toEqual(['teamReport']);
  });
});

describe('navigation', () => {
  test('suivant, barres, tap', () => {
    expect(nextIndex(0, 3)).toBe(1);
    expect(nextIndex(2, 3)).toBeNull();
    expect(barProgress(0, 1, 0, 7000)).toBe(1);
    expect(barProgress(2, 1, 0, 7000)).toBe(0);
    expect(barProgress(1, 1, 3500, 7000)).toBe(0.5);
    expect(tapDirection(10, 0, 300)).toBe('prev');
    expect(tapDirection(200, 0, 300)).toBe('next');
    expect(swipeCloses(150, 900)).toBe(true);
    expect(swipeCloses(60, 80)).toBe(true);
    expect(swipeCloses(60, 600)).toBe(false);
    expect(swipeCloses(-150, 100)).toBe(false);
  });
});

describe('musique', () => {
  test('aucune piste n’est partagée entre deux parcours ni répétée', () => {
    const all = Object.values(PLAYLISTS).flatMap((p) => Object.values(p).flat());
    expect(new Set(all).size).toBe(all.length);
    for (const slug of all) expect(TRACKS[slug]).toBeDefined();
  });
  test('plan : une piste par segment d’ambiance', () => {
    const plan = listeningPlan('member', ['intro', 'intro', 'chill', 'chill', 'douce', 'chill']);
    expect(plan.segment).toEqual([0, 0, 1, 1, 2, 3]);
    expect(plan.tracks).toEqual(['show-your-moves', 'happy-bee-surf', 'funkorama', null]);
  });
  test('URL et crédits', () => {
    expect(trackUrl('pamgaea', '/wrapped-audio')).toBe('/wrapped-audio/pamgaea.mp3');
    expect(trackUrl('pamgaea', '')).toBeNull();
    expect(creditsOf('global').length).toBe(5);
  });
});

describe('format', () => {
  test('lacune de données et part de nuit', () => {
    expect(sinceDate({ reactionsReceived: '2026-02-12' }, 'reactionsReceived')).toBe('2026-02-12');
    expect(sinceDate({ x: '2026-01-01' }, 'x')).toBeNull();
    const hourly = Array(24).fill(0);
    hourly[23] = 50; hourly[12] = 50;
    expect(nightShare(hourly)).toBe(50);
  });
});

test('un Wrapped global sans slide montre « pas assez de données », jamais un lecteur vide', () => {
  expect(globalStory({ slides: [] } as unknown as Parameters<typeof globalStory>[0]).route).toBe('small');
});
