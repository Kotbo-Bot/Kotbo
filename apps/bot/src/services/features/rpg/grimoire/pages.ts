/**
 * Les pages du livre RPG.
 *
 * ELLES NE DÉCIDENT RIEN : chaque valeur affichée leur est fournie par l'écran qui les
 * appelle. Et elles ne bloquent rien : une page qui ne se dessine pas rend `null`, et
 * l'écran garde son texte.
 */
import type { RpgArtwork } from '@kotbo/shared';
import type { SKRSContext2D } from '@napi-rs/canvas';
import * as m from '../../../../lib/paraglide/messages.js';
import type { BotLocale } from '../../../../utils/i18n.js';
import { gaugeNumber } from '../rpgIcons.js';
import {
  BROWN,
  drawGauge,
  drawHead,
  fillRatio,
  drawIcon,
  drawLabel,
  drawRing,
  drawSprite,
  type Gauge,
  type IconName,
  INK,
  paintNumber,
  RED,
  writeHand,
  writeTitle,
} from './art.js';
import { loadAvatar } from './avatar.js';
import { drawSkill, gestureArt, hasSkillArt, plainBlow } from './skills.js';
import { strikeSprite } from './strikes.js';
import { enraged } from './finery.js';
import { actionFigure, fightScene, type Gesture, heroClass, heroFigure, type HeroLook } from './creatures.js';
import { AMBER, BLUE, count, CRIMSON, GREEN, heroName, levelText, lifeColor, page, RARITY_INK } from './frame.js';
import { readableInk } from './inks.js';

// ─────────────────────────────────────────────────────────────
// Combat
// ─────────────────────────────────────────────────────────────

/** Ce qui s'est passé au dernier tour. Sert au dessin seul : les calculs restent au combat. */
export type FightTurn = {
  dealt: number;
  critical: boolean;
  taken: number;
  evaded: boolean;
  skill?: { id: string; name: string } | null;
  /** Défense ou potion, à la place d'une attaque. */
  gesture?: Gesture;
  /** Points de vie rendus par la potion. */
  healed?: number;
};

export type FightPageInput = {
  hero: { name: string; look: HeroLook; hp: Gauge };
  monster: { name: string; artwork: RpgArtwork; isBoss: boolean; hp: Gauge };
  /** `null` avant le premier coup. */
  turn: FightTurn | null;
  /** `fled` : le joueur est parti, ou n'a plus répondu. */
  outcome?: 'victory' | 'defeat' | 'fled';
};

const HERO_FEET = { x: 336, y: 614 };
const MONSTER_FEET = { x: 846, y: 614 };
/** Décalage et transparence des silhouettes laissées par une esquive. */
const AFTERIMAGES = [[92, 0.25], [46, 0.42]] as const;
/** Un coup paré s'arrête sur la garde, devant le héros. */
const PARRY_OFFSET = 146;
/** Sous ce quart de vie, le héros met un genou à terre. */
const HURT = 0.25;
/** Sous ce niveau de vie, un boss entre en rage. */
const RAGE = 0.3;
const GLOOM = 0.62;
/** Le perdant s'efface de la page. */
const FALLEN = 0.35;
/** Sur un coup fatal, il n'en reste que l'ombre. */
const FATAL_SHADOW = '#2c0d14';

/** Ce que le héros vient de faire, en une ligne. */
function actionCaption(turn: FightTurn | null, locale: BotLocale): string {
  if (!turn) return m.rpg_book_start({}, { locale });
  if (turn.gesture === 'guard') return m.rpg_book_guard({}, { locale });
  if (turn.gesture === 'potion') return m.rpg_book_potion({ hp: turn.healed ?? 0 }, { locale });
  if (turn.dealt <= 0) return turn.skill?.name ?? m.rpg_book_hold({}, { locale });
  return turn.skill
    ? m.rpg_book_skill_dealt({ skill: turn.skill.name, dmg: turn.dealt }, { locale })
    : m.rpg_book_dealt({ dmg: turn.dealt }, { locale });
}

/** Le combat s'est fini sur un coup critique du héros. */
export const isFatalBlow = ({ turn, outcome }: Pick<FightPageInput, 'turn' | 'outcome'>): boolean =>
  outcome === 'victory' && turn !== null && turn.critical && turn.dealt > 0;

function fightCaptions({ turn, outcome }: FightPageInput, locale: BotLocale): [string, string] {
  if (outcome === 'fled') return [m.rpg_book_fled({}, { locale }), ''];
  // Une défaite racontée sans son dernier tour (donjon) n'est pas un début de combat.
  const left = outcome && !turn ? '' : actionCaption(turn, locale);

  // Le sceau porte déjà le mot.
  if (isFatalBlow({ turn, outcome })) return [left, ''];
  if (outcome === 'victory') return [left, m.rpg_book_victory({}, { locale })];
  if (outcome === 'defeat') {
    const blow = turn && turn.taken > 0 ? m.rpg_book_taken({ dmg: turn.taken }, { locale }) : left;
    return [blow, m.rpg_book_defeat({}, { locale })];
  }
  if (!turn) return [left, ''];
  if (turn.evaded) return [left, m.rpg_book_dodged({}, { locale })];
  return [left, turn.taken > 0 ? m.rpg_book_taken({ dmg: turn.taken }, { locale }) : ''];
}

/** Un des deux adversaires. `mirrored` : un héros venu de l'autre côté. */
type Opponent = { /** Portrait, toujours en garde. */ figure: string; /** Silhouette en pied, si elle quitte sa garde. */ pose?: string; /** Ombre pleine, de cette couleur. */ shadow?: string; name: string; nameInk: string; hp: Gauge; hpInk: string; fallen: boolean; mirrored?: boolean };

const drawOpponent = (ctx: SKRSContext2D, { figure, pose = figure, fallen, mirrored, shadow }: Opponent, feet: { x: number; y: number }): Promise<void> =>
  drawSprite(ctx, pose, feet.x, feet.y, { alpha: fallen && !shadow ? FALLEN : 1, mirrored, shadow });

/** Portraits, noms et jauges des deux adversaires, en haut de la page. */
async function drawBanner(ctx: SKRSContext2D, left: Opponent, right: Opponent): Promise<void> {
  await drawHead(ctx, left.figure, 122, 106, 44, { mirrored: left.mirrored });
  await drawHead(ctx, right.figure, 1060, 106, 44, { mirrored: right.mirrored });
  drawRing(ctx, 122, 106, 47);
  drawRing(ctx, 1060, 106, 47);
  writeTitle(ctx, left.name, 184, 98, 6, { maxWidth: 366, color: left.nameInk });
  writeTitle(ctx, right.name, 998, 98, 6, { align: 'right', maxWidth: 366, color: right.nameInk });
  drawGauge(ctx, 184, 112, 364, 42, left.hp, left.hpInk, { label: count(left.hp) });
  drawGauge(ctx, 632, 112, 366, 42, right.hp, right.hpInk, { fromRight: true, label: count(right.hp) });
}

function writeCaptions(ctx: SKRSContext2D, left: string, right: string): void {
  writeHand(ctx, left, 320, 696, 42, { align: 'center', maxWidth: 440 });
  writeHand(ctx, right, 858, 696, 42, { align: 'center', maxWidth: 440 });
}

/** Un boss presque vaincu, mais encore debout. */
export const isEnraged = ({ isBoss, hp }: { isBoss: boolean; hp: Gauge }): boolean => isBoss && hp.current > 0 && fillRatio(hp) <= RAGE;

/** Orage, éclairs et couronne de flammes derrière un boss acculé. */
export async function drawRage(ctx: SKRSContext2D, feet: { x: number; y: number }): Promise<void> {
  await drawSprite(ctx, 'rage-gloom', 0, 0, { alpha: GLOOM });
  await drawSprite(ctx, 'rage-embers', 0, 0);
  await drawSprite(ctx, 'rage-aura', feet.x, feet.y);
}

export function renderFightPage(input: FightPageInput, locale: BotLocale): Promise<Buffer | null> {
  const { hero, monster, turn, outcome } = input;
  return page(fightScene(monster.artwork), async (ctx) => {
    const struck = outcome !== 'fled' && turn !== null && turn.dealt > 0;
    // Un héros tombé a forcément reçu le dernier coup, même quand le combat n'en garde pas le détail.
    const wounded = outcome === 'defeat' || (outcome !== 'fled' && turn !== null && turn.taken > 0);
    const fatal = isFatalBlow(input);
    const gesture = outcome === 'fled' ? undefined : turn?.gesture;
    const guarding = gesture === 'guard';
    const raging = isEnraged(monster) && outcome !== 'victory';
    const hurt = fillRatio(hero.hp) <= HURT;
    const left: Opponent = {
      figure: heroFigure(hero.look, 'fight'),
      name: heroName(hero.name, locale),
      nameInk: INK,
      hp: hero.hp,
      hpInk: lifeColor(hero.hp),
      fallen: outcome === 'defeat' || outcome === 'fled',
    };
    const right: Opponent = {
      figure: raging ? enraged(monster.artwork) : monster.artwork,
      name: monster.name,
      nameInk: monster.isBoss ? RED : INK,
      hp: monster.hp,
      hpInk: CRIMSON,
      fallen: outcome === 'victory',
      ...(fatal ? { shadow: FATAL_SHADOW } : {}),
    };

    // L'attaque spéciale a son dessin ; un coup ordinaire se contente de l'arme et de l'impact.
    const special = outcome !== 'fled' && hasSkillArt(turn?.skill?.id) ? turn.skill.id : null;
    const blow = gesture ? gestureArt(gesture, heroClass(hero.look.classId)) : special ?? (struck ? plainBlow(heroClass(hero.look.classId)) : null);

    if (fatal) await drawSprite(ctx, 'dusk', 0, 0);
    if (raging) await drawRage(ctx, MONSTER_FEET);
    // Le coup paré passe derrière tout le monde : la garde se dresse devant lui.
    if (wounded && guarding) await drawSprite(ctx, strikeSprite(monster.artwork), PARRY_OFFSET, 0);
    await drawSkill(ctx, blow, 'under');
    await drawOpponent(ctx, right, MONSTER_FEET);
    if (struck && !blow) await drawSprite(ctx, 'slash', 0, 0);
    await drawSkill(ctx, blow, 'back');
    // Le rôdeur qui esquive laisse derrière lui l'ombre de l'endroit où il était.
    if (special === 'evasion') {
      for (const [offset, alpha] of AFTERIMAGES) await drawSprite(ctx, left.figure, HERO_FEET.x - offset, HERO_FEET.y, { alpha });
    }
    await drawOpponent(ctx, { ...left, pose: actionFigure(hero.look, gesture ?? special, hurt) }, HERO_FEET);
    if (struck && !special) await drawSprite(ctx, 'impact', 0, 0);
    if (wounded && !guarding) await drawSprite(ctx, strikeSprite(monster.artwork), 0, 0);
    await drawSkill(ctx, blow, 'over');
    await drawBanner(ctx, left, right);

    if (struck) {
      const text = String(turn.dealt);
      paintNumber(ctx, text, 540, 330, text.length > 4 ? 12 : 16);
      if (turn.critical) writeTitle(ctx, fatal ? m.rpg_book_fatal({}, { locale }) : m.rpg_book_critical({}, { locale }), 548, 384, 4.8, { align: 'center', halo: 15 });
    }
    if (gesture === 'potion' && turn?.healed) paintNumber(ctx, `+${turn.healed}`, 540, 330, 13, '#4f8f2c');
    writeCaptions(ctx, ...fightCaptions(input, locale));
    if (fatal) {
      await drawSprite(ctx, 'seal', 866, 634);
      writeTitle(ctx, m.rpg_book_victory({}, { locale }), 866, 719, 4.1, { align: 'center', color: RED, maxWidth: 290 });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Arène
// ─────────────────────────────────────────────────────────────

export type Duellist = { name: string; look: HeroLook; hp: Gauge };

export function renderDuelPage(input: { challenger: Duellist; opponent: Duellist; won: boolean; /** Attaque spéciale du vainqueur. */ skillId?: string | null }, locale: BotLocale): Promise<Buffer | null> {
  return page('arena', async (ctx) => {
    const side = ({ name, look, hp }: Duellist, fallen: boolean, mirrored: boolean): Opponent => ({
      figure: heroFigure(look, 'fight'), name: heroName(name, locale), nameInk: INK, hp, hpInk: lifeColor(hp), fallen, mirrored,
    });
    const left = side(input.challenger, !input.won, false);
    const right = side(input.opponent, input.won, true);
    const special = hasSkillArt(input.skillId) ? input.skillId : null;
    // Le vainqueur attaque, de son côté de la page : son décor passe derrière lui.
    const [victor, victorFeet, loser, loserFeet] = input.won ? [left, HERO_FEET, right, MONSTER_FEET] as const : [right, MONSTER_FEET, left, HERO_FEET] as const;
    await drawSkill(ctx, special, 'under', !input.won);
    await drawOpponent(ctx, loser, loserFeet);
    await drawSkill(ctx, special, 'back', !input.won);
    const { look } = input.won ? input.challenger : input.opponent;
    await drawOpponent(ctx, { ...victor, pose: actionFigure(look, special) }, victorFeet);
    if (special) await drawSkill(ctx, special, 'over', !input.won);
    else await drawSprite(ctx, 'impact', 0, 0);
    await drawBanner(ctx, left, right);
    const verdicts = [m.rpg_book_victory({}, { locale }), m.rpg_book_defeat({}, { locale })] as const;
    writeCaptions(ctx, verdicts[input.won ? 0 : 1], verdicts[input.won ? 1 : 0]);
  });
}

export type ArenaPageInput = { name: string; look: HeroLook; tier: string; rating: number; rank: number; wins: number; losses: number };

/** Affiche du joueur : son palier, ses points et son bilan. */
export function renderArenaPage(input: ArenaPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('arena', async (ctx) => {
    const figure = heroFigure(input.look, 'fight');
    await drawSprite(ctx, figure, HERO_FEET.x, HERO_FEET.y);
    await drawHead(ctx, figure, 122, 106, 44);
    drawRing(ctx, 122, 106, 47);
    await drawIcon(ctx, 'sword', 1060, 106, 1.3);
    writeTitle(ctx, heroName(input.name, locale), 184, 122, 7, { maxWidth: 366 });
    writeTitle(ctx, m.rpg_arena_title({}, { locale }), 998, 122, 7, { align: 'right', maxWidth: 366, color: RED });

    drawLabel(ctx, 862, 236, 400, 330);
    writeTitle(ctx, input.tier, 862, 306, 6.4, { align: 'center', maxWidth: 360, color: RED });
    writeTitle(ctx, m.rpg_book_points({ points: input.rating }, { locale }), 862, 390, 7, { align: 'center', maxWidth: 360 });
    writeHand(ctx, m.rpg_book_rank({ rank: input.rank }, { locale }), 862, 462, 42, { align: 'center', color: BROWN, maxWidth: 360 });
    writeHand(ctx, m.rpg_book_record({ wins: input.wins, losses: input.losses }, { locale }), 862, 528, 42, { align: 'center', maxWidth: 360 });
  });
}

// ─────────────────────────────────────────────────────────────
// Personnage
// ─────────────────────────────────────────────────────────────

export type HeroSlot = {
  kind: 'weapon' | 'armor' | 'accessory';
  label: string;
  /** Nom de l'objet porté. `null` quand l'emplacement est vide. */
  itemName: string | null;
  rarity: string | null;
  /** Niveau de forge, ajouté au nom sous la forme « +7 ». */
  upgrade: number;
  /** Emplacement pas encore débloqué : il affiche le niveau requis. */
  lockedAtLevel: number | null;
};

export type HeroPageInput = {
  name: string;
  avatarUrl: string | null;
  level: number;
  look: HeroLook;
  className: string | null;
  /** Titre porté, dans la couleur que le serveur lui a donnée. */
  title: { name: string; color: string } | null;
  /** Statistiques EFFECTIVES, telles que le combat les utilisera. */
  stats: { attack: number; defense: number; speed: number; critChance: number };
  hp: Gauge;
  xp: Gauge;
  energy: Gauge;
  slots: HeroSlot[];
};

const SLOT_ICONS: Record<HeroSlot['kind'], IconName> = { weapon: 'sword', armor: 'shield', accessory: 'ring' };

function slotText(slot: HeroSlot, locale: BotLocale): { text: string; color: string } {
  if (slot.lockedAtLevel !== null) return { text: m.rpg_profile_slot_locked({ level: slot.lockedAtLevel }, { locale }), color: '#a08158' };
  if (!slot.itemName) return { text: `${slot.label} : ${m.rpg_profile_slot_empty({}, { locale })}`, color: '#a08158' };
  return {
    text: slot.upgrade > 0 ? `${slot.itemName} +${slot.upgrade}` : slot.itemName,
    color: RARITY_INK[slot.rarity ?? ''] ?? INK,
  };
}

/** Avatar du membre dans un médaillon. Un avatar injoignable laisse la page complète sans lui. */
async function drawAvatar(ctx: SKRSContext2D, url: string | null, x: number, y: number, radius: number): Promise<void> {
  const avatar = url ? await loadAvatar(url).catch(() => null) : null;
  if (!avatar) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(avatar, x - radius, y - radius, radius * 2, radius * 2);
  ctx.restore();
  drawRing(ctx, x, y, radius + 3);
}

export function renderHeroPage(input: HeroPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('hero', async (ctx) => {
    await drawSprite(ctx, heroFigure(input.look, 'stand'), 320, 606);
    writeTitle(ctx, heroName(input.name, locale), 320, 128, 8.2, { align: 'center', maxWidth: 256 });
    writeTitle(ctx, levelText(input.level, locale), 320, 690, 6, { align: 'center', color: RED });
    await drawAvatar(ctx, input.avatarUrl, 474, 612, 44);

    writeTitle(ctx, input.className ?? m.rpg_book_no_class({}, { locale }), 858, input.title ? 98 : 112, 6.4, { align: 'center', color: RED, maxWidth: 420 });
    if (input.title) writeHand(ctx, input.title.name, 858, 142, 38, { align: 'center', color: readableInk(input.title.color, BROWN), maxWidth: 420 });

    // Le titre prend sa ligne sur la hauteur des jauges : le reste de la page ne bouge pas.
    const [top, step, height] = input.title ? [162, 50, 38] : [140, 56, 42];

    const gauges: [IconName, Gauge, string][] = [['heart', input.hp, lifeColor(input.hp)], ['star', input.xp, BLUE], ['bolt', input.energy, AMBER]];
    for (const [i, [icon, gauge, color]] of gauges.entries()) {
      const y = top + i * step;
      await drawIcon(ctx, icon, 668, y + height / 2);
      drawGauge(ctx, 706, y, 370, height, gauge, color, { label: count(gauge) });
    }

    const stats: [IconName, string][] = [
      ['sword', gaugeNumber(input.stats.attack)],
      ['shield', gaugeNumber(input.stats.defense)],
      ['boot', gaugeNumber(input.stats.speed)],
      ['skull', `${Math.round(input.stats.critChance * 100)} %`],
    ];
    for (const [i, [icon, value]] of stats.entries()) {
      const x = 662 + i * 107;
      await drawIcon(ctx, icon, x, 348);
      writeHand(ctx, value, x + 28, 361, 36, { maxWidth: 52, whole: true });
    }

    for (const [i, slot] of input.slots.entries()) {
      const y = 424 + i * 57;
      const { text, color } = slotText(slot, locale);
      await drawIcon(ctx, slot.lockedAtLevel === null ? SLOT_ICONS[slot.kind] : 'lock', 668, y);
      writeHand(ctx, text, 704, y + 13, 38, { color, maxWidth: 384 });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// Bestiaire
// ─────────────────────────────────────────────────────────────

export type BeastPageInput = {
  name: string;
  artwork: RpgArtwork;
  isBoss: boolean;
  level: number;
  stats: { health: number; attack: number; defense: number; speed: number };
  drops: { name: string; percent: number }[];
  kills: number;
};

/** Butins listés sur la page. Le reste se lit dans le texte. */
const MAX_DROPS = 3;

export function renderBeastPage(input: BeastPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('beast', async (ctx) => {
    writeTitle(ctx, input.name, 334, 126, 7.2, { align: 'center', color: RED, maxWidth: 430 });
    const level = levelText(input.level, locale);
    writeHand(ctx, input.isBoss ? `Boss, ${level.toLowerCase()}` : level, 334, 186, 40, { align: 'center', color: BROWN });

    const stats: [IconName, number][] = [
      ['heart', input.stats.health],
      ['sword', input.stats.attack],
      ['shield', input.stats.defense],
      ['boot', input.stats.speed],
    ];
    for (const [i, [icon, value]] of stats.entries()) {
      const x = 168 + (i % 2) * 206;
      const y = 302 + Math.floor(i / 2) * 112;
      await drawIcon(ctx, icon, x, y, 1.35);
      writeTitle(ctx, gaugeNumber(value), x + 44, y + 20, 6, { maxWidth: 122 });
    }

    writeTitle(ctx, m.rpg_bestiary_field_drops({}, { locale }), 112, 546, 5, { color: RED, maxWidth: 440 });
    const drops = input.drops.slice(0, MAX_DROPS);
    if (drops.length === 0) writeHand(ctx, m.rpg_bestiary_no_drop({}, { locale }), 112, 598, 36, { color: BROWN, maxWidth: 440 });
    for (const [i, drop] of drops.entries()) {
      const y = 598 + i * 48;
      const chance = writeHand(ctx, `${drop.percent} %`, 552, y, 36, { align: 'right', color: BROWN });
      writeHand(ctx, drop.name, 112, y, 36, { maxWidth: 420 - chance });
    }

    await drawSprite(ctx, input.artwork, 850, 612, { scale: 0.92 });
    writeHand(ctx, m.rpg_book_kills({ count: input.kills }, { locale }), 862, 716, 38, { align: 'center', maxWidth: 430 });
  });
}

// ─────────────────────────────────────────────────────────────
// Quêtes
// ─────────────────────────────────────────────────────────────

export type QuestLine = { name: string; objective: string; progress: Gauge };

/** Trois quêtes par feuillet : au-delà, plus rien ne se lit sur un téléphone. */
export const QUESTS_ON_PAGE = 6;

export function renderQuestsPage(quests: QuestLine[], locale: BotLocale): Promise<Buffer | null> {
  return page('quests', (ctx) => {
    writeTitle(ctx, m.rpg_quests_title({}, { locale }), 340, 124, 6.6, { align: 'center', color: RED, maxWidth: 420 });
    for (const [i, quest] of quests.slice(0, QUESTS_ON_PAGE).entries()) {
      const x = i < 3 ? 150 : 656;
      // Le feuillet de droite commence sous la frise.
      const y = (i < 3 ? 214 : 252) + (i % 3) * 170;
      const done = quest.progress.current >= quest.progress.max;
      writeTitle(ctx, quest.name, x, y, 5, { maxWidth: 404, color: done ? '#4d7d3f' : INK });
      writeHand(ctx, quest.objective, x, y + 46, 34, { color: BROWN, maxWidth: 404 });
      drawGauge(ctx, x, y + 64, 404, 38, quest.progress, done ? GREEN : AMBER, { label: count(quest.progress) });
    }
    return Promise.resolve();
  });
}

// ─────────────────────────────────────────────────────────────
// Voyage
// ─────────────────────────────────────────────────────────────

/** Étiquette de chaque destination, et l'étape où se tient le voyageur. Même ordre que les boutons. */
const PLACES: readonly { label: [number, number]; traveller: [number, number] }[] = [
  { label: [446, 268], traveller: [302, 466] },
  { label: [846, 278], traveller: [636, 470] },
  { label: [884, 590], traveller: [690, 584] },
];

export type MapPageInput = {
  destinations: { label: string }[];
  look: HeroLook;
  /** Destination en cours, ou `null` quand le joueur est au village. */
  travellingTo: number | null;
};

export function renderMapPage({ destinations, look, travellingTo }: MapPageInput, locale: BotLocale): Promise<Buffer | null> {
  return page('map', async (ctx) => {
    writeTitle(ctx, m.rpg_book_map({}, { locale }), 863, 108, 5, { align: 'center', color: RED, maxWidth: 370 });
    for (const [i, { label }] of destinations.entries()) {
      const place = PLACES[i];
      if (!place) break;
      // « Forêt Mystique (5 min) » : le nom sur une ligne, la durée dessous.
      const [, name, duration] = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(label) ?? [null, label, ''];
      const [x, y] = place.label;
      drawLabel(ctx, x, y, 318, 84, i === travellingTo);
      writeTitle(ctx, name, x, y + 38, 4.1, { align: 'center', maxWidth: 296 });
      writeHand(ctx, duration, x, y + 72, 32, { align: 'center', color: BROWN });
    }
    const traveller = travellingTo === null ? null : PLACES[travellingTo]?.traveller;
    if (traveller) await drawSprite(ctx, heroFigure(look, 'stand'), traveller[0], traveller[1], { scale: 0.3 });
  });
}
