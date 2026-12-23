// Fabrique les images du livre RPG dans `assets/rpg-grimoire/`. À relancer après une retouche de dessin.
//   bun run scripts/rpg-grimoire/build.ts            tout, environ cinq minutes
//   bun run scripts/rpg-grimoire/build.ts dragon     une figurine ou une page
//   bun run scripts/rpg-grimoire/build.ts pages      une famille : pages, icons, heroes, creatures, items, fish, village, banners, skills, poses, strikes, wardrobe, rage, margins, masks
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import * as beasts from './beasts.ts';
import { type Icon, icon, printBook } from './book.ts';
import { fig } from './decor.ts';
import * as buildings from './buildings.ts';
import * as heroes from './heroes.ts';
import { rr, Sheet } from './ink.ts';
import { chest, FISH, ITEMS } from './items.ts';
import * as folklore from './folklore.ts';
import * as legends from './legends.ts';
import * as menagerie from './menagerie.ts';
import * as halls from './halls.ts';
import * as workshops from './workshops.ts';
import * as pages from './pages.ts';
import * as rooms from './rooms.ts';
import { STRIKES } from './strikes.ts';
import { POSES } from './poses.ts';
import * as fatal from './fatal.ts';
import { MARGINS } from './margins.ts';
import * as rage from './rage.ts';
import { CRESTS, HEADGEAR } from './wardrobe.ts';
import * as scenes from './scenes.ts';
import { SKILLS } from './skills.ts';
import { difference, printMask, printSprite } from './printSprite.ts';

const OUT = fileURLToPath(new URL('../../assets/rpg-grimoire/', import.meta.url));
/** Point de la planche où les figurines posent les pieds. */
const FEET = { x: 600, y: 700 };

type Draw = (sheet: Sheet) => void;
/** Tête en coordonnées du dessin : x, y, rayon. Elle sert de portrait. */
type Figure = { draw: Draw; scale: number; shadow: number; head?: [number, number, number] };

const PAGES: Record<string, { sheet: () => Sheet; mark: Icon }> = {
  fight: { sheet: pages.fightPage, mark: 'sword' },
  hero: { sheet: pages.heroPage, mark: 'shield' },
  beast: { sheet: pages.beastPage, mark: 'beast' },
  quests: { sheet: pages.questPage, mark: 'scroll' },
  map: { sheet: pages.mapPage, mark: 'map' },
  'fight-forest': { sheet: scenes.forest, mark: 'sword' },
  'fight-cave': { sheet: scenes.cave, mark: 'sword' },
  'fight-swamp': { sheet: scenes.swamp, mark: 'sword' },
  'fight-graveyard': { sheet: scenes.graveyard, mark: 'sword' },
  'fight-volcano': { sheet: scenes.volcano, mark: 'sword' },
  'fight-snow': { sheet: scenes.snowfield, mark: 'sword' },
  arena: { sheet: scenes.coliseum, mark: 'flag' },
  raid: { sheet: scenes.storm, mark: 'flag' },
  shelf: { sheet: pages.shelfPage, mark: 'coin' },
  dungeon: { sheet: pages.dungeonPage, mark: 'beast' },
  'fish-book': { sheet: pages.fishPage, mark: 'fish' },
  bestiary: { sheet: pages.bestiaryPage, mark: 'beast' },
  valley: { sheet: pages.villagePage, mark: 'flag' },
  level: { sheet: pages.levelPage, mark: 'star' },
  loot: { sheet: pages.lootPage, mark: 'coin' },
  wanted: { sheet: pages.wantedPage, mark: 'beast' },
  forge: { sheet: workshops.forgePage, mark: 'shield' },
  craft: { sheet: workshops.benchPage, mark: 'ring' },
  chapter: { sheet: workshops.chapterPage, mark: 'scroll' },
  altar: { sheet: halls.altarPage, mark: 'star' },
  guild: { sheet: halls.guildPage, mark: 'flag' },
  hunt: { sheet: halls.huntPage, mark: 'beast' },
  talents: { sheet: rooms.talentsPage, mark: 'star' },
  heralds: { sheet: rooms.heraldsPage, mark: 'flag' },
  war: { sheet: rooms.warPage, mark: 'flag' },
  gate: { sheet: rooms.gatePage, mark: 'map' },
  counter: { sheet: rooms.counterPage, mark: 'coin' },
  relic: { sheet: rooms.relicPage, mark: 'ring' },
  'fight-hall': { sheet: scenes.greatHall, mark: 'sword' },
};

const TIERS: readonly heroes.Tier[] = [1, 2, 3];
const HEROES: Record<string, Figure> = {
  'warrior-fight': { draw: heroes.warriorFight, scale: 0.86, shadow: 180, head: [10, -318, 66] },
  'ranger-fight': { draw: heroes.rangerFight, scale: 0.86, shadow: 160, head: [8, -318, 70] },
  'mage-fight': { draw: heroes.mageFight, scale: 0.86, shadow: 160, head: [2, -318, 84] },
  'warrior-stand': { draw: heroes.warriorStand, scale: 1.06, shadow: 122 },
  'ranger-stand': { draw: heroes.rangerStand, scale: 1.06, shadow: 122 },
  'mage-stand': { draw: heroes.mageStand, scale: 0.98, shadow: 122 },
};
const CREATURES: Record<string, Figure> = {
  slime: { draw: beasts.slime, scale: 1.15, shadow: 170, head: [-44, -120, 112] },
  golem: { draw: beasts.golem, scale: 0.86, shadow: 230, head: [-36, -352, 92] },
  dragon: { draw: beasts.dragon, scale: 0.72, shadow: 260, head: [-96, -452, 150] },
  goblin: { draw: beasts.goblin, scale: 1, shadow: 130, head: [0, -266, 112] },
  'goblin-king': { draw: beasts.goblinKing, scale: 1, shadow: 130, head: [0, -292, 124] },
  skeleton: { draw: beasts.skeleton, scale: 0.96, shadow: 120, head: [4, -326, 86] },
  wolf: { draw: beasts.wolf, scale: 0.92, shadow: 190, head: [-150, -250, 122] },
  spider: { draw: beasts.spider, scale: 0.98, shadow: 200, head: [-38, -124, 88] },
  'spider-queen': { draw: beasts.spiderQueen, scale: 0.98, shadow: 200, head: [-38, -146, 104] },
  ghost: { draw: beasts.ghost, scale: 0.98, shadow: 110, head: [0, -312, 88] },
  bat: { draw: beasts.bat, scale: 0.92, shadow: 90, head: [0, -300, 98] },
  shade: { draw: beasts.shade, scale: 0.98, shadow: 140, head: [-10, -304, 92] },
  rat: { draw: menagerie.rat, scale: 0.8, shadow: 190, head: [-120, -230, 124] },
  boar: { draw: menagerie.boar, scale: 0.98, shadow: 190, head: [-160, -170, 118] },
  bear: { draw: menagerie.bear, scale: 0.88, shadow: 160, head: [-10, -350, 104] },
  chimera: { draw: menagerie.chimera, scale: 0.9, shadow: 200, head: [-96, -242, 116] },
  bandit: { draw: menagerie.bandit, scale: 0.92, shadow: 130, head: [0, -334, 86] },
  'black-knight': { draw: menagerie.blackKnight, scale: 0.88, shadow: 140, head: [0, -340, 96] },
  troll: { draw: menagerie.troll, scale: 0.82, shadow: 190, head: [-20, -352, 116] },
  minotaur: { draw: menagerie.minotaur, scale: 0.84, shadow: 180, head: [-10, -346, 116] },
  demon: { draw: menagerie.demon, scale: 0.84, shadow: 150, head: [0, -340, 96] },
  'fallen-angel': { draw: menagerie.fallenAngel, scale: 0.8, shadow: 150, head: [0, -338, 96] },
  harpy: { draw: menagerie.harpy, scale: 0.8, shadow: 110, head: [8, -336, 100] },
  reaper: { draw: menagerie.reaper, scale: 0.86, shadow: 160, head: [0, -326, 98] },
  necromancer: { draw: menagerie.necromancer, scale: 0.88, shadow: 160, head: [0, -326, 98] },
  ghoul: { draw: menagerie.ghoul, scale: 0.94, shadow: 150, head: [-52, -334, 94] },
  mushroom: { draw: menagerie.mushroom, scale: 0.92, shadow: 130, head: [0, -170, 126] },
  sylvan: { draw: menagerie.sylvan, scale: 0.84, shadow: 160, head: [0, -260, 112] },
  'sylvan-queen': { draw: menagerie.matriarch, scale: 0.88, shadow: 160, head: [0, -270, 120] },
  'fire-spirit': { draw: menagerie.fireSpirit, scale: 0.88, shadow: 150, head: [0, -196, 116] },
  'water-spirit': { draw: menagerie.waterSpirit, scale: 0.88, shadow: 190, head: [-10, -226, 118] },
  weaver: { draw: menagerie.weaver, scale: 0.84, shadow: 160, head: [0, -326, 96] },
  frost: { draw: menagerie.frostKing, scale: 0.8, shadow: 160, head: [0, -326, 98] },
  gatekeeper: { draw: menagerie.gatekeeper, scale: 0.92, shadow: 190, head: [0, -326, 98] },
  raven: { draw: menagerie.raven, scale: 0.84, shadow: 110, head: [-50, -316, 102] },
  phoenix: { draw: menagerie.phoenix, scale: 0.8, shadow: 110, head: [-50, -334, 104] },
  wasp: { draw: menagerie.wasp, scale: 0.92, shadow: 130, head: [-98, -266, 92] },
  basilisk: { draw: menagerie.basilisk, scale: 0.86, shadow: 200, head: [-58, -376, 112] },
  leviathan: { draw: menagerie.leviathan, scale: 0.88, shadow: 200, head: [-64, -384, 118] },
  hydra: { draw: menagerie.hydra, scale: 0.86, shadow: 220, head: [-56, -384, 104] },
  'lich-king': { draw: legends.lichKing, scale: 0.84, shadow: 170, head: [0, -340, 112] },
  'shadow-lord': { draw: legends.shadowLord, scale: 0.84, shadow: 190, head: [0, -344, 112] },
  wyvern: { draw: legends.wyvern, scale: 0.86, shadow: 190, head: [-70, -384, 118] },
  gargoyle: { draw: legends.gargoyle, scale: 0.86, shadow: 170, head: [0, -336, 106] },
  cerberus: { draw: legends.cerberus, scale: 0.84, shadow: 190, head: [-86, -300, 118] },
  kraken: { draw: legends.kraken, scale: 0.8, shadow: 250, head: [0, -220, 118] },
  medusa: { draw: legends.medusa, scale: 0.84, shadow: 190, head: [0, -370, 124] },
  vampire: { draw: legends.vampire, scale: 0.86, shadow: 180, head: [0, -346, 104] },
  mimic: { draw: legends.mimic, scale: 0.9, shadow: 210, head: [-6, -240, 130] },
  scarecrow: { draw: legends.scarecrow, scale: 0.86, shadow: 90, head: [0, -356, 124] },
  banshee: { draw: folklore.banshee, scale: 0.86, shadow: 130, head: [0, -340, 118] },
  colossus: { draw: folklore.colossus, scale: 0.82, shadow: 190, head: [4, -376, 112] },
  werewolf: { draw: folklore.werewolf, scale: 0.84, shadow: 170, head: [-26, -356, 122] },
  witch: { draw: folklore.witch, scale: 0.82, shadow: 170, head: [-4, -352, 118] },
  cyclops: { draw: folklore.cyclops, scale: 0.84, shadow: 180, head: [0, -364, 108] },
  yeti: { draw: folklore.yeti, scale: 0.8, shadow: 190, head: [0, -356, 120] },
  mummy: { draw: folklore.mummy, scale: 0.88, shadow: 130, head: [0, -344, 108] },
  scorpion: { draw: folklore.scorpion, scale: 0.88, shadow: 240, head: [-38, -122, 84] },
};

/** Effets : dessinés à leur place définitive dans la page. */
const EFFECTS: Record<string, Draw> = { dusk: fatal.dusk, 'rage-gloom': rage.gloom, 'rage-embers': rage.embers, slash: pages.slash, impact: pages.impact };

/** Icônes posées à côté des valeurs : nom donné par le bot, dessin correspondant. */
const ICONS: Record<string, Icon> = {
  heart: 'heart',
  star: 'star',
  bolt: 'bolt',
  sword: 'sword',
  shield: 'shield',
  boot: 'boot',
  ring: 'ring',
  lock: 'lock',
  skull: 'beast',
};

/** Bâtiments du village : un dessin par palier. */
const BUILDINGS = { market: buildings.market, forge: buildings.forge, tavern: buildings.tavern, barracks: buildings.barracks, vault: buildings.vault };

const only = process.argv.slice(2);
const wanted = (name: string) => only.length === 0 || only.includes(name);
const MANIFEST = `${OUT}sprites.json`;
/** Repère d'une figurine, depuis ses pieds : `[x, y, échelle, angle]`. */
type Mark = [number, number, number, number];
type Entry = { x: number; y: number; head?: [number, number, number]; /** Yeux d'une créature. */ eyes?: Mark[]; /** Front et blasons d'un héros. */ brow?: Mark; crests?: Mark[] };
const manifest: Record<string, Entry> = {};
/** Repères relevés pendant le dessin, ramenés à l'ancre. */
const marksOf = (sheet: Sheet, name: string, origin: { x: number; y: number }): Mark[] =>
  (sheet.marks[name] ?? []).map(([x, y, k, angle]) => [Math.round(x - origin.x), Math.round(y - origin.y), Math.round(k * 100) / 100, Math.round(angle * 100) / 100]);

function writeSprite(name: string, draw: Draw, origin: { x: number; y: number }, head?: [number, number, number], quality = 90): void {
  const sheet = new Sheet();
  draw(sheet);
  const { canvas, left, top } = printSprite(sheet);
  writeFileSync(`${OUT}${name}.webp`, canvas.encodeSync('webp', quality));
  const eyes = marksOf(sheet, 'eye', origin);
  manifest[name] = { x: left - origin.x, y: top - origin.y, ...(head ? { head } : {}), ...(eyes.length > 0 ? { eyes } : {}) };
}

mkdirSync(OUT, { recursive: true });

for (const [name, page] of Object.entries(PAGES)) {
  if (!wanted('pages') && !wanted(name)) continue;
  const book = printBook(page.sheet());
  const mark = new Sheet();
  pages.bookmark(page.mark)(mark);
  const printed = printSprite(mark);
  book.getContext('2d').drawImage(printed.canvas, printed.left, printed.top);
  writeFileSync(`${OUT}page-${name}.webp`, book.encodeSync('webp', 90));
}

function writeFigure(name: string, { draw, scale, shadow, head }: Figure): void {
  const scaled = head?.map((value) => Math.round(value * scale)) as [number, number, number] | undefined;
  writeSprite(name, (sheet) => fig(sheet, draw, FEET.x, FEET.y, scale, shadow), FEET, scaled);
}
/** Petit dessin posé tel quel, sans ombre au sol. */
const writeSmall = (name: string, draw: Draw): void =>
  writeSprite(name, (sheet) => {
    sheet.save();
    sheet.translate(FEET.x, FEET.y);
    draw(sheet);
    sheet.restore();
  }, FEET);

for (const [name, figure] of Object.entries(HEROES)) {
  if (!wanted('heroes') && !wanted(name)) continue;
  for (const armour of TIERS) for (const weapon of TIERS) writeFigure(`${name}-${armour}${weapon}`, { ...figure, draw: heroes.dressed(figure.draw, armour, weapon) });
}
// Une pose par attaque, dans les neuf tenues : un peu plus compressées, elles passent à l'écran le temps d'un tour.
for (const [name, draw] of Object.entries(POSES)) {
  if (!wanted('poses') && !wanted(name)) continue;
  for (const armour of TIERS) {
    for (const weapon of TIERS) {
      writeSprite(`${name}-${armour}${weapon}`, (sheet) => fig(sheet, heroes.dressed(draw, armour, weapon), FEET.x, FEET.y, 0.86, 170), FEET, undefined, 80);
    }
  }
}
// Où se voient l'étoffe (moitié gauche) et le blason (moitié droite) de chaque pose : de quoi habiller le héros au goût du joueur.
const POSTURES: Record<string, { draw: Draw; scale: number; shadow: number }> = {
  ...HEROES,
  ...Object.fromEntries(Object.entries(POSES).map(([name, draw]) => [name, { draw, scale: 0.86, shadow: 170 }])),
};
for (const [name, { draw, scale, shadow }] of Object.entries(POSTURES)) {
  if (!wanted('masks') && !wanted(`mask-${name}`) && !wanted(name)) continue;
  const hero = name.slice(0, name.indexOf('-'));
  const traced = (colors: heroes.Tracing): Sheet => {
    const sheet = new Sheet();
    fig(sheet, heroes.dressed(draw, 2, 2, { hero, colors }), FEET.x, FEET.y, scale, shadow);
    return sheet;
  };
  // Tirée deux fois dans des teintes opposées, une zone est ce qui change entre les deux.
  const first = traced({ cloth: '#ff0000', crest: null });
  const cloth = difference(first, traced({ cloth: '#0000ff', crest: null }));
  const crest = difference(traced({ cloth: '#ff0000', crest: '#000000' }), traced({ cloth: '#ff0000', crest: '#ffffff' }));
  const { canvas, left, top } = printMask(cloth, crest);
  writeFileSync(`${OUT}mask-${name}.webp`, canvas.encodeSync('webp', 80));
  const [brow] = marksOf(first, 'brow', FEET);
  manifest[`mask-${name}`] = { x: left - FEET.x, y: top - FEET.y, ...(brow ? { brow } : {}), crests: marksOf(first, 'crest', FEET) };
}
for (const [name, figure] of Object.entries(CREATURES)) if (wanted('creatures') || wanted(name)) writeFigure(name, figure);
if (wanted('items')) {
  for (const [name, draw] of Object.entries(ITEMS)) writeSmall(`item-${name}`, draw);
  writeSmall('chest', chest);
}
if (wanted('fish')) for (const [name, draw] of Object.entries(FISH)) writeSmall(`fish-${name}`, draw);
if (wanted('village')) {
  writeSmall('build-plot', buildings.plot);
  for (const [name, draw] of Object.entries(BUILDINGS)) for (const level of TIERS) writeSmall(`build-${name}-${level}`, draw(level));
}
if (wanted('banners')) for (const [i, tone] of halls.BANNERS.entries()) {
  writeSprite(`guild-banner-${i}`, (sheet) => {
    sheet.save();
    // Pendu à sa hampe : il descend sous son ancre, au contraire des objets posés.
    sheet.translate(600, 300);
    halls.banner(tone)(sheet);
    sheet.restore();
  }, { x: 600, y: 300 });
}
for (const [name, drawing] of Object.entries(ICONS)) {
  if (wanted('icons')) writeSprite(`icon-${name}`, (sheet) => icon(sheet, drawing, FEET.x, FEET.y, 1.05), FEET);
}
for (const [name, draw] of Object.entries(EFFECTS)) {
  if (wanted(name)) writeSprite(name, draw, { x: 0, y: 0 });
}
for (const [name, { emblem, ...layers }] of Object.entries(SKILLS)) {
  if (!wanted('skills') && !wanted(name)) continue;
  if (emblem) writeSmall(`skill-${name}`, emblem);
  for (const [layer, draw] of Object.entries(layers)) {
    writeSprite(`skill-${name}-${layer}`, (sheet) => {
      // Une attaque peut déborder du cadre, jamais sur les noms ni sur les légendes.
      sheet.clip(rr(60, 160, 1062, 476, 0));
      draw(sheet);
    }, { x: 0, y: 0 });
  }
}
if (wanted('banners') || wanted('seal')) writeSmall('seal', fatal.seal);
for (const [family, prefix, drawings] of [['wardrobe', 'hat', HEADGEAR], ['wardrobe', 'crest', CRESTS], ['margins', 'margin', MARGINS], ['rage', 'rage', { aura: rage.aura, cracks: rage.cracks }]] as const) {
  for (const [name, draw] of Object.entries(drawings)) if (wanted(family) || wanted(`${prefix}-${name}`)) writeSmall(`${prefix}-${name}`, draw);
}
for (const [name, draw] of Object.entries(STRIKES)) {
  if (wanted('strikes') || wanted(`strike-${name}`)) writeSprite(`strike-${name}`, draw, { x: 0, y: 0 });
}
// Aperçus du sélecteur de dessins, servis par le dashboard.
const PREVIEWS = fileURLToPath(new URL('../../../dashboard/public/rpg-creatures/', import.meta.url));
const PREVIEW_SIZE = 144;
if (wanted('previews')) {
  mkdirSync(PREVIEWS, { recursive: true });
  for (const name of Object.keys(CREATURES)) {
    const image = await loadImage(`${OUT}${name}.webp`);
    const ratio = PREVIEW_SIZE / Math.max(image.width, image.height);
    const [width, height] = [image.width * ratio, image.height * ratio];
    const preview = createCanvas(PREVIEW_SIZE, PREVIEW_SIZE);
    preview.getContext('2d').drawImage(image, (PREVIEW_SIZE - width) / 2, (PREVIEW_SIZE - height) / 2, width, height);
    writeFileSync(`${PREVIEWS}${name}.webp`, preview.encodeSync('webp', 82));
  }
}
// Repris du disque : une retouche isolée ne doit pas oublier les autres figurines.
const known = existsSync(MANIFEST) ? JSON.parse(readFileSync(MANIFEST, 'utf8')) : {};
const merged = Object.entries({ ...known, ...manifest }).sort(([a], [b]) => (a < b ? -1 : 1));
writeFileSync(MANIFEST, `${JSON.stringify(Object.fromEntries(merged), null, 2)}\n`);
