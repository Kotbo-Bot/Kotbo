import { describe, expect, test } from 'bun:test';
import { loadImage } from '@napi-rs/canvas';
import { cellsWithin, generateSea, townOf } from '../../services/features/archipelago/archipelagoMap.js';
import { ENCOUNTER_KINDS } from '../../services/features/archipelago/archipelagoEngine.js';
import { DECORS, NEW_SHIP, PETS, SAIL_COUNT, decorSlot } from '../../services/features/archipelago/archipelagoShip.js';
import type { SeaScene } from '../../services/features/archipelago/archipelagoTown.js';
import { ARCHIPELAGO_SEA_THEMES } from '@kotbo/shared';
import { SAIL_COLORS } from '@kotbo/shared/archipelago/sprites';
import { renderEncounterImage, renderIslandImage, renderPhotoImage, renderRiddleImage, renderSeaImage, renderShipImage, type SeaImageInput } from '../../services/features/archipelago/archipelagoRender.js';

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

describe('rendu de la mer', () => {
  test('montre le kraken aperçu, le cache sous les nuages, et l efface une fois repoussé', () => {
    const near = { position: sea.lairs[0]!, discovered: new Set(cellsWithin(sea.lairs[0]!, 4)) };
    const hidden = new Set([...near.discovered].filter((key) => !cellsWithin(sea.lairs[0]!, 1).includes(key)));
    const draw = (over: Partial<SeaImageInput>) => renderSeaImage(view({ ...near, ...over }))!;
    expect(draw({}).equals(draw({ krakens: [] }))).toBe(false);
    expect(draw({ discovered: hidden }).equals(draw({ discovered: hidden, krakens: [] }))).toBe(true);
  });

  test('rend une image PNG de 1200 par 750', async () => {
    const image = await loadImage(renderSeaImage(view())!);
    expect([image.width, image.height]).toEqual([1200, 750]);
  });

  test('le même écran donne la même image, un nuage écarté en donne une autre', () => {
    const first = renderSeaImage(view())!;
    expect(first.equals(renderSeaImage(view())!)).toBe(true);
    expect(first.equals((renderSeaImage(view({ discovered: new Set(cellsWithin(sea.start, 5)) })))!)).toBe(false);
  });

  test('rien de ce que cachent les nuages ne transparaît', () => {
    const blank = { ...sea, islands: sea.islands.map((island) => ({ ...island, name: '???' })) };
    const discovered = new Set([sea.start]);
    const hidden = (renderSeaImage(view({ discovered })))!;
    expect(hidden.equals((renderSeaImage(view({ sea: blank, discovered })))!)).toBe(true);
  });
});

describe('rendu d une île', () => {
  test('chaque sorte d île a son image, avec ses actions', () => {
    const images = new Set<string>();
    for (const type of ['VILLAGE', 'LIGHTHOUSE', 'FOREST', 'RUINS', 'VOLCANO', 'TREASURE'] as const) {
      const island = sea.islands.find((entry) => entry.type === type)!;
      const buffer = renderIslandImage({ sea, scene: PLAIN, island, ship: NEW_SHIP, lit: false, actions: ['Fouiller', 'Risquer'], card: { title: island.name, subtitle: 'Découverte par Léa' } });
      images.add(buffer!.toString('base64'));
    }
    expect(images.size).toBe(6);
  });
});

describe('rendu des ambiances, de la détresse et de l énigme', () => {
  test('chaque thème a ses couleurs', () => {
    const images = ARCHIPELAGO_SEA_THEMES.map((theme) => renderSeaImage(view({ sea: { ...sea, theme } }))!.toString('base64'));
    expect(new Set(images).size).toBe(ARCHIPELAGO_SEA_THEMES.length);
  });

  test('une bouée marque le départ, d où partent les indices de l énigme', () => {
    const position = cellsWithin(sea.start, 1).find((key) => key !== sea.start)!;
    const elsewhere = { ...sea, start: sea.lairs[0]! };
    expect(renderSeaImage(view({ position }))!.equals(renderSeaImage(view({ position, sea: elsewhere }))!)).toBe(false);
  });

  test('un appel à l aide se voit sur la carte', () => {
    const others = (sos: boolean) => [{ position: sea.start, name: 'Léa', sail: null, pet: null, sos }];
    expect(renderSeaImage(view({ others: others(true) }))!.equals(renderSeaImage(view({ others: others(false) }))!)).toBe(false);
    expect(renderSeaImage(view({ sos: true }))!.equals(renderSeaImage(view())!)).toBe(false);
  });

  test('l énigme change quand un indice se dévoile, puis quand le trésor est trouvé', () => {
    const draw = (known: boolean, found: boolean) => renderRiddleImage({ theme: 'SUNNY', clues: [{ text: 'Cap nord-est', known }], found, card })!.toString('base64');
    expect(new Set([draw(false, false), draw(true, false), draw(true, true)]).size).toBe(3);
  });
});

describe('rendu des rencontres et du bateau', () => {
  test('chaque rencontre a son image', () => {
    const images = ENCOUNTER_KINDS.map((encounter) =>
      renderEncounterImage({ theme: 'SUNNY', encounter, ship: NEW_SHIP, choices: ['Ouvrir', 'Boire'], card: { title: 'Rencontre', subtitle: 'En mer' } }));
    expect(new Set(images.map((image) => image!.toString('base64'))).size).toBe(ENCOUNTER_KINDS.length);
  });

  test('chaque amélioration et chaque couleur se voient sur le bateau', () => {
    const draw = (over: object) => (renderShipImage({ theme: 'SUNNY', ship: { ...NEW_SHIP, ...over }, parts: [], card: { title: 'Bateau', subtitle: '' } }))!.toString('base64');
    const images = [{}, { hold: 1 }, { pantry: 1 }, { hull: 1 }, { sail: 2 }, ...PETS.map((pet) => ({ pet })), ...DECORS.map((decor) => ({ decor: { [decorSlot(decor)]: decor } }))].map(draw);
    expect(new Set(images).size).toBe(images.length);
    expect(SAIL_COLORS.length).toBe(SAIL_COUNT);
  });
});

describe('rendu de la ville, des fêtes et de la baleine blanche', () => {
  const FEASTS = [null, 'SUMMER', 'HALLOWEEN', 'CHRISTMAS'] as const;
  const drawTown = (theme: (typeof ARCHIPELAGO_SEA_THEMES)[number], scene: SeaScene, island = townOf(sea)) =>
    renderIslandImage({ sea: { ...sea, theme }, scene, island, ship: NEW_SHIP, lit: false, actions: [], card })!.toString('base64');

  test('chaque étape de la ville a son allure dans chaque ambiance', () => {
    const images = ARCHIPELAGO_SEA_THEMES.flatMap((theme) => [0, 1, 2, 3].map((stage) => drawTown(theme, { stage, feast: null })));
    expect(new Set(images).size).toBe(ARCHIPELAGO_SEA_THEMES.length * 4);
  });

  test('chaque fête habille chaque étape', () => {
    const images = FEASTS.flatMap((feast) => [0, 1, 2, 3].map((stage) => drawTown('SUNNY', { stage, feast })));
    expect(new Set(images).size).toBe(FEASTS.length * 4);
  });

  test('un autre village ne grandit pas avec la ville', () => {
    const village = sea.islands.find((island) => island.type === 'VILLAGE' && island.id !== townOf(sea).id)!;
    expect(drawTown('SUNNY', { stage: 3, feast: null }, village)).toBe(drawTown('SUNNY', PLAIN, village));
  });

  test('la baleine blanche ne transparaît pas sous les nuages', () => {
    const near = cellsWithin(sea.start, 1).find((key) => key !== sea.start)!;
    const whale = { position: near, label: 'Baleine blanche' };
    const hidden = new Set(cellsWithin(sea.start, 4).filter((key) => key !== near));
    expect(renderSeaImage(view({ whale }))!.equals(renderSeaImage(view())!)).toBe(false);
    expect(renderSeaImage(view({ discovered: hidden, whale }))!.equals(renderSeaImage(view({ discovered: hidden }))!)).toBe(true);
  });

  test('la photo porte le nom de son auteur', () => {
    const photo = (caption: string) => renderPhotoImage({ theme: 'SUNNY', caption, card })!;
    expect(photo('Photo de Léa').equals(photo('Photo de Noé'))).toBe(false);
  });
});
