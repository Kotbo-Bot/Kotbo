import { describe, expect, test } from 'bun:test';
import { PAGE_DOUBLOONS } from '../../services/features/archipelago/archipelagoBestiary.js';
import {
  ArchipelagoRefused,
  BROADSIDE_MS,
  KRAKEN_BOUNTY,
  KRAKEN_DOUBLOONS,
  KRAKEN_LIVES,
  KRAKEN_SLAYER_DOUBLOONS,
  actionRefusal,
  applyOutcome,
  availableActions,
  createProgress,
  createSailor,
  explorationPercent,
  krakenInReach,
  krakenSlayers,
  krakens,
  resolveAction,
  type KrakenHit,
  type Sailor,
  type SeaProgress,
} from '../../services/features/archipelago/archipelagoEngine.js';
import { cellsWithin, generateSea, hexDistance, neighbors, type SeaSize } from '../../services/features/archipelago/archipelagoMap.js';
import { CARGO_MAX, NEW_SHIP } from '../../services/features/archipelago/archipelagoShip.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 22, 12);
const sea = generateSea(11, 'SMALL');
const lair = sea.lairs[0]!;
/** À portée de tir, et juste à côté de la zone barrée. */
const near = cellsWithin(lair, 2).find((key) => hexDistance(key, lair) === 2)!;
const context = (seed = 1) => ({ now: NOW, dayKey: '2026-12-22', rng: new SeededRng(seed), sailorId: 'me' });
/** Des coups déjà portés, il y a longtemps : aucune bordée. */
const hits = (count: number, by = 'crew', kraken = 0, at = 0): KrakenHit[] => Array.from({ length: count }, () => ({ kraken, by, at }));
const known = (krakenHits: KrakenHit[] = []): SeaProgress => ({ ...createProgress(sea), discovered: new Set(sea.cells.keys()), krakenHits });
const sailorAt = (position: string, over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, NOW), position, ...over });
/** Un tir dont le hasard donne le résultat voulu. */
function strike(hit: boolean, progress = known(), over: Partial<Sailor> = {}) {
  for (let seed = 1; seed < 200; seed++) {
    const result = resolveAction(sea, progress, sailorAt(near, over), { kind: 'FIGHT' }, context(seed));
    if (result.outcome.strike?.hit === hit) return result;
  }
  throw new Error('aucune graine');
}
/** Part des tirs au but sur trois cents essais. */
const accuracy = (over: Partial<Sailor>) => Array.from({ length: 300 }, (_, seed) => (
  resolveAction(sea, known(), sailorAt(near, over), { kind: 'FIGHT' }, context(seed)).outcome.strike!.hit
)).filter(Boolean).length / 300;

const LAIRS: Record<SeaSize, number> = { SMALL: 1, MEDIUM: 2, LARGE: 3 };

describe('repaire du kraken', () => {
  test('un, deux ou trois selon la mer, en eau calme, loin du départ et les uns des autres, sans couper un passage', () => {
    for (const size of ['SMALL', 'MEDIUM', 'LARGE'] as SeaSize[]) {
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const chart = generateSea(seed, size);
        expect(chart.lairs.length).toBe(LAIRS[size]);
        for (const [index, lair] of chart.lairs.entries()) {
          expect(hexDistance(chart.start, lair)).toBeGreaterThanOrEqual(8);
          for (const key of cellsWithin(lair, 1)) expect(chart.cells.get(key)).toEqual({ islandId: null, kind: 'CALM' });
          // Un anneau d'eau complet autour de la zone : on peut toujours la contourner.
          for (const key of cellsWithin(lair, 2)) expect(chart.cells.get(key)?.islandId).toBeNull();
          for (const other of chart.lairs.slice(index + 1)) expect(hexDistance(lair, other)).toBeGreaterThanOrEqual(12);
        }
      }
    }
  });
});

describe('kraken', () => {
  test('barre sa zone tant qu il vit, puis la libère', () => {
    const direction = neighbors(near).findIndex((key) => hexDistance(key, lair) === 1);
    const move = { kind: 'MOVE', direction } as const;
    expect(actionRefusal(sea, known(), sailorAt(near), move, context())).toBe('KRAKEN');
    expect(actionRefusal(sea, known(hits(KRAKEN_LIVES.SMALL)), sailorAt(near), move, context())).toBeNull();
  });

  test('se montre entier dès qu on l aperçoit, une seule fois', () => {
    const far = cellsWithin(lair, 3).find((key) => hexDistance(key, lair) === 3 && sea.cells.get(key)?.islandId === null)!;
    const direction = neighbors(far).findIndex((key) => hexDistance(key, lair) === 2);
    const progress = createProgress(sea);
    const { outcome } = resolveAction(sea, progress, sailorAt(far), { kind: 'MOVE', direction }, context());
    expect(outcome.sightedKraken).toBe(true);
    for (const key of cellsWithin(lair, 1)) expect(outcome.revealed).toContain(key);
    applyOutcome(progress, 'me', outcome);
    expect(resolveAction(sea, progress, sailorAt(far), { kind: 'MOVE', direction }, context()).outcome.sightedKraken).toBe(false);
  });

  test('un tir coûte un vivre ; touché, il rapporte et entame la vie commune au nom du tireur', () => {
    const { sailor, outcome } = strike(true);
    expect(sailor.supplies).toBe(createSailor(sea, NOW).supplies - 1);
    expect(outcome.doubloons).toBe(KRAKEN_DOUBLOONS);
    expect(outcome.renown).toBeGreaterThan(0);
    expect(outcome.krakenHits).toEqual([{ kraken: 0, by: 'me', at: NOW }]);
    const progress = known();
    applyOutcome(progress, 'me', outcome);
    expect(krakens(sea, progress)[0]!.left).toBe(KRAKEN_LIVES.SMALL - 1);
  });

  test('raté, il ne prend rien tant que la cale a de la place ; pleine, il emporte la moins chère', () => {
    const roomy = strike(false, known(), { cargo: ['GEM', 'FRUIT'] });
    expect(roomy.sailor.cargo).toEqual(['GEM', 'FRUIT']);
    expect(roomy.outcome.lost).toEqual([]);
    expect(roomy.outcome.doubloons).toBe(0);
    expect(roomy.outcome.krakenHits).toEqual([]);

    const full = strike(false, known(), { cargo: [...Array<'GEM'>(CARGO_MAX - 1).fill('GEM'), 'FRUIT'] });
    expect(full.outcome.lost).toEqual(['FRUIT']);
  });

  test('ne s attaque ni de loin, ni une fois repoussé', () => {
    expect(availableActions(sea, known(), sailorAt(near), context())).toContainEqual({ kind: 'FIGHT' });
    expect(() => resolveAction(sea, known(), sailorAt(sea.start), { kind: 'FIGHT' }, context())).toThrow(ArchipelagoRefused);
    expect(() => resolveAction(sea, known(hits(KRAKEN_LIVES.SMALL)), sailorAt(near), { kind: 'FIGHT' }, context())).toThrow(ArchipelagoRefused);
  });

  test('la mer ne se termine pas tant qu il rôde ; le dernier coup la termine', () => {
    const progress = known(hits(KRAKEN_LIVES.SMALL - 1));
    expect(explorationPercent(sea, progress)).toBe(99);
    const { outcome } = strike(true, progress);
    expect(outcome.strike?.beaten).toBe(true);
    applyOutcome(progress, 'me', outcome);
    expect(explorationPercent(sea, progress)).toBe(100);
  });

  test('sur une grande mer, chaque kraken a sa vie, et la mer attend le dernier', () => {
    const large = generateSea(3, 'LARGE');
    const total = KRAKEN_LIVES.LARGE;
    const progress = { ...createProgress(large), discovered: new Set(large.cells.keys()), krakenHits: hits(total, 'crew', 1) };
    expect(krakens(large, progress).map(({ left }) => left)).toEqual([total, 0, total]);
    expect(krakenInReach(large, progress, large.lairs[1]!)).toBeNull();
    expect(explorationPercent(large, progress)).toBe(99);

    const target = large.lairs[2]!;
    const position = cellsWithin(target, 2).find((key) => hexDistance(key, target) === 2)!;
    const { outcome } = resolveAction(large, progress, { ...createSailor(large, NOW), position }, { kind: 'FIGHT' }, context());
    expect(outcome.strike?.kraken).toBe(2);

    progress.krakenHits.push(...hits(total, 'crew', 0), ...hits(total, 'crew', 2));
    expect(explorationPercent(large, progress)).toBe(100);
  });
});

describe('canons', () => {
  test('chaque niveau aide à viser ; la coque, elle, ne sert plus contre le kraken', () => {
    const plain = accuracy({});
    expect(plain).toBeGreaterThan(0.55);
    expect(plain).toBeLessThan(0.75);
    expect(accuracy({ ship: { ...NEW_SHIP, cannon: 3 } })).toBeGreaterThan(0.88);
    expect(accuracy({ ship: { ...NEW_SHIP, hull: 3 } })).toBe(plain);
  });
});

describe('bordée', () => {
  const recent = (by: string, kraken = 0, ago = BROADSIDE_MS / 2): KrakenHit => ({ kraken, by, at: NOW - ago });

  test('un coup au but juste après celui d un autre marin compte double', () => {
    const { outcome } = strike(true, known([recent('mate')]));
    expect(outcome.strike?.broadside).toBe(true);
    expect(outcome.krakenHits).toEqual([{ kraken: 0, by: 'me', at: NOW }, { kraken: 0, by: 'me', at: NOW }]);
    const progress = known([recent('mate')]);
    applyOutcome(progress, 'me', outcome);
    expect(krakens(sea, progress)[0]!.left).toBe(KRAKEN_LIVES.SMALL - 3);
  });

  test('ni son propre coup, ni un coup trop ancien, ni celui porté à un autre kraken ne la déclenchent', () => {
    for (const hit of [recent('me'), recent('mate', 0, BROADSIDE_MS + 1), recent('mate', 1)]) {
      const { outcome } = strike(true, known([hit]));
      expect(outcome.strike?.broadside).toBe(false);
      expect(outcome.krakenHits.length).toBe(1);
    }
  });

  test('un tir manqué ne compte rien, et un kraken presque repoussé ne prend pas plus que sa vie', () => {
    expect(strike(false, known([recent('mate')])).outcome.krakenHits).toEqual([]);
    const last = strike(true, known([...hits(KRAKEN_LIVES.SMALL - 2), recent('mate')]));
    expect(last.outcome.krakenHits.length).toBe(1);
    expect(last.outcome.strike?.beaten).toBe(true);
  });
});

describe('prime du kraken', () => {
  test('repoussé, sa prime se partage selon les coups portés, et le coup de grâce rapporte en plus', () => {
    const { outcome } = strike(true, known([...hits(10, 'ana'), ...hits(4, 'ben')]));
    expect(outcome.strike?.beaten).toBe(true);
    const pool = KRAKEN_BOUNTY.SMALL;
    expect(outcome.bounty).toEqual(new Map([['ana', (pool * 10) / 15], ['ben', Math.floor((pool * 4) / 15)], ['me', pool / 15]]));
    expect(outcome.doubloons).toBe(KRAKEN_DOUBLOONS + pool / 15 + KRAKEN_SLAYER_DOUBLOONS + PAGE_DOUBLOONS);
  });

  test('les coups d avant les primes ne comptent pas : leurs parts vont à ceux qu on connaît', () => {
    const { outcome } = strike(true, known([...hits(10, ''), ...hits(4, 'ben')]));
    const pool = KRAKEN_BOUNTY.SMALL;
    expect(outcome.bounty).toEqual(new Map([['ben', (pool * 4) / 5], ['me', pool / 5]]));
  });

  test('pas de prime tant qu il résiste', () => {
    expect(strike(true).outcome.bounty).toBeNull();
    expect(strike(false).outcome.bounty).toBeNull();
  });

  test('le coup de grâce désigne le tueur de kraken', () => {
    const progress = known([...hits(KRAKEN_LIVES.SMALL - 1, 'ana')]);
    expect(krakenSlayers(sea, progress)).toEqual(new Map());
    applyOutcome(progress, 'me', strike(true, progress).outcome);
    expect(krakenSlayers(sea, progress)).toEqual(new Map([[0, 'me']]));
  });
});
