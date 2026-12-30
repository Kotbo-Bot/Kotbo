import { describe, expect, mock, test } from 'bun:test';
import type { APIButtonComponentWithCustomId, APIStringSelectComponent } from 'discord.js';

mock.module('../../utils/db.js', () => ({ default: {}, prisma: {}, prismaRead: {} }));

const { ENCOUNTER_KINDS, RAID_LIVES, SUPPLY_INTERVAL_MS, createProgress, createSailor, explorationPercent, islandAt, raidOn } = await import('../../services/features/archipelago/archipelagoEngine');
const { cellsWithin, generateSea, hexDistance, neighbors, townOf, whaleCell } = await import('../../services/features/archipelago/archipelagoMap');
const { foesOf } = await import('../../services/features/archipelago/archipelagoFoes');
const { CARGO_MAX, DECORS, DECOR_SLOTS, NEW_SHIP, SHIP_LEVEL_MAX } = await import('../../services/features/archipelago/archipelagoShip');
const { actionId, bestiaryLines, buildRulesView, clueTexts, contractLines, decorComponents, encounterComponents, islandComponents, outcomeLines, parseArchipelagoRoute, riddleComponents, seaComponents, shipComponents, statusLines, townLines } = await import('../../services/features/archipelago/archipelagoPanel');
const { actionsOf } = await import('../helpers/actionNodes');
const { SeededRng } = await import('../../utils/seededRng');
type Island = ReturnType<typeof generateSea>['islands'][number];

const sea = generateSea(42, 'SMALL');
const progress = createProgress(sea);
const NOW = Date.UTC(2026, 11, 22, 12);
const december = Array.from({ length: 31 }, (_, index) => `2026-12-${String(index + 1).padStart(2, '0')}`);
/** Un jour sans siège, puis un jour de siège, pour une ville qui a grandi. */
const DAY = december.find((day) => !raidOn(sea, { townGifts: 9999 }, day))!;
const SIEGE = december.find((day) => raidOn(sea, { townGifts: 9999 }, day))!;

function game(over: Partial<ReturnType<typeof createSailor>> = {}) {
  return {
    seaNumber: 3,
    version: 7,
    sea,
    progress,
    percent: explorationPercent(sea, progress),
    sailor: { ...createSailor(sea, NOW), ...over },
    context: { now: NOW, dayKey: DAY, rng: new SeededRng(1), sailorId: 'me' },
    bonus: 0,
  };
}

const buttons = (rows: ReturnType<typeof seaComponents>) =>
  rows.flatMap((row) => row.toJSON().components).filter((entry) => 'custom_id' in entry) as APIButtonComponentWithCustomId[];

const berthOf = (island: Island): string =>
  island.cells.flatMap((cell) => neighbors(cell)).find((cell) => sea.cells.has(cell) && islandAt(sea, cell)?.id === island.id)!;

function shoreOf(type: Island['type']): { island: Island; position: string } {
  const island = sea.islands.find((entry) => entry.type === type)!;
  return { island, position: berthOf(island) };
}

describe('boutons de L Archipel', () => {
  test('un bouton d action se relit tel qu il a été écrit', () => {
    for (const action of [{ kind: 'MOVE', direction: 5 }, { kind: 'COURSE', island: 12 }, { kind: 'SEARCH', daring: true }, { kind: 'SELL' }, { kind: 'GIVE' }, { kind: 'PHOTO' }, { kind: 'MEET', choice: 1 }, { kind: 'UPGRADE', part: 'hull' }, { kind: 'UPGRADE', part: 'cannon' }, { kind: 'HUNT' }, { kind: 'SAIL' }, { kind: 'PET', pet: 'PARROT' }, { kind: 'FIGHT' }, { kind: 'SOS' }, { kind: 'RESCUE' }, { kind: 'DIVE' }, ...DECORS.map((decor) => ({ kind: 'DECOR', decor }) as const)] as const) {
      expect(parseArchipelagoRoute(actionId('u1', game(), action))).toEqual({ kind: 'act', ownerId: 'u1', seaNumber: 3, version: 7, action });
    }
  });

  test('près de la baleine blanche, un bouton photo apparaît, éteint une fois la photo prise', () => {
    const whale = whaleCell(sea, DAY);
    const known = { ...progress, discovered: new Set(sea.cells.keys()) };
    const read = (over = {}, seen = known) => buttons(seaComponents({ ...game({ position: whale, supplies: 0, ...over }), progress: seen }, 'u1', 'fr')).find((entry) => entry.custom_id.endsWith(':photo'));
    expect(read()?.disabled).toBe(false);
    expect(read({ photoDay: DAY })?.disabled).toBe(true);
    expect(read({}, progress)).toBeUndefined();
  });

  test('la ville propose de donner tant qu elle peut grandir, et dit ce qu il lui manque', () => {
    const at = (townGifts: number) => ({ ...game({ cargo: ['GEM'] }), progress: { ...progress, townGifts } });
    const labels = (townGifts: number) => buttons(islandComponents(at(townGifts), townOf(sea), 'u1', 'fr').rows).map((entry) => entry.custom_id.split(':').at(-1));
    expect(labels(0)).toContain('give');
    expect(labels(9999)).not.toContain('give');
    expect([townLines(at(0), 'fr').length, townLines(at(4), 'fr').length, townLines(at(9999), 'fr').length]).toEqual([1, 2, 1]);
  });

  test('près d un corsaire, un bouton d attaque apparaît, éteint une fois vaincu ce jour-là', () => {
    const corsair = foesOf(sea, DAY, NOW)[0]!;
    const known = { ...progress, discovered: new Set(sea.cells.keys()) };
    const read = (over = {}) => buttons(seaComponents({ ...game({ position: corsair.cell, ...over }), progress: known }, 'u1', 'fr')).find((entry) => entry.custom_id.endsWith(':hunt'));
    expect(read()?.disabled).toBe(false);
    expect(read()?.label).toContain('corsaires');
    expect(read({ hunts: { [corsair.id]: DAY } })?.disabled).toBe(true);
    expect(buttons(seaComponents(game(), 'u1', 'fr')).some((entry) => entry.custom_id.endsWith(':hunt'))).toBe(false);
  });

  test('pendant un siège, la ville appelle à la défense et dit ce qu il reste d assaillants', () => {
    const besieged = { ...game({ cargo: ['GEM'], position: berthOf(townOf(sea)) }), progress: { ...progress, townGifts: 9999 }, context: { ...game().context, dayKey: SIEGE } };
    const { rows, refusals } = islandComponents(besieged, townOf(sea), 'u1', 'fr');
    const codes = buttons(rows).map((entry) => entry.custom_id.split(':').at(-1));
    expect(codes).toContain('defend');
    expect(buttons(rows).find((entry) => entry.custom_id.endsWith(':sell'))?.disabled).toBe(true);
    expect(refusals.join()).toContain('assiégée');
    expect(townLines(besieged, 'fr').join()).toContain(`${RAID_LIVES.SMALL}/${RAID_LIVES.SMALL}`);
    expect(townLines({ ...besieged, context: game().context, progress: { ...besieged.progress, pillagedOn: DAY } }, 'fr').join()).toContain('Pillée');
  });

  test('le bestiaire montre ce qui est vaincu et où chercher le reste', () => {
    const lines = bestiaryLines({ CORSAIR: 3 }, 'fr');
    expect(lines.filter((line) => line.startsWith('- ')).length).toBe(6);
    expect(lines.join()).toContain('Corsaires');
    expect(lines.join()).toContain('???');
    expect(parseArchipelagoRoute('arc:beasts:u1')).toEqual({ kind: 'screen', ownerId: 'u1', screen: 'beasts' });
  });

  test('le tableau des primes s ouvre avec la ville et suit ce que le marin a fait', () => {
    const at = (townGifts: number, over = {}) => ({ ...game(over), progress: { ...progress, townGifts } });
    expect(contractLines(at(0), 'fr').length).toBe(1);
    const lines = contractLines(at(9999, { contracts: { day: DAY, counts: { CORSAIR: 2 }, paid: ['CORSAIR'] } }), 'fr');
    expect(lines.length).toBe(2);
    expect(lines.join()).toContain('remplie');
    expect(contractLines(at(9999), 'fr').join()).toContain('0/2');
  });

  test('les règles tiennent dans un message, dans les deux langues', () => {
    for (const locale of ['fr', 'en'] as const) {
      const texts = JSON.stringify(buildRulesView('u1', locale, []).container!.toJSON()).length;
      expect(texts).toBeLessThan(4000);
    }
  });

  test('un bouton inconnu ou tronqué est ignoré', () => {
    for (const id of ['arc:', 'arc:do:u1', 'arc:do:u1:1:x:sell', 'arc:do:u1:1:1:constructor', 'arc:sink:u1', 'twr:sea:u1']) {
      expect(parseArchipelagoRoute(id)).toBeNull();
    }
  });

  test('près du kraken, un bouton d attaque apparaît, éteint sans vivre, et sa zone est barrée', () => {
    const near = cellsWithin(sea.lairs[0]!, 2).find((key) => hexDistance(key, sea.lairs[0]!) === 2)!;
    const read = (over = {}) => buttons(seaComponents(game({ position: near, ...over }), 'u1', 'fr'));
    const attack = (list: ReturnType<typeof read>) => list.find((entry) => entry.custom_id.endsWith(':fight'));
    expect(attack(read())?.disabled).toBe(false);
    expect(attack(read({ supplies: 0 }))?.disabled).toBe(true);
    expect(attack(buttons(seaComponents(game(), 'u1', 'fr')))).toBeUndefined();
    const barred = neighbors(near).findIndex((key) => hexDistance(key, sea.lairs[0]!) === 1);
    expect(read().find((entry) => entry.custom_id.endsWith(`:m${barred}`))?.disabled).toBe(true);
  });

  test('chaque compagnon a son bouton, éteint s il est trop cher, allumé s il est déjà adopté', () => {
    const pets = (over: object) => buttons(shipComponents(game(over), 'u1', 'fr')).filter((entry) => {
      const route = parseArchipelagoRoute(entry.custom_id);
      return route?.kind === 'act' && route.action.kind === 'PET';
    });
    expect(pets({ doubloons: 0 }).map((entry) => entry.disabled)).toEqual([true, true, true]);
    const owner = pets({ doubloons: 0, ship: { ...NEW_SHIP, pets: ['CAT'], pet: 'CAT' } });
    expect(owner.filter((entry) => !entry.disabled).length).toBe(1);
  });

  test('la mer propose six directions distinctes, sur des rangées que Discord accepte', () => {
    const rows = seaComponents(game(), 'u1', 'fr');
    expect(rows.length).toBeLessThanOrEqual(5);
    for (const row of rows) expect(row.components.length).toBeLessThanOrEqual(5);
    const ids = buttons(rows).map((entry) => entry.custom_id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => parseArchipelagoRoute(id)?.kind === 'act').length).toBe(6);
  });

  test('la liste des caps propose les îles connues, et chaque choix est une action', () => {
    const known = { ...progress, discovered: new Set(sea.cells.keys()) };
    const list = (over = {}, seen = known) => seaComponents({ ...game(over), progress: seen }, 'u1', 'fr')
      .flatMap((row) => row.toJSON().components).find((entry) => 'options' in entry) as APIStringSelectComponent | undefined;
    const options = list()!.options;
    expect(options.length).toBeGreaterThan(5);
    expect(options.length).toBeLessThanOrEqual(25);
    for (const { value, label } of options) {
      const route = parseArchipelagoRoute(value);
      expect(route?.kind === 'act' && route.action.kind === 'COURSE' && sea.islands[route.action.island].name === label).toBe(true);
    }
    expect(list({ supplies: 0 })?.disabled).toBe(true);
    expect(list({ supplies: 1 })!.options.at(-1)!.description).toContain('faute de vivres');
    expect(list({}, { ...progress, discovered: new Set([sea.start]) })).toBeUndefined();
  });

  test('sur une grande mer, la liste garde la ville même au loin', () => {
    const large = generateSea(42, 'LARGE');
    const far = [...large.cells].filter(([, cell]) => cell.islandId === null).map(([key]) => key)
      .reduce((best, key) => (hexDistance(key, large.start) > hexDistance(best, large.start) ? key : best), large.start);
    const away = { ...game({ position: far }), sea: large, progress: { ...createProgress(large), discovered: new Set(large.cells.keys()) } };
    const list = seaComponents(away, 'u1', 'fr').flatMap((row) => row.toJSON().components).find((entry) => 'options' in entry) as APIStringSelectComponent;
    expect(list.options.length).toBe(25);
    expect(list.options.map(({ label }) => label)).toContain(townOf(large).name);
  });

  test('avec la liste des caps et une île à quai, la mer tient sur cinq rangées', () => {
    const known = { ...progress, discovered: new Set(sea.cells.keys()) };
    expect(seaComponents({ ...game({ position: shoreOf('RUINS').position }), progress: known }, 'u1', 'fr').length).toBe(5);
  });

  test('en mer, l énigme, le classement, les règles, le bestiaire et les décorations sont dans le menu', () => {
    const { buttons: visible, menu } = actionsOf({ components: seaComponents(game(), 'u1', 'fr') });
    expect(visible.filter((id) => id !== 'do')).toEqual(['sea', 'ship']);
    expect(menu.map((group) => group.actions)).toEqual([['riddle', 'top', 'rules'], ['beasts', 'decor']]);
  });

  test('sans vivres, les directions restent visibles mais éteintes', () => {
    const calm = [...sea.cells].find(([cell, content]) => content.kind === 'CALM'
      && neighbors(cell).every((next) => sea.cells.get(next)?.kind !== 'CURRENT'))![0];
    const rows = seaComponents(game({ position: calm, supplies: 0 }), 'u1', 'fr');
    const moves = buttons(rows).filter((entry) => entry.custom_id.includes(':do:') && /:m\d$/.test(entry.custom_id));
    expect(moves.every((entry) => entry.disabled)).toBe(true);
  });

  test('une île déjà visitée aujourd hui le dit au lieu de disparaître', () => {
    const { island, position } = shoreOf('RUINS');
    const { rows, refusals } = islandComponents(game({ position, visits: { [island.id]: DAY } }), island, 'u1', 'fr');
    const actions = buttons(rows).filter((entry) => entry.custom_id.includes(':do:'));
    expect(actions.length).toBe(2);
    expect(actions.every((entry) => entry.disabled)).toBe(true);
    expect(refusals.length).toBe(1);
  });
});

describe('rencontres et bateau', () => {
  test('une rencontre propose deux réponses, et dit pourquoi l une est éteinte', () => {
    for (const encounter of ENCOUNTER_KINDS) {
      const { rows, refusals } = encounterComponents(game({ encounter, cargo: ['FRUIT'] }), encounter, 'u1', 'fr');
      expect(buttons(rows).map((entry) => Boolean(entry.disabled))).toEqual([false, false]);
      expect(refusals).toEqual([]);
    }
    const full = encounterComponents(game({ encounter: 'CASTAWAY', cargo: Array(CARGO_MAX).fill('FRUIT') }), 'CASTAWAY', 'u1', 'fr');
    expect(buttons(full.rows).map((entry) => Boolean(entry.disabled))).toEqual([true, false]);
    expect(full.refusals.length).toBe(1);
  });

  test('une amélioration trop chère ou au maximum est éteinte, les voiles restent libres', () => {
    const states = (over: object, doubloons: number) => buttons(shipComponents(game({ doubloons, ship: { ...NEW_SHIP, ...over } }), 'u1', 'fr').slice(0, 1)).map((entry) => Boolean(entry.disabled));
    expect(states({}, 0)).toEqual([true, true, true, true, false]);
    expect(states({ hold: SHIP_LEVEL_MAX, hull: 1 }, 399)).toEqual([true, false, true, false, false]);
  });
});

describe('entraide, décorations et énigme', () => {
  const codes = (rows: ReturnType<typeof seaComponents>) => buttons(rows).filter((entry) => entry.custom_id.includes(':do:')).map((entry) => entry.custom_id.split(':').at(-1));

  test('l appel à l aide n apparaît que sans vivre, le secours que près d un marin en détresse', () => {
    expect(codes(seaComponents(game(), 'u1', 'fr'))).not.toContain('sos');
    expect(codes(seaComponents(game({ supplies: 0 }), 'u1', 'fr'))).toContain('sos');
    expect(codes(seaComponents(game(), 'u1', 'fr'))).not.toContain('rescue');
    const near = { ...game(), progress: { ...progress, castaways: new Map([['lea', neighbors(sea.start)[0]]]) } };
    expect(codes(seaComponents(near, 'u1', 'fr'))).toContain('rescue');
  });

  test('toutes les décorations tiennent sur les rangées de Discord, les trop chères éteintes', () => {
    const rows = decorComponents(game({ doubloons: 0, ship: { ...NEW_SHIP, decors: ['STAR'] } }), 'u1', 'fr');
    expect(rows.length).toBe(DECOR_SLOTS.length + 1);
    expect(rows.length).toBeLessThanOrEqual(5);
    expect(codes(rows)).toEqual(DECORS.map((decor) => decor.toLowerCase()));
    expect(buttons(rows).filter((entry) => entry.custom_id.includes(':do:') && !entry.disabled).map((entry) => entry.custom_id.split(':').at(-1))).toEqual(['star']);
  });

  test('trois indices distincts, et plus de plongée une fois le trésor trouvé', () => {
    expect(new Set(clueTexts(sea.riddle!, 'fr')).size).toBe(3);
    expect(codes(riddleComponents(game(), 'u1', 'fr'))).toEqual(['dive']);
    expect(codes(riddleComponents({ ...game(), progress: { ...progress, riddleBy: 'lea' } }, 'u1', 'fr'))).toEqual([]);
  });
});

describe('état du marin', () => {
  test('les vivres regagnés pendant une absence sont comptés sans attendre une action', () => {
    const away = (hours: number) => statusLines(game({ supplies: 3, suppliesAt: NOW - hours * 3_600_000 }), 'fr')[0];
    const perSupply = SUPPLY_INTERVAL_MS / 3_600_000;
    expect(away(perSupply * 2 + 1)).toContain('5/12');
    expect(away(perSupply * 2 + 1)).toContain('<t:');
    expect(away(perSupply * 100)).toContain('12/12');
    expect(away(perSupply * 100)).not.toContain('<t:');
  });
});

describe('récit de l action', () => {
  const quiet = {
    doubloons: 0, gained: [], lost: [], fragments: 0, supplies: 0, renown: 0, revealed: [], foundIslands: [], litIsland: null, lootedCell: null, meeting: null, sightedKraken: false,
    strike: null, krakenHits: [], bounty: null, raidHits: [], raid: null, hunt: null, contracts: [], bestiary: null, rescued: null, dive: null, gifts: 0, townStage: null, photo: null, course: null,
  };

  test('une traversée calme ne raconte rien', () => {
    expect(outcomeLines({ kind: 'MOVE', direction: 0 }, quiet, { sea }, 'fr')).toEqual([]);
  });

  test('un cap raconte l arrivée ou l arrêt en route, et la tempête traversée', () => {
    const told = (arrived: boolean, over = {}) => outcomeLines({ kind: 'COURSE', island: 1 }, { ...quiet, course: { island: 1, cells: 4, arrived }, ...over }, { sea }, 'fr').join('\n');
    expect(told(true)).toContain(sea.islands[1].name);
    expect(told(false)).toContain('en route');
    expect(told(false, { lost: ['FRUIT'] })).toContain('tempête');
  });

  test('un volcan raté sans rien perdre se dit quand même', () => {
    expect(outcomeLines({ kind: 'CLIMB' }, quiet, { sea }, 'fr').length).toBe(1);
  });

  test('un don, une ville qui grandit et une photo se racontent', () => {
    const given = outcomeLines({ kind: 'GIVE' }, { ...quiet, gifts: 5, renown: 20, townStage: 2 }, { sea }, 'fr');
    expect(given.length).toBe(2);
    expect(given.join()).toContain('Bourg');
    const photo = (first: boolean) => outcomeLines({ kind: 'PHOTO' }, { ...quiet, renown: 10, photo: { day: DAY, first } }, { sea }, 'fr').join();
    expect(photo(true)).not.toBe(photo(false));
  });

  test('une vente annonce la somme, et une île son nom', () => {
    expect(outcomeLines({ kind: 'SELL' }, { ...quiet, doubloons: 84 }, { sea }, 'fr').join()).toContain('84** doublons');
    expect(outcomeLines({ kind: 'MOVE', direction: 0 }, { ...quiet, foundIslands: [0] }, { sea }, 'fr').join()).toContain(sea.islands[0].name);
  });

  test('une bordée, la prime d un kraken repoussé et une prime du jour se racontent', () => {
    const strike = { kraken: 0, hit: true, broadside: true, beaten: true };
    const told = outcomeLines({ kind: 'FIGHT' }, { ...quiet, doubloons: 230, renown: 45, strike, bounty: new Map([['me', 20], ['ana', 200]]), contracts: ['KRAKEN'] }, { sea }, 'fr').join('\n');
    expect(told).toContain('Bordée');
    expect(told).toContain('récompensés : 2');
    expect(told).toContain('Prime du jour');
    const plain = outcomeLines({ kind: 'FIGHT' }, { ...quiet, doubloons: 20, renown: 5, strike: { ...strike, broadside: false, beaten: false } }, { sea }, 'fr').join('\n');
    expect(plain).not.toContain('Bordée');
    expect(plain).not.toContain('récompensés');
  });

  test('une défense, un siège levé et une page du bestiaire se racontent', () => {
    const won = outcomeLines({ kind: 'DEFEND' }, { ...quiet, doubloons: 30, renown: 5, raid: { hit: true, repelled: true }, bounty: new Map([['me', 20], ['ana', 180]]) }, { sea }, 'fr').join('\n');
    expect(won).toContain('sauvée');
    expect(won).toContain('récompensés : 2');
    const page = outcomeLines({ kind: 'HUNT' }, { ...quiet, hunt: { foe: 'CORSAIR', won: true, burned: 0 }, bestiary: { pages: ['CORSAIR'], completed: false } }, { sea }, 'fr').join('\n');
    expect(page).toContain('bestiaire');
  });

  test('une chasse gagnée ou manquée se raconte, avec le vivre brûlé', () => {
    const won = outcomeLines({ kind: 'HUNT' }, { ...quiet, doubloons: 40, renown: 10, hunt: { foe: 'CORSAIR', won: true, burned: 0 } }, { sea }, 'fr').join('\n');
    expect(won).toContain('corsaires');
    expect(won).toContain('40');
    const burned = outcomeLines({ kind: 'HUNT' }, { ...quiet, hunt: { foe: 'LAVA_SERPENT', won: false, burned: 1 } }, { sea }, 'fr');
    expect(burned.length).toBe(2);
    expect(burned.join()).not.toBe(won);
  });

  test('un butin de pirates qui ne tient pas en cale s explique', () => {
    const won = { ...quiet, meeting: { encounter: 'PIRATES', choice: 0, won: true } } as const;
    expect(outcomeLines({ kind: 'MEET', choice: 0 }, won, { sea }, 'fr').join()).toContain('cale est pleine');
    expect(outcomeLines({ kind: 'MEET', choice: 0 }, { ...won, gained: ['PEARL'] }, { sea }, 'fr').join()).not.toContain('cale est pleine');
  });

  test('chaque issue d une rencontre a son récit, distinct des autres', () => {
    const stories = new Set<string>();
    for (const [encounter, choice, won] of [
      ['BOTTLE', 0, true], ['BOTTLE', 0, false], ['BOTTLE', 1, true], ['MERCHANT', 0, true], ['MERCHANT', 1, true],
      ['CASTAWAY', 0, true], ['CASTAWAY', 1, true], ['WHALE', 0, true], ['WHALE', 1, true], ['WHALE', 1, false],
      ['PIRATES', 0, true], ['PIRATES', 0, false], ['PIRATES', 1, true],
    ] as const) {
      stories.add(outcomeLines({ kind: 'MEET', choice }, { ...quiet, meeting: { encounter, choice, won } }, { sea }, 'fr')[0]);
    }
    expect(stories.size).toBe(13);
    expect(stories.has('')).toBe(false);
  });
});
