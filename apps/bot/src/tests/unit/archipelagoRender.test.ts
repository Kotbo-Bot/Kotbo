import { describe, expect, test } from 'bun:test';
import { loadImage } from '@napi-rs/canvas';
import { cellsWithin, generateSea, townOf } from '../../services/features/archipelago/archipelagoMap.js';
import { ENCOUNTER_KINDS } from '../../services/features/archipelago/archipelagoEngine.js';
import { DECORS, NEW_SHIP, PETS, SAIL_COUNT, decorSlot } from '../../services/features/archipelago/archipelagoShip.js';
import type { SeaScene } from '../../services/features/archipelago/archipelagoTown.js';
import { ARCHIPELAGO_FOE_KINDS, ARCHIPELAGO_SEA_THEMES } from '@kotbo/shared';
import { SAIL_COLORS } from '@kotbo/shared/archipelago/sprites';
import { renderEncounterImage, renderIslandImage, renderNewsImage, renderPhotoImage, renderRiddleImage, renderSeaImage, renderShipImage, type SeaImageInput } from '../../services/features/archipelago/archipelagoRender.js';

const sea = generateSea(11, 'SMALL');
const PLAIN: SeaScene = { stage: 0, feast: null };
const card = { title: sea.name, subtitle: 'Explorée à 12 %', progress: 0.12 };
const view = (over: Partial<SeaImageInput> = {}): SeaImageInput => ({
  sea,
  discovered: new Set(cellsWithin(sea.start, 4)),
  lit: new Set(),
  looted: new Set(),
  krakens: [{ lair: sea.lairs[0]!, left: 15, total: 15 }],
  scene: PLAIN,
  position: sea.start,
  moves: [0, 1, 2, 3, 4, 5],
  ship: NEW_SHIP,
  others: [],
  selfLabel: 'Toi',
  card,
  ...over,
});

describe('rendu des annonces', () => {
  test('chaque nouvelle a son dessin', async () => {
    const images = await Promise.all((['KRAKEN', 'BEATEN', 'RIDDLE', 'RAID'] as const).map(async (subject) => (await renderNewsImage({ theme: 'SUNNY', subject, card }))!.toString('base64')));
    expect(new Set(images).size).toBe(4);
  });
});

describe('rendu de la mer', () => {
  test('montre le kraken aperçu, le cache sous les nuages, et l efface une fois repoussé', async () => {
    const near = { position: sea.lairs[0]!, discovered: new Set(cellsWithin(sea.lairs[0]!, 4)) };
    const hidden = new Set([...near.discovered].filter((key) => !cellsWithin(sea.lairs[0]!, 1).includes(key)));
    const draw = async (over: Partial<SeaImageInput>) => (await renderSeaImage(view({ ...near, ...over })))!;
    expect((await draw({})).equals(await draw({ krakens: [] }))).toBe(false);
    expect((await draw({ discovered: hidden })).equals(await draw({ discovered: hidden, krakens: [] }))).toBe(true);
  });

  test('chaque rôdeur a son dessin sur la carte', async () => {
    const position = cellsWithin(sea.start, 2).find((key) => key !== sea.start && sea.cells.get(key)?.islandId === null)!;
    const images = await Promise.all([[], ...ARCHIPELAGO_FOE_KINDS.map((kind) => [{ position, kind, label: kind }])].map(async (foes) => (await renderSeaImage(view({ foes })))!.toString('base64')));
    expect(new Set(images).size).toBe(images.length);
  });

  test('rend une image PNG de 1200 par 750', async () => {
    const image = await loadImage((await renderSeaImage(view()))!);
    expect([image.width, image.height]).toEqual([1200, 750]);
  });

  test('le même écran donne la même image, un nuage écarté en donne une autre', async () => {
    const first = (await renderSeaImage(view()))!;
    expect(first.equals((await renderSeaImage(view()))!)).toBe(true);
    expect(first.equals((await renderSeaImage(view({ discovered: new Set(cellsWithin(sea.start, 5)) })))!)).toBe(false);
  });

  test('rien de ce que cachent les nuages ne transparaît', async () => {
    const blank = { ...sea, islands: sea.islands.map((island) => ({ ...island, name: '???' })) };
    const discovered = new Set([sea.start]);
    const hidden = (await renderSeaImage(view({ discovered })))!;
    expect(hidden.equals((await renderSeaImage(view({ sea: blank, discovered })))!)).toBe(true);
  });
});

describe('rendu d une île', () => {
  test('chaque sorte d île a son image, avec ses actions', async () => {
    const images = new Set<string>();
    for (const type of ['VILLAGE', 'LIGHTHOUSE', 'FOREST', 'RUINS', 'VOLCANO', 'TREASURE'] as const) {
      const island = sea.islands.find((entry) => entry.type === type)!;
      const buffer = (await renderIslandImage({ sea, scene: PLAIN, island, ship: NEW_SHIP, lit: false, actions: ['Fouiller', 'Risquer'], card: { title: island.name, subtitle: 'Découverte par Léa' } }))!;
      images.add(buffer!.toString('base64'));
    }
    expect(images.size).toBe(6);
  });
});

describe('rendu des ambiances, de la détresse et de l énigme', () => {
  test('chaque thème a ses couleurs', async () => {
    const images = await Promise.all(ARCHIPELAGO_SEA_THEMES.map(async (theme) => (await renderSeaImage(view({ sea: { ...sea, theme } })))!.toString('base64')));
    expect(new Set(images).size).toBe(ARCHIPELAGO_SEA_THEMES.length);
  });

  test('une bouée marque le départ, d où partent les indices de l énigme', async () => {
    const position = cellsWithin(sea.start, 1).find((key) => key !== sea.start)!;
    const elsewhere = { ...sea, start: sea.lairs[0]! };
    expect((await renderSeaImage(view({ position })))!.equals((await renderSeaImage(view({ position, sea: elsewhere })))!)).toBe(false);
  });

  test('un appel à l aide se voit sur la carte', async () => {
    const others = (sos: boolean) => [{ position: sea.start, name: 'Léa', sail: null, pet: null, sos }];
    expect((await renderSeaImage(view({ others: others(true) })))!.equals((await renderSeaImage(view({ others: others(false) })))!)).toBe(false);
    expect((await renderSeaImage(view({ sos: true })))!.equals((await renderSeaImage(view()))!)).toBe(false);
  });

  test('l énigme change quand un indice se dévoile, puis quand le trésor est trouvé', async () => {
    const draw = async (known: boolean, found: boolean) => (await renderRiddleImage({ theme: 'SUNNY', clues: [{ text: 'Cap nord-est', known }], found, card }))!.toString('base64');
    expect(new Set([await draw(false, false), await draw(true, false), await draw(true, true)]).size).toBe(3);
  });
});

describe('rendu des rencontres et du bateau', () => {
  test('chaque rencontre a son image', async () => {
    const images = await Promise.all(ENCOUNTER_KINDS.map(async (encounter) =>
      (await renderEncounterImage({ theme: 'SUNNY', encounter, ship: NEW_SHIP, choices: ['Ouvrir', 'Boire'], card: { title: 'Rencontre', subtitle: 'En mer' } }))!));
    expect(new Set(images.map((image) => image!.toString('base64'))).size).toBe(ENCOUNTER_KINDS.length);
  });

  test('chaque amélioration et chaque couleur se voient sur le bateau', async () => {
    const draw = async (over: object) => (await renderShipImage({ theme: 'SUNNY', ship: { ...NEW_SHIP, ...over }, parts: [], card: { title: 'Bateau', subtitle: '' } }))!.toString('base64');
    const images = await Promise.all([{}, { hold: 1 }, { pantry: 1 }, { hull: 1 }, { cannon: 1 }, { sail: 2 }, ...PETS.map((pet) => ({ pet })), ...DECORS.map((decor) => ({ decor: { [decorSlot(decor)]: decor } }))].map(draw));
    expect(new Set(images).size).toBe(images.length);
    expect(SAIL_COLORS.length).toBe(SAIL_COUNT);
  });
});

describe('rendu de la ville, des fêtes et de la baleine blanche', () => {
  const FEASTS = [null, 'SUMMER', 'HALLOWEEN', 'CHRISTMAS'] as const;
  const drawTown = async (theme: (typeof ARCHIPELAGO_SEA_THEMES)[number], scene: SeaScene, island = townOf(sea)) =>
    (await renderIslandImage({ sea: { ...sea, theme }, scene, island, ship: NEW_SHIP, lit: false, actions: [], card }))!.toString('base64');

  test('chaque étape de la ville a son allure dans chaque ambiance', async () => {
    const images = await Promise.all(ARCHIPELAGO_SEA_THEMES.flatMap((theme) => [0, 1, 2, 3].map((stage) => drawTown(theme, { stage, feast: null }))));
    expect(new Set(images).size).toBe(ARCHIPELAGO_SEA_THEMES.length * 4);
  });

  test('chaque fête habille chaque étape', async () => {
    const images = await Promise.all(FEASTS.flatMap((feast) => [0, 1, 2, 3].map((stage) => drawTown('SUNNY', { stage, feast }))));
    expect(new Set(images).size).toBe(FEASTS.length * 4);
  });

  test('un autre village ne grandit pas avec la ville', async () => {
    const village = sea.islands.find((island) => island.type === 'VILLAGE' && island.id !== townOf(sea).id)!;
    expect(await drawTown('SUNNY', { stage: 3, feast: null }, village)).toBe(await drawTown('SUNNY', PLAIN, village));
  });

  test('la baleine blanche ne transparaît pas sous les nuages', async () => {
    const near = cellsWithin(sea.start, 1).find((key) => key !== sea.start)!;
    const whale = { position: near, label: 'Baleine blanche' };
    const hidden = new Set(cellsWithin(sea.start, 4).filter((key) => key !== near));
    expect((await renderSeaImage(view({ whale })))!.equals((await renderSeaImage(view()))!)).toBe(false);
    expect((await renderSeaImage(view({ discovered: hidden, whale })))!.equals((await renderSeaImage(view({ discovered: hidden })))!)).toBe(true);
  });

  test('la photo porte le nom de son auteur', async () => {
    const photo = async (caption: string) => (await renderPhotoImage({ theme: 'SUNNY', caption, card }))!;
    expect((await photo('Photo de Léa')).equals(await photo('Photo de Noé'))).toBe(false);
  });
});
