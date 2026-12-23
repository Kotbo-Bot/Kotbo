// Fabrique les images du livre RPG dans `assets/rpg-grimoire/`. À relancer après une retouche de dessin.
//   bun run scripts/rpg-grimoire/build.ts            tout, environ deux minutes
//   bun run scripts/rpg-grimoire/build.ts dragon     une figurine
//   bun run scripts/rpg-grimoire/build.ts pages      les pages ; `icons` pour les icônes
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as beasts from './beasts.ts';
import { type Icon, icon, printBook } from './book.ts';
import { fig } from './decor.ts';
import * as heroes from './heroes.ts';
import { Sheet } from './ink.ts';
import * as pages from './pages.ts';
import { printSprite } from './printSprite.ts';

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
};

const FIGURES: Record<string, Figure> = {
  'warrior-fight': { draw: heroes.warriorFight, scale: 0.86, shadow: 180, head: [10, -318, 66] },
  'ranger-fight': { draw: heroes.rangerFight, scale: 0.86, shadow: 160, head: [8, -318, 70] },
  'mage-fight': { draw: heroes.mageFight, scale: 0.86, shadow: 160, head: [2, -318, 84] },
  'warrior-stand': { draw: heroes.warriorStand, scale: 1.06, shadow: 122 },
  'ranger-stand': { draw: heroes.rangerStand, scale: 1.06, shadow: 122 },
  'mage-stand': { draw: heroes.mageStand, scale: 0.98, shadow: 122 },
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
};

/** Effets : dessinés à leur place définitive dans la page. */
const EFFECTS: Record<string, Draw> = { slash: pages.slash, impact: pages.impact, claws: pages.claws };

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

const only = process.argv.slice(2);
const wanted = (name: string) => only.length === 0 || only.includes(name);
const MANIFEST = `${OUT}sprites.json`;
/** Repris du disque : une retouche isolée ne doit pas oublier les autres figurines. */
const manifest: Record<string, { x: number; y: number; head?: [number, number, number] }> = existsSync(MANIFEST)
  ? JSON.parse(readFileSync(MANIFEST, 'utf8'))
  : {};

function writeSprite(name: string, draw: Draw, origin: { x: number; y: number }, head?: [number, number, number]): void {
  const sheet = new Sheet();
  draw(sheet);
  const { canvas, left, top } = printSprite(sheet);
  writeFileSync(`${OUT}${name}.webp`, canvas.encodeSync('webp', 90));
  manifest[name] = { x: left - origin.x, y: top - origin.y, ...(head ? { head } : {}) };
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

for (const [name, { draw, scale, shadow, head }] of Object.entries(FIGURES)) {
  if (!wanted(name)) continue;
  const scaled = head?.map((value) => Math.round(value * scale)) as [number, number, number] | undefined;
  writeSprite(name, (sheet) => fig(sheet, draw, FEET.x, FEET.y, scale, shadow), FEET, scaled);
}
for (const [name, drawing] of Object.entries(ICONS)) {
  if (wanted('icons')) writeSprite(`icon-${name}`, (sheet) => icon(sheet, drawing, FEET.x, FEET.y, 1.05), FEET);
}
for (const [name, draw] of Object.entries(EFFECTS)) {
  if (wanted(name)) writeSprite(name, draw, { x: 0, y: 0 });
}
writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
