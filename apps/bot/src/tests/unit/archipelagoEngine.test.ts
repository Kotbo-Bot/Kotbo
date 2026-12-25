import { describe, expect, test } from 'bun:test';
import {
  ArchipelagoRefused,
  CARGO_VALUE,
  ENCOUNTER_KINDS,
  FRAGMENTS_FOR_TREASURE,
  KRAKEN_LIVES,
  SUPPLY_INTERVAL_MS,
  actionRefusal,
  applyOutcome,
  availableActions,
  createProgress,
  createSailor,
  explorationPercent,
  islandActions,
  milestonesCrossed,
  refillSupplies,
  resolveAction,
  type ArchipelagoAction,
  type ArchipelagoContext,
  type Encounter,
  type Sailor,
} from '../../services/features/archipelago/archipelagoEngine.js';
import {
  SEA_RULES,
  generateSea,
  hexDistance,
  neighbors,
  type IslandType,
  type Sea,
} from '../../services/features/archipelago/archipelagoMap.js';
import {
  CARGO_MAX,
  NEW_SHIP,
  PETS,
  PET_PRICES,
  SAIL_COUNT,
  SHIP_LEVEL_MAX,
  SHIP_PARTS,
  SUPPLIES_MAX,
  cargoMax,
  suppliesMax,
  type Ship,
} from '../../services/features/archipelago/archipelagoShip.js';
import { SeededRng } from '../../utils/seededRng.js';

const NOW = Date.UTC(2026, 11, 22, 12);
const sea = generateSea(11, 'SMALL');

const context = (seed = 1, over: Partial<ArchipelagoContext> = {}): ArchipelagoContext => ({
  now: NOW,
  dayKey: '2026-12-22',
  rng: new SeededRng(seed),
  sailorId: 'me',
  ...over,
});
const sailor = (over: Partial<Sailor> = {}): Sailor => ({ ...createSailor(sea, NOW), ...over });
/** Case de mer qui borde une île du type voulu. */
const shore = (type: IslandType, on: Sea = sea): string => {
  const island = on.islands.find((entry) => entry.type === type)!;
  return island.cells.flatMap(neighbors).find((key) => on.cells.get(key)?.islandId === null)!;
};
const act = (from: Sailor, action: ArchipelagoAction, ctx = context(), progress = createProgress(sea)) =>
  resolveAction(sea, progress, from, action, ctx);
function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof ArchipelagoRefused) return error.code;
    throw error;
  }
  return 'NONE';
}
/** Place le marin à côté d'une case du type voulu, et dit dans quelle direction elle se trouve. */
function nextTo(kind: string): { position: string; direction: number; target: string } {
  for (const [target, cell] of sea.cells) {
    if (cell.kind !== kind) continue;
    const position = neighbors(target).find((key) => sea.cells.get(key)?.islandId === null);
    if (position) return { position, target, direction: neighbors(position).indexOf(target) };
  }
  throw new Error(`Aucune case ${kind}`);
}

describe('vivres', () => {
  test('un vivre revient par intervalle, sans dépasser le plafond ni perdre le reste', () => {
    const tired = sailor({ supplies: 3, suppliesAt: NOW });
    const later = refillSupplies(tired, NOW + SUPPLY_INTERVAL_MS * 2.5);
    expect(later.supplies).toBe(5);
    expect(later.suppliesAt).toBe(NOW + SUPPLY_INTERVAL_MS * 2);
    expect(refillSupplies(tired, NOW + SUPPLY_INTERVAL_MS * 99).supplies).toBe(SUPPLIES_MAX);
  });

  test('sortir du plein relance l attente à partir de maintenant', () => {
    const rested = sailor({ suppliesAt: NOW - SUPPLY_INTERVAL_MS * 50 });
    const { sailor: after } = act(rested, { kind: 'MOVE', direction: 0 });
    expect(after.supplies).toBe(SUPPLIES_MAX - 1);
    expect(after.suppliesAt).toBe(NOW);
  });

  test('sans vivres, on ne bouge plus', () => {
    expect(refusal(() => act(sailor({ supplies: 0 }), { kind: 'MOVE', direction: 0 }))).toBe('NO_SUPPLIES');
  });
});

describe('navigation', () => {
  test('avancer déplace le bateau et découvre les cases autour, une seule fois', () => {
    const progress = createProgress(sea);
    const first = act(sailor(), { kind: 'MOVE', direction: 0 }, context(), progress);
    expect(first.sailor.position).toBe(neighbors(sea.start)[0]);
    applyOutcome(progress, 'lea', first.outcome);
    const second = act(first.sailor, { kind: 'MOVE', direction: 0 }, context(), progress);
    expect(second.outcome.revealed.length).toBeGreaterThan(0);
    expect(second.outcome.revealed.some((key) => progress.discovered.has(key))).toBe(false);
    expect(first.sailor.renown).toBe(first.outcome.renown);
  });

  test('ni la terre ni le bord du monde ne se traversent', () => {
    const position = shore('FOREST');
    const direction = neighbors(position).findIndex((key) => sea.cells.get(key)?.islandId != null);
    expect(refusal(() => act(sailor({ position }), { kind: 'MOVE', direction }))).toBe('LAND');
    const edge = [...sea.cells.keys()].find((key) => neighbors(key).some((next) => !sea.cells.has(next)))!;
    const out = neighbors(edge).findIndex((key) => !sea.cells.has(key));
    expect(refusal(() => act(sailor({ position: edge }), { kind: 'MOVE', direction: out }))).toBe('EDGE');
  });

  test('un courant porte gratuitement, même sans vivres', () => {
    const { position, direction } = nextTo('CURRENT');
    expect(act(sailor({ position, supplies: 0 }), { kind: 'MOVE', direction }).sailor.supplies).toBe(0);
  });

  test('une tempête prend parfois une partie de la cale, jamais toute, jamais le bateau', () => {
    const { position, direction, target } = nextTo('STORM');
    const losses = Array.from({ length: 60 }, (_, seed) => {
      const from = sailor({ position, cargo: ['FRUIT', 'SPICE', 'PEARL', 'RELIC', 'GEM', 'FRUIT'] });
      const { sailor: after, outcome } = act(from, { kind: 'MOVE', direction }, context(seed));
      expect(after.position).toBe(target);
      expect(after.cargo.length + outcome.lost.length).toBe(6);
      return outcome.lost.length;
    });
    expect(new Set(losses)).toEqual(new Set([0, 2]));
  });

  test('voir une terre révèle toute l île et la donne à son découvreur', () => {
    const progress = createProgress(sea);
    const island = sea.islands[0];
    const outer = [...sea.cells.keys()].find((key) =>
      sea.cells.get(key)!.islandId === null && hexDistance(key, island.center) === 3
      && neighbors(key).some((next) => sea.cells.get(next)?.islandId === null && hexDistance(next, island.center) === 2))!;
    const direction = neighbors(outer).findIndex((key) => sea.cells.get(key)?.islandId === null && hexDistance(key, island.center) === 2);
    const { outcome } = act(sailor({ position: outer }), { kind: 'MOVE', direction }, context(), progress);
    expect(outcome.foundIslands).toEqual([island.id]);
    applyOutcome(progress, 'lea', outcome);
    applyOutcome(progress, 'noe', outcome);
    expect(progress.founders.get(island.id)).toBe('lea');
    expect(island.cells.every((key) => progress.discovered.has(key))).toBe(true);
  });
});

describe('épaves', () => {
  test('la première fouille prend tout, la suivante est refusée', () => {
    const progress = createProgress(sea);
    const { target } = nextTo('WRECK');
    const { sailor: after, outcome } = act(sailor({ position: target }), { kind: 'LOOT' }, context(), progress);
    expect(after.cargo.length).toBeGreaterThan(0);
    applyOutcome(progress, 'lea', outcome);
    expect(refusal(() => act(sailor({ position: target }), { kind: 'LOOT' }, context(), progress))).toBe('NOTHING_HERE');
  });
});

describe('îles', () => {
  test('le village achète toute la cale, sans coûter de vivre, autant de fois qu on veut', () => {
    const from = sailor({ position: shore('VILLAGE'), supplies: 0, cargo: ['FRUIT', 'GEM'] });
    const { sailor: after, outcome } = act(from, { kind: 'SELL' }, context());
    expect(outcome.doubloons).toBe(CARGO_VALUE.FRUIT + CARGO_VALUE.GEM);
    expect(after.doubloons).toBe(outcome.doubloons);
    expect(after.cargo).toEqual([]);
    expect(refusal(() => act(after, { kind: 'SELL' }))).toBe('EMPTY_CARGO');
    expect(act({ ...after, cargo: ['FRUIT'] }, { kind: 'SELL' }).outcome.doubloons).toBe(CARGO_VALUE.FRUIT);
  });

  test('chaque île dit ce qu elle offre, même quand c est refusé', () => {
    const ruins = sea.islands.find((entry) => entry.type === 'RUINS')!;
    expect(islandActions(sea, createProgress(sea), ruins, '2026-12-22')).toEqual([{ kind: 'SEARCH', daring: false }, { kind: 'SEARCH', daring: true }]);
    const tired = sailor({ position: shore('RUINS'), supplies: 0 });
    expect(actionRefusal(sea, createProgress(sea), tired, islandActions(sea, createProgress(sea), ruins, '2026-12-22')[0], context())).toBe('NO_SUPPLIES');
  });

  test('le phare ne s allume qu une fois et dégage les alentours pour tous', () => {
    const progress = createProgress(sea);
    const position = shore('LIGHTHOUSE');
    const { outcome } = act(sailor({ position }), { kind: 'LIGHT' }, context(), progress);
    applyOutcome(progress, 'lea', outcome);
    const island = sea.islands.find((entry) => entry.id === outcome.litIsland)!;
    for (const key of sea.cells.keys()) {
      if (hexDistance(key, island.center) <= SEA_RULES.SUNNY.lighthouseRadius) expect(progress.discovered.has(key)).toBe(true);
    }
    expect(refusal(() => act(sailor({ position }), { kind: 'LIGHT' }, context(), progress))).toBe('ALREADY_LIT');
  });

  test('une île ne se fouille qu une fois par jour et par membre', () => {
    const { sailor: after } = act(sailor({ position: shore('FOREST') }), { kind: 'GATHER' });
    expect(after.cargo.length).toBeGreaterThan(0);
    expect(refusal(() => act(after, { kind: 'GATHER' }))).toBe('ALREADY_VISITED');
    expect(act(after, { kind: 'GATHER' }, context(2, { dayKey: '2026-12-23' })).sailor.cargo.length).toBeGreaterThan(after.cargo.length);
  });

  test('la fouille prudente ne coûte jamais de cale, la risquée rapporte plus ou fait perdre', () => {
    const from = () => sailor({ position: shore('RUINS'), cargo: ['FRUIT', 'FRUIT', 'FRUIT', 'FRUIT'] });
    const runs = (daring: boolean) => Array.from({ length: 80 }, (_, seed) => act(from(), { kind: 'SEARCH', daring }, context(seed)).outcome);
    expect(runs(false).every((outcome) => outcome.lost.length === 0 && outcome.gained.length > 0)).toBe(true);
    const daring = runs(true);
    expect(daring.some((outcome) => outcome.lost.length > 0)).toBe(true);
    expect(daring.every((outcome) => (outcome.lost.length > 0) !== (outcome.gained.length > 0))).toBe(true);
  });

  test('risquer reste possible et utile même la cale vide', () => {
    const outcomes = Array.from({ length: 40 }, (_, seed) => act(sailor({ position: shore('VOLCANO') }), { kind: 'CLIMB' }, context(seed)).outcome);
    expect(outcomes.some((outcome) => outcome.gained.includes('GEM'))).toBe(true);
    expect(outcomes.some((outcome) => outcome.gained.length === 0)).toBe(true);
  });

  test('le trésor demande ses fragments, puis les consomme', () => {
    const position = shore('TREASURE');
    expect(refusal(() => act(sailor({ position, fragments: FRAGMENTS_FOR_TREASURE - 1 }), { kind: 'DIG' }))).toBe('MISSING_FRAGMENTS');
    const { sailor: after, outcome } = act(sailor({ position, fragments: FRAGMENTS_FOR_TREASURE + 1 }), { kind: 'DIG' });
    expect(after.fragments).toBe(1);
    expect(outcome.doubloons).toBeGreaterThan(0);
  });

  test('une action qui ne correspond pas au lieu est refusée', () => {
    expect(refusal(() => act(sailor(), { kind: 'SELL' }))).toBe('NOTHING_HERE');
    expect(refusal(() => act(sailor({ position: shore('FOREST') }), { kind: 'CLIMB' }))).toBe('NOTHING_HERE');
  });
});

describe('cale', () => {
  const full = () => Array.from({ length: CARGO_MAX }, () => 'FRUIT' as const);

  test('pleine, elle bloque la récolte plutôt que de perdre le butin', () => {
    expect(refusal(() => act(sailor({ position: shore('FOREST'), cargo: full() }), { kind: 'GATHER' }))).toBe('CARGO_FULL');
  });

  test('elle ne déborde jamais', () => {
    for (let seed = 0; seed < 40; seed++) {
      const from = sailor({ position: shore('RUINS'), cargo: full().slice(1) });
      expect(act(from, { kind: 'SEARCH', daring: true }, context(seed)).sailor.cargo.length).toBeLessThanOrEqual(CARGO_MAX);
    }
  });
});

describe('écran', () => {
  test('les actions proposées sont exactement celles que le moteur accepte', () => {
    const progress = createProgress(sea);
    const from = sailor({ position: shore('RUINS') });
    const offered = availableActions(sea, progress, from, context());
    expect(offered).toContainEqual({ kind: 'SEARCH', daring: true });
    expect(offered).not.toContainEqual({ kind: 'SELL' });
    for (const action of offered) expect(refusal(() => act(from, action, context(), progress))).toBe('NONE');
    expect(availableActions(sea, progress, sailor({ supplies: 0 }), context()).every((action) => ['MOVE', 'SOS', 'PHOTO'].includes(action.kind))).toBe(true);
  });

  test('résoudre une action ne modifie ni le marin ni la mer reçus', () => {
    const progress = createProgress(sea);
    const from = sailor();
    const before = structuredClone({ from, discovered: progress.discovered });
    act(from, { kind: 'MOVE', direction: 2 }, context(), progress);
    expect({ from, discovered: progress.discovered }).toEqual(before);
  });
});

describe('exploration commune', () => {
  test('le pourcentage n atteint cent que mer finie', () => {
    const progress = { ...createProgress(sea), krakenHits: Array.from({ length: KRAKEN_LIVES.SMALL }, () => ({ kraken: 0, by: '', at: 0 })) };
    for (const key of sea.cells.keys()) progress.discovered.add(key);
    expect(explorationPercent(sea, progress)).toBe(100);
    progress.discovered.delete(sea.start);
    expect(explorationPercent(sea, progress)).toBe(99);
  });

  test('chaque palier ne tombe qu une fois, même franchi d un bond', () => {
    expect(milestonesCrossed(49, 50)).toEqual([50]);
    expect(milestonesCrossed(50, 51)).toEqual([]);
    expect(milestonesCrossed(40, 100)).toEqual([50, 100]);
  });
});

describe('rencontres', () => {
  const meet = (encounter: Encounter, choice: 0 | 1, over: Partial<Sailor> = {}, seed = 1) =>
    act(sailor({ encounter, supplies: 5, ...over }), { kind: 'MEET', choice }, context(seed));
  /** Les deux issues possibles d'un choix, cherchées parmi quelques hasards. */
  const outcomes = (encounter: Encounter, choice: 0 | 1, over: Partial<Sailor> = {}) => {
    const results = Array.from({ length: 40 }, (_, seed) => meet(encounter, choice, over, seed));
    return { won: results.find((result) => result.outcome.meeting?.won)!, lost: results.find((result) => !result.outcome.meeting?.won) };
  };

  test('naviguer en eau calme en amène parfois une, jamais sur un courant', () => {
    const calm = nextTo('CALM');
    const met = Array.from({ length: 300 }, (_, seed) => act(sailor({ position: calm.position }), { kind: 'MOVE', direction: calm.direction }, context(seed)).sailor.encounter);
    const share = met.filter(Boolean).length / met.length;
    expect(share).toBeGreaterThan(0.06);
    expect(share).toBeLessThan(0.2);
    const drift = nextTo('CURRENT');
    for (let seed = 0; seed < 100; seed++) {
      expect(act(sailor({ position: drift.position }), { kind: 'MOVE', direction: drift.direction }, context(seed)).sailor.encounter).toBeNull();
    }
  });

  test('marchand et pirates ne s intéressent pas à une cale vide', () => {
    const calm = nextTo('CALM');
    for (let seed = 0; seed < 300; seed++) {
      const { encounter } = act(sailor({ position: calm.position }), { kind: 'MOVE', direction: calm.direction }, context(seed)).sailor;
      expect(['MERCHANT', 'PIRATES']).not.toContain(encounter as string);
    }
  });

  test('elle attend une réponse avant toute autre action, puis disparaît', () => {
    const waiting = sailor({ encounter: 'BOTTLE' });
    expect(availableActions(sea, createProgress(sea), waiting, context())).toEqual([{ kind: 'MEET', choice: 0 }, { kind: 'MEET', choice: 1 }]);
    expect(refusal(() => act(waiting, { kind: 'MOVE', direction: 0 }))).toBe('ENCOUNTER');
    expect(meet('BOTTLE', 1).sailor.encounter).toBeNull();
    expect(refusal(() => act(sailor(), { kind: 'MEET', choice: 0 }))).toBe('NOTHING_HERE');
  });

  test('il reste toujours une réponse possible, cale vide ou pleine, même sans vivres', () => {
    for (const encounter of ENCOUNTER_KINDS) {
      for (const cargo of [[], Array(CARGO_MAX).fill('FRUIT')] as Sailor['cargo'][]) {
        expect(availableActions(sea, createProgress(sea), sailor({ encounter, cargo, supplies: 0 }), context()).length).toBeGreaterThan(0);
      }
    }
  });

  test('la bouteille donne parfois un fragment, ou deux vivres à coup sûr', () => {
    const { won, lost } = outcomes('BOTTLE', 0);
    expect(won.sailor.fragments).toBe(1);
    expect(lost!.sailor.fragments).toBe(0);
    expect(meet('BOTTLE', 1).sailor.supplies).toBe(7);
  });

  test('le marchand prend l objet le moins cher contre une caisse surprise ou trois vivres', () => {
    const swap = meet('MERCHANT', 0, { cargo: ['GEM', 'FRUIT'] });
    expect(swap.outcome.lost).toEqual(['FRUIT']);
    expect(swap.sailor.cargo.length).toBe(2);
    const food = meet('MERCHANT', 1, { cargo: ['GEM', 'FRUIT'] });
    expect(food.sailor.cargo).toEqual(['GEM']);
    expect(food.sailor.supplies).toBe(8);
  });

  test('le naufragé se secourt pour la renommée, ou se pille pour le butin', () => {
    expect(meet('CASTAWAY', 0).outcome.gained.length).toBe(2);
    expect(meet('CASTAWAY', 1).outcome.renown).toBe(20);
    expect(refusal(() => meet('CASTAWAY', 0, { cargo: Array(CARGO_MAX).fill('FRUIT') }))).toBe('CARGO_FULL');
  });

  test('la baleine montre la voie, ou des perles à qui plonge', () => {
    expect(meet('WHALE', 0).outcome.revealed.length).toBeGreaterThan(0);
    const { won, lost } = outcomes('WHALE', 1);
    expect(won.sailor.cargo).toEqual(['PEARL', 'PEARL']);
    expect(lost!.sailor.cargo).toEqual([]);
  });

  test('les pirates : fuir coûte un objet, se battre rapporte ou coûte la moitié de la cale', () => {
    const cargo: Sailor['cargo'] = ['FRUIT', 'GEM', 'SPICE', 'SPICE'];
    expect(meet('PIRATES', 1, { cargo }).outcome.lost).toEqual(['FRUIT']);
    const { won, lost } = outcomes('PIRATES', 0, { cargo });
    expect(won.outcome.gained.length).toBe(2);
    expect(won.outcome.renown).toBe(10);
    expect(lost!.outcome.lost.length).toBe(2);
  });
});

describe('bateau', () => {
  const ship = (over: Partial<Ship>): Ship => ({ ...NEW_SHIP, ...over });

  test('chaque niveau agrandit la cale et la réserve de vivres', () => {
    expect(cargoMax(NEW_SHIP)).toBe(CARGO_MAX);
    expect(cargoMax(ship({ hold: 2 }))).toBe(CARGO_MAX + 6);
    expect(suppliesMax(ship({ pantry: 3 }))).toBe(SUPPLIES_MAX + 6);
    const rested = refillSupplies(sailor({ supplies: 0, ship: ship({ pantry: 1 }) }), NOW + SUPPLY_INTERVAL_MS * 100);
    expect(rested.supplies).toBe(SUPPLIES_MAX + 2);
  });

  test('une coque renforcée perd moins souvent sa cale en tempête', () => {
    const storm = nextTo('STORM');
    const hits = (hull: number) => Array.from({ length: 300 }, (_, seed) =>
      act(sailor({ position: storm.position, cargo: ['FRUIT'], ship: ship({ hull }) }), { kind: 'MOVE', direction: storm.direction }, context(seed)))
      .filter(({ outcome }) => outcome.lost.length > 0).length;
    expect(hits(3)).toBeLessThan(hits(0) / 3);
  });

  test('améliorer se paie en doublons, jusqu au niveau maximum', () => {
    const first = act(sailor({ doubloons: 160, renown: 5 }), { kind: 'UPGRADE', part: 'hold' });
    expect(first.outcome.doubloons).toBe(-150);
    expect(first.sailor.doubloons).toBe(10);
    expect(first.sailor.renown).toBe(5);
    expect(first.sailor.ship.hold).toBe(1);
    expect(first.sailor.supplies).toBe(SUPPLIES_MAX);
    expect(refusal(() => act(sailor({ doubloons: 149 }), { kind: 'UPGRADE', part: 'hold' }))).toBe('TOO_POOR');
    expect(refusal(() => act(sailor({ doubloons: 5000, ship: ship({ hull: SHIP_LEVEL_MAX }) }), { kind: 'UPGRADE', part: 'hull' }))).toBe('MAXED');
  });

  test('les canons s achètent comme le reste, et un vieux bateau en est dépourvu', () => {
    expect(SHIP_PARTS).toContain('cannon');
    expect(NEW_SHIP.cannon).toBe(0);
    const armed = act(sailor({ doubloons: 150 }), { kind: 'UPGRADE', part: 'cannon' });
    expect(armed.sailor.ship.cannon).toBe(1);
    expect(armed.outcome.doubloons).toBe(-150);
  });

  test('un compagnon s adopte une fois, puis monte à bord ou reste au port sans rien coûter', () => {
    const [first, second] = PETS;
    const adopted = act(sailor({ doubloons: PET_PRICES[first] + PET_PRICES[second] }), { kind: 'PET', pet: first });
    expect(adopted.outcome.doubloons).toBe(-PET_PRICES[first]);
    expect(adopted.sailor.ship).toMatchObject({ pets: [first], pet: first });
    expect(adopted.sailor.supplies).toBe(SUPPLIES_MAX);

    const both = act(adopted.sailor, { kind: 'PET', pet: second }).sailor;
    expect(both.ship).toMatchObject({ pets: [first, second], pet: second });
    expect(both.doubloons).toBe(0);
    const back = act(both, { kind: 'PET', pet: first }).sailor;
    expect(back.ship.pet).toBe(first);
    expect(act(back, { kind: 'PET', pet: first }).sailor.ship).toMatchObject({ pets: [first, second], pet: null });
    expect(NEW_SHIP.pets).toEqual([]);
    expect(refusal(() => act(sailor({ doubloons: PET_PRICES[first] - 1 }), { kind: 'PET', pet: first }))).toBe('TOO_POOR');
  });

  test('changer de voiles est gratuit et fait le tour des couleurs', () => {
    let current = sailor();
    const seen = new Set<number>();
    for (let turn = 0; turn < SAIL_COUNT; turn++) {
      current = act(current, { kind: 'SAIL' }).sailor;
      seen.add(current.ship.sail!);
    }
    expect(seen.size).toBe(SAIL_COUNT);
    expect(current.supplies).toBe(SUPPLIES_MAX);
  });
});
