import { describe, test, expect } from 'bun:test';
import {
  applyFilters,
  bucketize,
  buildBuckets,
  dayKey,
  granularityFor,
  groupByDay,
  paramsToView,
  periodRange,
  previousRange,
  summarize,
  teamRows,
  viewToParams,
  isExpandBurst,
} from './logsView';
import { EMPTY_FILTERS, type LogEntry } from './types';

const NOW = new Date(2026, 11, 22, 14, 0);

function entry(id: string, at: Date, over: Partial<LogEntry> = {}): LogEntry {
  return {
    id, source: 'staff', at: at.toISOString(), actor: { userId: 'u1', name: 'Sam' }, verb: 'a banni', target: null,
    detail: '', rawDetails: '', module: 'Sanctions', channelId: null, sensitive: false, undone: false, undoable: false, changes: [],
    eventType: 'Manuel', ...over,
  };
}

describe('periodRange', () => {
  test('7 jours finit demain minuit et compte aujourd’hui', () => {
    const r = periodRange({ key: '7' }, NOW);
    expect(dayKey(r.from)).toBe('2026-12-16');
    expect(dayKey(r.to)).toBe('2026-12-23');
    expect(r.days).toBe(7);
  });
  test('une plage personnalisée inclut ses deux bornes, même inversées', () => {
    const r = periodRange({ key: 'custom', from: '2026-12-10', to: '2026-12-05' }, NOW);
    expect(dayKey(r.from)).toBe('2026-12-05');
    expect(r.days).toBe(6);
  });
  test('une plage invalide retombe sur 7 jours', () => {
    expect(periodRange({ key: 'custom', from: 'x', to: 'y' }, NOW).days).toBe(7);
  });
  test('la période précédente est contiguë', () => {
    const r = periodRange({ key: '30' }, NOW);
    expect(previousRange(r).to.getTime()).toBe(r.from.getTime());
  });
});

describe('cases de la bande', () => {
  test('la granularité suit la durée', () => {
    expect([7, 30, 90, 200].map(granularityFor)).toEqual(['day', 'week', 'week', 'month']);
  });
  test('7 jours donnent 7 cases dont la dernière est aujourd’hui', () => {
    const b = buildBuckets(periodRange({ key: '7' }, NOW));
    expect(b).toHaveLength(7);
    expect(b[6].key).toBe('2026-12-22');
  });
  test('les semaines couvrent toute la période sans trou', () => {
    const range = periodRange({ key: '30' }, NOW);
    const b = buildBuckets(range);
    expect(b[0].from.getTime()).toBe(range.from.getTime());
    expect(b[b.length - 1].to.getTime()).toBe(range.to.getTime());
    for (let i = 1; i < b.length; i++) expect(b[i].from.getTime()).toBe(b[i - 1].to.getTime());
  });
  test('les mois suivent le calendrier', () => {
    const b = buildBuckets(periodRange({ key: 'custom', from: '2026-01-15', to: '2026-03-10' }, NOW), 'month');
    expect(b.map((x) => x.key)).toEqual(['2026-01-15', '2026-02-01', '2026-03-01']);
  });
  test('un événement tombe dans une seule case', () => {
    const b = bucketize([entry('a', new Date(2026, 11, 22, 9)), entry('b', new Date(2026, 11, 21, 23, 59))], buildBuckets(periodRange({ key: '7' }, NOW)));
    expect(b.map((x) => x.count).reduce((a, c) => a + c, 0)).toBe(2);
    expect(b[6].count).toBe(1);
    expect(b[5].count).toBe(1);
  });
});

describe('filtres', () => {
  const list = [
    entry('1', new Date(2026, 11, 22, 9), { module: 'Sanctions', sensitive: true }),
    entry('2', new Date(2026, 11, 21, 9), { module: 'Tickets', actor: { userId: 'u2', name: 'Léa' } }),
  ];
  const buckets = buildBuckets(periodRange({ key: '7' }, NOW));
  test('le raccourci Sensibles ne garde que le sensible', () => {
    expect(applyFilters(list, 'staff', { ...EMPTY_FILTERS, preset: 'sensitive' }, buckets).map((e) => e.id)).toEqual(['1']);
  });
  test('la case choisie filtre la liste', () => {
    expect(applyFilters(list, 'staff', { ...EMPTY_FILTERS, bucket: '2026-12-21' }, buckets).map((e) => e.id)).toEqual(['2']);
  });
  test('skip laisse une dimension de côté', () => {
    expect(applyFilters(list, 'staff', { ...EMPTY_FILTERS, who: ['Léa'] }, buckets, ['who'])).toHaveLength(2);
  });
  test('la recherche couvre auteur, texte et module', () => {
    expect(applyFilters(list, 'staff', { ...EMPTY_FILTERS, q: 'tickets' }, buckets).map((e) => e.id)).toEqual(['2']);
  });
});

describe('regroupement et résumé', () => {
  const list = [
    entry('1', new Date(2026, 11, 22, 9)),
    entry('2', new Date(2026, 11, 22, 11)),
    entry('3', new Date(2026, 11, 20, 8), { actor: { userId: 'u2', name: 'Léa' } }),
  ];
  test('jours du plus récent au plus ancien, heures décroissantes', () => {
    const g = groupByDay(list);
    expect(g.map((x) => x.key)).toEqual(['2026-12-22', '2026-12-20']);
    expect(g[0].entries.map((e) => e.id)).toEqual(['2', '1']);
  });
  test('variation et pic', () => {
    const buckets = bucketize(list, buildBuckets(periodRange({ key: '7' }, NOW)));
    const s = summarize(list, buckets, 2);
    expect(s.total).toBe(3);
    expect(s.people).toBe(2);
    expect(s.deltaPct).toBe(50);
    expect(s.peakBucket?.key).toBe('2026-12-22');
  });
  test('sans période précédente, pas de variation', () => {
    expect(summarize(list, [], 0).deltaPct).toBeNull();
  });
  test('la grille par membre classe par total', () => {
    const rows = teamRows(list, buildBuckets(periodRange({ key: '7' }, NOW)));
    expect(rows.map((r) => [r.name, r.total])).toEqual([['Sam', 2], ['Léa', 1]]);
    expect(rows[0].cells).toHaveLength(7);
  });
});

describe('lien de vue', () => {
  test('aller-retour sans perte', () => {
    const view = { source: 'discord' as const, period: { key: 'custom' as const, from: '2026-12-01', to: '2026-12-10' }, filters: { ...EMPTY_FILTERS, preset: 'voice', who: ['Sam'], mod: ['Vocal'], q: 'a|b', bucket: '2026-12-03' } };
    const back = paramsToView(viewToParams(view));
    expect(back.source).toBe('discord');
    expect(back.period).toEqual(view.period);
    expect(back.filters.who).toEqual(['Sam']);
    expect(back.filters.preset).toBe('voice');
    expect(back.filters.bucket).toBe('2026-12-03');
  });
  test('la vue par défaut donne un lien vide', () => {
    expect(viewToParams({ source: 'staff', period: { key: '7' }, filters: EMPTY_FILTERS }).toString()).toBe('');
  });
  test('un raccourci inconnu ou une plage cassée sont ignorés', () => {
    const v = paramsToView(new URLSearchParams('p=custom&from=nope&preset=zzz&day=bad'));
    expect(v.period.key).toBe('7');
    expect(v.filters.preset).toBe('all');
    expect(v.filters.bucket).toBeNull();
  });
});

describe('isExpandBurst', () => {
  test('ne se déclenche qu’à trois clics rapprochés', () => {
    expect(isExpandBurst([1000, 2000], 2000)).toBe(false);
    expect(isExpandBurst([1000, 2000, 3000], 3000)).toBe(true);
    expect(isExpandBurst([1000, 2000, 30_000], 30_000)).toBe(false);
  });
});
