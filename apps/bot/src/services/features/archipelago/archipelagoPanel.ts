/**
 * Écrans de `/archipelago` : la mer, l'île accostée, une rencontre, le bateau, ses
 * décorations, l'énigme du trésor, le classement et les règles.
 *
 * Tout se joue aux boutons, sur un seul message, et dans une liste pour mettre le cap. Chaque
 * action porte la mer et la version du marin : cliquée deux fois ou depuis un vieil écran, elle
 * ne rejoue rien.
 */

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  type OverflowMenuBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import { overflowMenu, type ActionInteraction } from '../../../utils/actionMenu.js';
import { getEffectiveLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';
import { replyPanelError, respond, type Locale, type PanelRow, type PanelView } from '../rpgPanelService.js';
import { trackRpgObjective } from '../rpg/rpgObjectiveTracker.js';
import { ARCHIPELAGO_COLOR, BOARD_ID, announceSea, type SeaNews } from './archipelagoAnnounce.js';
import {
  ArchipelagoRefused,
  CLUE_PERCENTS,
  CONTRACTS,
  FOE_RULES,
  KRAKEN_BOUNTY,
  KRAKEN_DOUBLOONS,
  KRAKEN_SLAYER_DOUBLOONS,
  RAID_BOUNTY,
  FRAGMENTS_FOR_TREASURE,
  MILESTONE_DOUBLOONS,
  RIDDLE_DOUBLOONS,
  SOS_SUPPLIES,
  SUPPLY_INTERVAL_MS,
  TOWN_BONUS,
  actionRefusal,
  availableActions,
  cargoWorth,
  castawayInReach,
  contractCounts,
  coursesOf,
  dailyContracts,
  foeInReach,
  islandActions,
  islandAt,
  isTown,
  krakenInReach,
  knownClues,
  krakens,
  nextTownStep,
  refillSupplies,
  siegeOf,
  townStage,
  whaleInReach,
  type ArchipelagoAction,
  type ArchipelagoOutcome,
  type CargoItem,
  type Contract,
  type Encounter,
  type RefusalCode,
} from './archipelagoEngine.js';
import { BEAST_KINDS, BESTIARY_DOUBLOONS, PAGE_DOUBLOONS, bestiaryPages, type BeastKind, type Bestiary } from './archipelagoBestiary.js';
import { THEME_FOE, foeSeen, foesOf, type FoeKind } from './archipelagoFoes.js';
import { neighbors, townOf, whaleCell, type Island, type IslandType, type RiddleClues, type SeaTheme } from './archipelagoMap.js';
import { feastOn, type Feast } from './archipelagoPalette.js';
import { questProgressOf } from './archipelagoQuests.js';
import { ARCHIPELAGO_IMAGE_FILENAME, renderEncounterImage, renderIslandImage, renderPhotoImage, renderRiddleImage, renderSeaImage, renderShipImage } from './archipelagoRender.js';
import { CARGO_MAX, DECORS, DECORS_BY_SLOT, DECOR_PRICES, DECOR_SLOTS, LEVEL_GAIN, PETS, PET_PRICES, SHIP_LEVEL_MAX, SHIP_PARTS, SUPPLIES_MAX, cargoMax, decorSlot, nextLevelPrice, suppliesMax, type Decor, type DecorSlot, type Pet, type Ship, type ShipPart } from './archipelagoShip.js';
import {
  ArchipelagoStale,
  actArchipelago,
  archipelagoLeaderboard,
  getBestiary,
  getJournal,
  listCrew,
  loadArchipelagoGame,
  sailorNames,
  type ArchipelagoActResult,
  type ArchipelagoGame,
  type RaidNotice,
} from './archipelagoService.js';
import { journalLines, type Journal } from './archipelagoJournal.js';
import { sceneOf } from './archipelagoTown.js';

export const ARCHIPELAGO_PREFIX = 'arc:';

// ─────────────────────────────────────────────────────────────
// Boutons
// ─────────────────────────────────────────────────────────────

const ACTION_CODES: Record<string, ArchipelagoAction> = {
  ...Object.fromEntries([0, 1, 2, 3, 4, 5].map((direction) => [`m${direction}`, { kind: 'MOVE', direction }] as const)),
  loot: { kind: 'LOOT' },
  fight: { kind: 'FIGHT' },
  sell: { kind: 'SELL' },
  give: { kind: 'GIVE' },
  photo: { kind: 'PHOTO' },
  light: { kind: 'LIGHT' },
  gather: { kind: 'GATHER' },
  safe: { kind: 'SEARCH', daring: false },
  dare: { kind: 'SEARCH', daring: true },
  climb: { kind: 'CLIMB' },
  dig: { kind: 'DIG' },
  meet0: { kind: 'MEET', choice: 0 },
  meet1: { kind: 'MEET', choice: 1 },
  hold: { kind: 'UPGRADE', part: 'hold' },
  pantry: { kind: 'UPGRADE', part: 'pantry' },
  hull: { kind: 'UPGRADE', part: 'hull' },
  cannon: { kind: 'UPGRADE', part: 'cannon' },
  sail: { kind: 'SAIL' },
  crab: { kind: 'PET', pet: 'CRAB' },
  parrot: { kind: 'PET', pet: 'PARROT' },
  cat: { kind: 'PET', pet: 'CAT' },
  sos: { kind: 'SOS' },
  rescue: { kind: 'RESCUE' },
  dive: { kind: 'DIVE' },
  hunt: { kind: 'HUNT' },
  defend: { kind: 'DEFEND' },
  ...Object.fromEntries(DECORS.map((decor) => [decor.toLowerCase(), { kind: 'DECOR', decor }] as const)),
};

export function actionCode(action: ArchipelagoAction): string {
  if (action.kind === 'MOVE') return `m${action.direction}`;
  if (action.kind === 'COURSE') return `c${action.island}`;
  if (action.kind === 'SEARCH') return action.daring ? 'dare' : 'safe';
  if (action.kind === 'MEET') return `meet${action.choice}`;
  if (action.kind === 'UPGRADE') return action.part;
  if (action.kind === 'PET') return action.pet.toLowerCase();
  if (action.kind === 'DECOR') return action.decor.toLowerCase();
  return action.kind.toLowerCase();
}

/** L'action d'un code. Un cap porte le numéro de son île : lui seul n'est pas dans la table. */
function actionOf(code: string): ArchipelagoAction | null {
  const island = /^c(\d+)$/.exec(code)?.[1];
  if (island !== undefined) return { kind: 'COURSE', island: Number(island) };
  return Object.hasOwn(ACTION_CODES, code) ? ACTION_CODES[code] : null;
}

type Screen = 'sea' | 'isle' | 'ship' | 'decor' | 'riddle' | 'top' | 'beasts' | 'rules';
const SCREENS: readonly string[] = ['sea', 'isle', 'ship', 'decor', 'riddle', 'top', 'beasts', 'rules'] satisfies Screen[];

export type ArchipelagoRoute =
  | { kind: 'screen'; ownerId: string; screen: Screen }
  | { kind: 'act'; ownerId: string; seaNumber: number; version: number; action: ArchipelagoAction };

export function parseArchipelagoRoute(customId: string): ArchipelagoRoute | null {
  const [prefix, step, ownerId, sea, version, code] = customId.split(':');
  if (`${prefix}:` !== ARCHIPELAGO_PREFIX || !ownerId) return null;
  if (SCREENS.includes(step)) return { kind: 'screen', ownerId, screen: step as Screen };
  const action = actionOf(code ?? '');
  const numbers = [Number(sea), Number(version)];
  if (step !== 'do' || !action || !numbers.every(Number.isInteger)) return null;
  return { kind: 'act', ownerId, seaNumber: numbers[0], version: numbers[1], action };
}

export function actionId(ownerId: string, game: Pick<ArchipelagoGame, 'seaNumber' | 'version'>, action: ArchipelagoAction): string {
  return `${ARCHIPELAGO_PREFIX}do:${ownerId}:${game.seaNumber}:${game.version}:${actionCode(action)}`;
}

function button(customId: string, label: string, style: ButtonStyle, disabled = false): ButtonBuilder {
  return new ButtonBuilder().setCustomId(customId).setLabel(label).setStyle(style).setDisabled(disabled);
}

const row = (...buttons: ButtonBuilder[]): PanelRow => new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons);

const screenId = (ownerId: string, screen: Screen): string => `${ARCHIPELAGO_PREFIX}${screen}:${ownerId}`;

function screenButton(ownerId: string, screen: Screen, label: string, style = ButtonStyle.Secondary): ButtonBuilder {
  return button(screenId(ownerId, screen), label, style);
}

// ─────────────────────────────────────────────────────────────
// Textes
// ─────────────────────────────────────────────────────────────

const DIRECTION_LABELS = [m.arc_dir_nw, m.arc_dir_ne, m.arc_dir_e, m.arc_dir_se, m.arc_dir_sw, m.arc_dir_w] as const;

const CARGO_LABELS: Record<CargoItem, (typeof m)['arc_item_fruit']> = {
  FRUIT: m.arc_item_fruit,
  SPICE: m.arc_item_spice,
  PEARL: m.arc_item_pearl,
  RELIC: m.arc_item_relic,
  GEM: m.arc_item_gem,
};

const ISLAND_LABELS: Record<IslandType, (typeof m)['arc_isle_village']> = {
  VILLAGE: m.arc_isle_village,
  LIGHTHOUSE: m.arc_isle_lighthouse,
  FOREST: m.arc_isle_forest,
  RUINS: m.arc_isle_ruins,
  VOLCANO: m.arc_isle_volcano,
  TREASURE: m.arc_isle_treasure,
};

const REFUSAL_LABELS: Record<RefusalCode, (typeof m)['arc_no_supplies']> = {
  NO_SUPPLIES: m.arc_no_supplies,
  LAND: m.arc_no_way,
  EDGE: m.arc_no_way,
  NOTHING_HERE: m.arc_nothing_here,
  EMPTY_CARGO: m.arc_empty_cargo,
  CARGO_FULL: m.arc_cargo_full,
  ALREADY_VISITED: m.arc_already_visited,
  ALREADY_LIT: m.arc_already_lit,
  MISSING_FRAGMENTS: m.arc_missing_fragments,
  ENCOUNTER: m.arc_encounter_first,
  KRAKEN: m.arc_kraken_bars,
  TOO_POOR: m.arc_too_poor,
  MAXED: m.arc_maxed,
  NO_SOS: m.arc_no_sos,
  ALREADY_PHOTO: m.arc_already_photo,
  ALREADY_HUNTED: m.arc_already_hunted,
  BESIEGED: m.arc_besieged,
};

type Text = (typeof m)['arc_self'];
/** `results` : le récit de chaque réponse, réussie puis ratée quand elle peut l'être. */
const ENCOUNTER_TEXTS: Record<Encounter, { title: Text; scene: Text; choices: readonly [Text, Text]; results: readonly [readonly Text[], readonly Text[]] }> = {
  BOTTLE: {
    title: m.arc_bottle, scene: m.arc_bottle_scene, choices: [m.arc_bottle_0, m.arc_bottle_1],
    results: [[m.arc_bottle_0_won, m.arc_bottle_0_lost], [m.arc_bottle_1_won]],
  },
  MERCHANT: {
    title: m.arc_merchant, scene: m.arc_merchant_scene, choices: [m.arc_merchant_0, m.arc_merchant_1],
    results: [[m.arc_merchant_0_won], [m.arc_merchant_1_won]],
  },
  CASTAWAY: {
    title: m.arc_castaway, scene: m.arc_castaway_scene, choices: [m.arc_castaway_0, m.arc_castaway_1],
    results: [[m.arc_castaway_0_won], [m.arc_castaway_1_won]],
  },
  WHALE: {
    title: m.arc_whale, scene: m.arc_whale_scene, choices: [m.arc_whale_0, m.arc_whale_1],
    results: [[m.arc_whale_0_won], [m.arc_whale_1_won, m.arc_whale_1_lost]],
  },
  PIRATES: {
    title: m.arc_pirates, scene: m.arc_pirates_scene, choices: [m.arc_pirates_0, m.arc_pirates_1],
    results: [[m.arc_pirates_0_won, m.arc_pirates_0_lost], [m.arc_pirates_1_won]],
  },
};

const PET_LABELS: Record<Pet, Text> = { CRAB: m.arc_pet_crab, PARROT: m.arc_pet_parrot, CAT: m.arc_pet_cat };
const DECOR_LABELS: Record<Decor, Text> = {
  DOLPHIN: m.arc_decor_dolphin, UNICORN: m.arc_decor_unicorn, DRAGON: m.arc_decor_dragon,
  PENNANT: m.arc_decor_pennant, STAR: m.arc_decor_star, SKULL: m.arc_decor_skull,
  GOLD: m.arc_decor_gold, EMERALD: m.arc_decor_emerald, AMETHYST: m.arc_decor_amethyst,
  BUBBLES: m.arc_decor_bubbles, STARDUST: m.arc_decor_stardust, RAINBOW: m.arc_decor_rainbow,
};
const SLOT_LABELS: Record<DecorSlot, Text> = { figurehead: m.arc_slot_figurehead, flag: m.arc_slot_flag, lantern: m.arc_slot_lantern, wake: m.arc_slot_wake };
/** Rappel de la règle qui change. Une mer ensoleillée n'en change aucune. */
const THEME_HINTS: Record<SeaTheme, Text | null> = { SUNNY: null, ICE: m.arc_theme_ice, MIST: m.arc_theme_mist, CORAL: m.arc_theme_coral, FIRE: m.arc_theme_fire };
const FEAST_HINTS: Record<Feast, Text> = { SUMMER: m.arc_feast_summer, HALLOWEEN: m.arc_feast_halloween, CHRISTMAS: m.arc_feast_christmas };
/** La ville, à chacune de ses étapes. */
const TOWN_LABELS = [m.arc_town_0, m.arc_town_1, m.arc_town_2, m.arc_town_3] as const;
const DIVE_RESULTS = { FOUND: m.arc_out_riddle_found, WARM: m.arc_out_dive_warm, COLD: m.arc_out_dive_cold } as const;
const PART_LABELS: Record<ShipPart, Text> = { hold: m.arc_part_hold, pantry: m.arc_part_pantry, hull: m.arc_part_hull, cannon: m.arc_part_cannon };
const PART_EFFECTS: Record<ShipPart, (locale: Locale) => string> = {
  hold: (locale) => m.arc_part_hold_effect({ count: LEVEL_GAIN.hold }, { locale }),
  pantry: (locale) => m.arc_part_pantry_effect({ count: LEVEL_GAIN.pantry }, { locale }),
  hull: (locale) => m.arc_part_hull_effect({ percent: Math.round(LEVEL_GAIN.hull * 100) }, { locale }),
  cannon: (locale) => m.arc_part_cannon_effect({ percent: Math.round(LEVEL_GAIN.cannon * 100) }, { locale }),
};
/** Le nom sur la carte, puis dans une phrase. */
const FOE_NAMES: Record<FoeKind, Text> = {
  CORSAIR: m.arc_foe_corsair, GHOST_SHIP: m.arc_foe_ghost_ship, LAVA_SERPENT: m.arc_foe_lava_serpent, ICE_GIANT: m.arc_foe_ice_giant, GIANT_CRAB: m.arc_foe_giant_crab,
};
const FOES_NAMED: Record<FoeKind, Text> = {
  CORSAIR: m.arc_foe_the_corsair, GHOST_SHIP: m.arc_foe_the_ghost_ship, LAVA_SERPENT: m.arc_foe_the_lava_serpent, ICE_GIANT: m.arc_foe_the_ice_giant, GIANT_CRAB: m.arc_foe_the_giant_crab,
};
const BEAST_NAMES: Record<BeastKind, Text> = { KRAKEN: m.arc_beast_kraken, ...FOE_NAMES };
/** Où le trouver, tant qu'on ne l'a pas vaincu. */
const BEAST_HINTS: Record<BeastKind, Text> = {
  KRAKEN: m.arc_beast_hint_kraken, CORSAIR: m.arc_beast_hint_corsair, GHOST_SHIP: m.arc_beast_hint_ghost_ship,
  LAVA_SERPENT: m.arc_beast_hint_lava_serpent, ICE_GIANT: m.arc_beast_hint_ice_giant, GIANT_CRAB: m.arc_beast_hint_giant_crab,
};
/** La règle propre à chacun, rappelée quand il est à portée. */
const HUNT_HINTS: Record<FoeKind, (typeof m)['arc_hunt_hint_corsair']> = {
  CORSAIR: m.arc_hunt_hint_corsair, GHOST_SHIP: m.arc_hunt_hint_ghost_ship, LAVA_SERPENT: m.arc_hunt_hint_lava_serpent, ICE_GIANT: m.arc_hunt_hint_ice_giant, GIANT_CRAB: m.arc_hunt_hint_giant_crab,
};

const ACTION_LABELS: Record<string, (typeof m)['arc_do_sell']> = {
  loot: m.arc_do_loot,
  fight: m.arc_do_fight,
  sell: m.arc_do_sell,
  give: m.arc_do_give,
  photo: m.arc_do_photo,
  light: m.arc_do_light,
  gather: m.arc_do_gather,
  safe: m.arc_do_safe,
  dare: m.arc_do_dare,
  climb: m.arc_do_climb,
  dig: m.arc_do_dig,
  sos: m.arc_do_sos,
  rescue: m.arc_do_rescue,
  dive: m.arc_do_dive,
  defend: m.arc_do_defend,
};

function actionLabel(action: ArchipelagoAction, locale: Locale): string {
  return ACTION_LABELS[actionCode(action)]({}, { locale });
}

const huntLabel = (foe: FoeKind, locale: Locale): string => m.arc_do_hunt({ foe: FOES_NAMED[foe]({}, { locale }) }, { locale });

function cargoText(items: readonly CargoItem[], locale: Locale): string {
  const counts = new Map<CargoItem, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  return [...counts].map(([item, count]) => `${CARGO_LABELS[item]({}, { locale })} ×${count}`).join(', ');
}

const doubloonsText = (count: number, locale: Locale): string => m.arc_doubloons({ count }, { locale });

const CONTRACT_NAMES: Record<Contract['kind'], (target: number, theme: SeaTheme, locale: Locale) => string> = {
  KRAKEN: (target, _, locale) => m.arc_contract_kraken({ target }, { locale }),
  CORSAIR: (target, _, locale) => m.arc_contract_corsair({ target }, { locale }),
  // Une prime de monstre ne s'affiche que sur une mer qui en a un.
  MONSTER: (_, theme, locale) => m.arc_contract_monster({ foe: FOES_NAMED[THEME_FOE[theme] ?? 'CORSAIR']({}, { locale }) }, { locale }),
};

const contractName = ({ kind, target }: Contract, theme: SeaTheme, locale: Locale): string => CONTRACT_NAMES[kind](target, theme, locale);

/** Ce qui vient de se passer, en une phrase par effet. */
export function outcomeLines(action: ArchipelagoAction, outcome: ArchipelagoOutcome, game: Pick<ArchipelagoGame, 'sea'>, locale: Locale): string[] {
  const lines: string[] = [];
  if (outcome.meeting) {
    const { encounter, choice, won } = outcome.meeting;
    lines.push(ENCOUNTER_TEXTS[encounter].results[choice][won ? 0 : 1]({}, { locale }));
    if (encounter === 'PIRATES' && choice === 0 && won && outcome.gained.length === 0) lines.push(m.arc_cargo_full({}, { locale }));
  }
  if (outcome.strike) {
    const { hit, broadside, beaten } = outcome.strike;
    lines.push(beaten ? m.arc_out_kraken_beaten({}, { locale }) : hit ? m.arc_out_kraken_hit({}, { locale }) : m.arc_out_kraken_missed({}, { locale }));
    if (broadside) lines.push(m.arc_out_kraken_broadside({}, { locale }));
    if (hit) lines.push(m.arc_out_kraken_reward({ reward: doubloonsText(outcome.doubloons, locale), renown: outcome.renown }, { locale }));
    if (beaten && outcome.bounty) {
      const reward = doubloonsText(KRAKEN_BOUNTY[game.sea.size], locale);
      lines.push(m.arc_out_kraken_bounty({ reward, count: outcome.bounty.size, bonus: doubloonsText(KRAKEN_SLAYER_DOUBLOONS, locale) }, { locale }));
    }
  }
  if (outcome.raid) {
    const { hit, repelled } = outcome.raid;
    lines.push(hit ? m.arc_out_raid_hit({ reward: doubloonsText(outcome.doubloons, locale), renown: outcome.renown }, { locale }) : m.arc_out_raid_missed({}, { locale }));
    if (repelled && outcome.bounty) lines.push(m.arc_out_raid_won({ reward: doubloonsText(RAID_BOUNTY[game.sea.size], locale), count: outcome.bounty.size }, { locale }));
  }
  if (outcome.hunt) {
    const { foe, won, burned } = outcome.hunt;
    const named = FOES_NAMED[foe]({}, { locale });
    lines.push(won ? m.arc_out_hunt_won({ foe: named, reward: doubloonsText(outcome.doubloons, locale), renown: outcome.renown }, { locale }) : m.arc_out_hunt_lost({ foe: named }, { locale }));
    if (burned > 0) lines.push(m.arc_out_hunt_burned({ count: burned }, { locale }));
  }
  if (action.kind === 'UPGRADE') lines.push(m.arc_out_upgraded({ part: PART_LABELS[action.part]({}, { locale }) }, { locale }));
  if (action.kind === 'PET' && outcome.doubloons < 0) lines.push(m.arc_out_adopted({ pet: PET_LABELS[action.pet]({}, { locale }) }, { locale }));
  if (action.kind === 'DECOR' && outcome.doubloons < 0) lines.push(m.arc_out_decorated({ decor: DECOR_LABELS[action.decor]({}, { locale }) }, { locale }));
  if (action.kind === 'SOS') lines.push(m.arc_out_sos({}, { locale }));
  if (outcome.rescued) lines.push(m.arc_out_rescued({ count: SOS_SUPPLIES }, { locale }));
  if (outcome.dive) lines.push(DIVE_RESULTS[outcome.dive]({ reward: doubloonsText(outcome.doubloons, locale) }, { locale }));
  if (outcome.course) {
    const { island, cells, arrived } = outcome.course;
    lines.push((arrived ? m.arc_out_course_arrived : m.arc_out_course_stopped)({ name: game.sea.islands[island].name, count: cells }, { locale }));
  }
  if (outcome.lost.length > 0) {
    const text = action.kind === 'MOVE' || action.kind === 'COURSE' ? m.arc_out_storm : action.kind === 'MEET' ? m.arc_out_left : action.kind === 'FIGHT' ? m.arc_out_kraken_grabbed
      : action.kind === 'HUNT' || action.kind === 'DEFEND' ? m.arc_out_hunt_grabbed : m.arc_out_failed_lost;
    lines.push(text({ items: cargoText(outcome.lost, locale) }, { locale }));
  } else if ((action.kind === 'CLIMB' || action.kind === 'SEARCH') && outcome.gained.length === 0) {
    lines.push(m.arc_out_failed({}, { locale }));
  }
  if (outcome.gained.length > 0) lines.push(m.arc_out_gained({ items: cargoText(outcome.gained, locale) }, { locale }));
  if (outcome.supplies > 0) lines.push(m.arc_out_supplies({ count: outcome.supplies }, { locale }));
  if ((action.kind === 'MEET' || outcome.rescued) && outcome.renown > 0) lines.push(m.arc_out_renown({ amount: outcome.renown }, { locale }));
  if (outcome.fragments > 0) lines.push(m.arc_out_fragment({}, { locale }));
  if (action.kind === 'SELL') lines.push(m.arc_out_sold({ reward: doubloonsText(outcome.doubloons, locale) }, { locale }));
  if (outcome.gifts > 0) lines.push(m.arc_out_given({ count: outcome.gifts, renown: outcome.renown }, { locale }));
  if (outcome.townStage !== null) lines.push(m.arc_out_town_grown({ stage: TOWN_LABELS[outcome.townStage]({}, { locale }) }, { locale }));
  if (outcome.photo) lines.push((outcome.photo.first ? m.arc_out_photo_first : m.arc_out_photo)({ renown: outcome.renown }, { locale }));
  if (action.kind === 'DIG') lines.push(m.arc_out_treasure({ reward: doubloonsText(outcome.doubloons, locale) }, { locale }));
  if (outcome.litIsland !== null) lines.push(m.arc_out_lit({ count: outcome.revealed.length }, { locale }));
  if (outcome.sightedKraken) lines.push(m.arc_out_kraken_sighted({}, { locale }));
  for (const id of outcome.foundIslands) lines.push(m.arc_out_found({ name: game.sea.islands[id].name }, { locale }));
  for (const kind of outcome.contracts) {
    const contract = { kind, ...CONTRACTS[kind] };
    lines.push(m.arc_out_contract({ name: contractName(contract, game.sea.theme, locale), reward: doubloonsText(contract.reward, locale) }, { locale }));
  }
  for (const kind of outcome.bestiary?.pages ?? []) {
    lines.push(m.arc_out_bestiary_page({ name: BEAST_NAMES[kind]({}, { locale }), reward: doubloonsText(PAGE_DOUBLOONS, locale) }, { locale }));
  }
  if (outcome.bestiary?.completed) lines.push(m.arc_out_bestiary_done({ reward: doubloonsText(BESTIARY_DOUBLOONS, locale) }, { locale }));
  return lines;
}

/** Le siège de la ville, que tout le serveur voit d'où qu'il navigue. */
function siegeLines({ sea, progress, context }: Pick<ArchipelagoGame, 'sea' | 'progress' | 'context'>, locale: Locale): string[] {
  const siege = siegeOf(sea, progress, context.dayKey);
  return siege ? [m.arc_siege_status({ left: siege.left, total: siege.total }, { locale })] : [];
}

/** Une page par créature : son compte une fois vaincue, sinon où la chercher. */
export function bestiaryLines(bestiary: Bestiary, locale: Locale): string[] {
  return [
    ...BEAST_KINDS.map((kind) => {
      const count = bestiary[kind] ?? 0;
      return count > 0
        ? `- ${m.arc_bestiary_entry({ name: BEAST_NAMES[kind]({}, { locale }), count }, { locale })}`
        : `- ${m.arc_bestiary_unknown({ hint: BEAST_HINTS[kind]({}, { locale }) }, { locale })}`;
    }),
    '',
    bestiaryPages(bestiary) === BEAST_KINDS.length
      ? m.arc_bestiary_done({}, { locale })
      : m.arc_bestiary_progress({ count: bestiaryPages(bestiary), total: BEAST_KINDS.length, first: doubloonsText(PAGE_DOUBLOONS, locale), full: doubloonsText(BESTIARY_DOUBLOONS, locale) }, { locale }),
  ];
}

type Board = Pick<ArchipelagoGame, 'sea' | 'progress' | 'sailor' | 'context'>;

/** Le tableau de la ville : chaque prime du jour et où en est le marin. */
export function contractLines({ sea, progress, sailor, context }: Board, locale: Locale): string[] {
  const contracts = dailyContracts(sea, progress, context.dayKey);
  if (contracts.length === 0) return [m.arc_contracts_closed({}, { locale })];
  const { counts, paid } = contractCounts(sailor, context.dayKey);
  return [m.arc_contracts_title({}, { locale }), ...contracts.map((contract) => {
    const name = contractName(contract, sea.theme, locale);
    if (paid.includes(contract.kind)) return `- ${m.arc_contract_paid({ name }, { locale })}`;
    const count = Math.min(counts[contract.kind] ?? 0, contract.target);
    return `- ${m.arc_contract_progress({ name, count, target: contract.target, reward: doubloonsText(contract.reward, locale) }, { locale })}`;
  })];
}

/** En mer, juste le compte des primes remplies. */
function contractStatus({ sea, progress, sailor, context }: Board, locale: Locale): string[] {
  const contracts = dailyContracts(sea, progress, context.dayKey);
  if (contracts.length === 0) return [];
  const { paid } = contractCounts(sailor, context.dayKey);
  const done = contracts.filter(({ kind }) => paid.includes(kind)).length;
  return [m.arc_status_contracts({ done, total: contracts.length }, { locale })];
}

/** La base ne note les vivres qu'à chaque action : ceux regagnés depuis se comptent ici. */
export function statusLines(game: Pick<ArchipelagoGame, 'sailor' | 'context'>, locale: Locale): string[] {
  const { context } = game;
  const sailor = refillSupplies(game.sailor, context.now);
  const nextSupply = Math.ceil((sailor.suppliesAt + SUPPLY_INTERVAL_MS) / 1000);
  const max = suppliesMax(sailor.ship);
  const waiting = sailor.supplies < max && nextSupply * 1000 > context.now;
  return [
    [
      m.arc_status_supplies({ count: sailor.supplies, max }, { locale }),
      ...(waiting ? [m.arc_status_next({ time: `<t:${nextSupply}:R>` }, { locale })] : []),
    ].join(' · '),
    [
      m.arc_status_cargo({ count: sailor.cargo.length, max: cargoMax(sailor.ship) }, { locale }),
      ...(sailor.cargo.length > 0 ? [cargoText(sailor.cargo, locale)] : []),
    ].join(' · '),
    [
      m.arc_status_fragments({ count: sailor.fragments, needed: FRAGMENTS_FOR_TREASURE }, { locale }),
      m.arc_status_renown({ count: sailor.renown }, { locale }),
      m.arc_status_doubloons({ count: sailor.doubloons }, { locale }),
    ].join(' · '),
  ];
}

// ─────────────────────────────────────────────────────────────
// Écrans
// ─────────────────────────────────────────────────────────────

const text = (container: ContainerBuilder, content: string) => container.addTextDisplayComponents(new TextDisplayBuilder().setContent(content));

function screen(title: string, notes: readonly string[]): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(ARCHIPELAGO_COLOR);
  text(container, `## ${title}`);
  if (notes.length > 0) text(container, notes.map((note) => `> ${note}`).join('\n'));
  return container;
}

function withImage(container: ContainerBuilder, image: Buffer | null): NonNullable<PanelView['files']> {
  if (!image) return [];
  container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
    new MediaGalleryItemBuilder({ media: { url: `attachment://${ARCHIPELAGO_IMAGE_FILENAME}` } }),
  ));
  return [{ attachment: image, name: ARCHIPELAGO_IMAGE_FILENAME }];
}

function bonusNotes(game: ArchipelagoGame, locale: Locale): string[] {
  return game.bonus > 0 ? [m.arc_bonus_received({ reward: doubloonsText(game.bonus, locale) }, { locale })] : [];
}

/** Ce qui sert à chaque tour reste en bouton, `lead` puis le bateau ; ce qui se consulte va dans le menu « ... ». */
function footerRow(ownerId: string, locale: Locale, lead: ButtonBuilder): PanelRow {
  const entry = (screen: Screen, label: Text) => ({ id: screenId(ownerId, screen), label: label({}, { locale }) });
  return new ActionRowBuilder<ButtonBuilder | OverflowMenuBuilder>().addComponents(
    lead,
    screenButton(ownerId, 'ship', m.arc_nav_ship({}, { locale })),
    overflowMenu([
      { label: m.arc_menu_sea({}, { locale }), entries: [entry('riddle', m.arc_nav_riddle), entry('top', m.arc_nav_top), entry('rules', m.arc_nav_rules)] },
      { label: m.arc_menu_ship({}, { locale }), entries: [entry('beasts', m.arc_nav_bestiary), entry('decor', m.arc_nav_decor)] },
    ]),
  );
}

/** Boutons que Discord accepte sur une rangée. */
const ROW_MAX = 5;

/** Choix que Discord accepte dans une liste. */
const OPTIONS_MAX = 25;

/** La liste des îles connues à rallier, la ville toujours comprise. Chaque choix porte son action, comme un bouton. */
function courseRow(game: ArchipelagoGame, ownerId: string, locale: Locale): PanelRow[] {
  const known = coursesOf(game.sea, game.progress, game.sailor.position);
  if (known.length === 0) return [];
  const courses = known.slice(0, OPTIONS_MAX);
  const town = known.slice(OPTIONS_MAX).find(({ island }) => isTown(game.sea, island));
  if (town) courses.splice(-1, 1, town);
  const { supplies } = refillSupplies(game.sailor, game.context.now);
  return [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder()
    .setCustomId(`${ARCHIPELAGO_PREFIX}course:${ownerId}`)
    .setPlaceholder(m.arc_course_pick({}, { locale }))
    .setDisabled(supplies < 1)
    .addOptions(courses.map(({ island, cost }) => ({
      label: island.name,
      description: (cost > supplies ? m.arc_course_short : m.arc_course_cost)({ type: islandLabel(game, island, locale), count: cost }, { locale }),
      value: actionId(ownerId, game, { kind: 'COURSE', island: island.id }),
    }))))];
}

/** Boutons de la mer : les six directions, disposées comme sur l'image, la liste des caps, puis ce qu'offre la case. */
export function seaComponents(game: ArchipelagoGame, ownerId: string, locale: Locale): PanelRow[] {
  const offered = availableActions(game.sea, game.progress, game.sailor, game.context);
  const open = new Set(offered.flatMap((action) => (action.kind === 'MOVE' ? [action.direction] : [])));
  const compass = (directions: readonly number[]) => row(...directions.map((direction) => button(
    actionId(ownerId, game, { kind: 'MOVE', direction }),
    `${direction + 1} · ${DIRECTION_LABELS[direction]({}, { locale })}`,
    ButtonStyle.Primary,
    !open.has(direction),
  )));

  const here: ButtonBuilder[] = [];
  /** Une action à portée reste visible, éteinte quand elle est refusée. */
  const show = (kind: 'LOOT' | 'FIGHT' | 'RESCUE' | 'SOS' | 'PHOTO', style: ButtonStyle) => here.push(
    button(actionId(ownerId, game, { kind }), actionLabel({ kind }, locale), style, !offered.some((action) => action.kind === kind)),
  );
  const { sea, progress, sailor: { position } } = game;
  const island = islandAt(sea, position);
  if (island) here.push(screenButton(ownerId, 'isle', m.arc_nav_land({ name: island.name }, { locale }), ButtonStyle.Success));
  if (sea.cells.get(position)?.kind === 'WRECK' && !progress.looted.has(position)) show('LOOT', ButtonStyle.Success);
  if (krakenInReach(sea, progress, position)) show('FIGHT', ButtonStyle.Danger);
  const foe = foeInReach(sea, progress, game.sailor, game.context);
  if (foe) here.push(button(actionId(ownerId, game, { kind: 'HUNT' }), huntLabel(foe.kind, locale), ButtonStyle.Danger, !offered.some((action) => action.kind === 'HUNT')));
  if (castawayInReach(progress, position)) show('RESCUE', ButtonStyle.Success);
  if (offered.some((action) => action.kind === 'SOS')) show('SOS', ButtonStyle.Danger);
  if (whaleInReach(sea, progress, position, game.context.dayKey)) show('PHOTO', ButtonStyle.Success);
  return [compass([0, 1, 2]), compass([5, 4, 3]), ...courseRow(game, ownerId, locale), ...(here.length > 0 ? [row(...here.slice(0, ROW_MAX))] : []), footerRow(ownerId, locale, screenButton(ownerId, 'sea', m.arc_nav_refresh({}, { locale })))];
}

/** Assaillants dessinés devant la ville assiégée. */
const RAIDERS_DRAWN = 3;

/** Les cases d'eau devant la ville où mouillent les assaillants, quand on voit la ville. */
function raiders({ sea, progress, context }: Pick<ArchipelagoGame, 'sea' | 'progress' | 'context'>): string[] {
  if (!siegeOf(sea, progress, context.dayKey)) return [];
  const town = townOf(sea);
  const shore = [...new Set(town.cells.flatMap((cell) => neighbors(cell)))].filter((key) => sea.cells.get(key)?.islandId === null && progress.discovered.has(key));
  return shore.slice(0, RAIDERS_DRAWN);
}

export async function buildSeaView(guildId: string, ownerId: string, locale: Locale, game: ArchipelagoGame, notes: readonly string[]): Promise<PanelView> {
  const crew = await listCrew(guildId, game.seaNumber, ownerId);
  const names = await sailorNames(guildId, crew.map((mate) => mate.userId));
  const title = m.arc_sea_title({ name: game.sea.name }, { locale });
  const container = screen(title, notes);
  const files = withImage(container, await renderSeaImage({
    sea: game.sea,
    discovered: game.progress.discovered,
    lit: game.progress.lit,
    looted: game.progress.looted,
    krakens: krakens(game.sea, game.progress),
    scene: sceneOf(game.sea, game.progress, game.context.dayKey),
    whale: { position: whaleCell(game.sea, game.context.dayKey), label: m.arc_white_whale({}, { locale }) },
    foes: [
      ...foesOf(game.sea, game.context.dayKey, game.context.now)
        .filter((foe) => foeSeen(foe, game.progress.discovered, game.sailor.position))
        .map((foe) => ({ position: foe.cell, kind: foe.kind, label: FOE_NAMES[foe.kind]({}, { locale }) })),
      ...raiders(game).map((position) => ({ position, kind: 'CORSAIR' as const, label: m.arc_raiders({}, { locale }) })),
    ],
    position: game.sailor.position,
    ship: game.sailor.ship,
    moves: availableActions(game.sea, game.progress, game.sailor, game.context).flatMap((action) => (action.kind === 'MOVE' ? [action.direction] : [])),
    others: crew.map((mate) => ({ position: mate.position, sail: mate.sail, pet: mate.pet, decor: mate.decor, sos: game.progress.castaways.has(mate.userId), name: names.get(mate.userId) || m.arc_unknown_sailor({}, { locale }) })),
    sos: game.sailor.sosOpen,
    selfLabel: m.arc_self({}, { locale }),
    card: { title, subtitle: m.arc_explored({ percent: game.percent }, { locale }), progress: game.percent / 100 },
  }));
  const kraken = krakenInReach(game.sea, game.progress, game.sailor.position);
  const hint = kraken ? [m.arc_kraken_hint({ left: kraken.left, total: kraken.total, reward: doubloonsText(KRAKEN_BOUNTY[game.sea.size], locale) }, { locale })] : [];
  const prey = foeInReach(game.sea, game.progress, game.sailor, game.context);
  if (prey) hint.push(HUNT_HINTS[prey.kind]({ reward: doubloonsText(FOE_RULES[prey.kind].doubloons, locale) }, { locale }));
  const castaway = castawayInReach(game.progress, game.sailor.position);
  if (castaway) hint.push(m.arc_rescue_hint({ name: names.get(castaway) || m.arc_unknown_sailor({}, { locale }), count: SOS_SUPPLIES }, { locale }));
  const theme = THEME_HINTS[game.sea.theme]?.({}, { locale });
  const feast = feastOn(game.context.dayKey);
  if (feast) hint.unshift(FEAST_HINTS[feast]({}, { locale }));
  text(container, [...(theme ? [theme] : []), ...statusLines(game, locale), ...contractStatus(game, locale), ...siegeLines(game, locale), ...hint].join('\n'));
  return { embeds: [], container, components: seaComponents(game, ownerId, locale), files };
}

const islandLabel = ({ sea, progress }: Pick<ArchipelagoGame, 'sea' | 'progress'>, island: Island, locale: Locale): string =>
  (isTown(sea, island) ? TOWN_LABELS[townStage(sea, progress)] : ISLAND_LABELS[island.type])({}, { locale });

/** Ce que la ville rapporte déjà, et ce qu'il lui manque pour grandir. */
export function townLines(game: Pick<ArchipelagoGame, 'sea' | 'progress' | 'context'>, locale: Locale): string[] {
  const { sea, progress, context } = game;
  const stage = townStage(sea, progress);
  const needed = nextTownStep(sea, progress);
  const pillaged = progress.pillagedOn === context.dayKey;
  return [
    ...siegeLines(game, locale),
    ...(stage > 0 && pillaged ? [m.arc_town_pillaged({}, { locale })] : []),
    ...(stage > 0 && !pillaged ? [m.arc_town_bonus({ percent: Math.round(stage * TOWN_BONUS * 100) }, { locale })] : []),
    ...(needed === null ? [] : [m.arc_town_next({ stage: TOWN_LABELS[stage + 1]({}, { locale }), count: progress.townGifts, needed }, { locale })]),
  ];
}

/** Boutons d'une île. Une action refusée reste visible, éteinte, avec sa raison au-dessus. */
export function islandComponents(game: ArchipelagoGame, island: Island, ownerId: string, locale: Locale): { rows: PanelRow[]; refusals: string[] } {
  const actions = islandActions(game.sea, game.progress, island, game.context.dayKey).map((action) => ({
    action,
    refusal: actionRefusal(game.sea, game.progress, game.sailor, action, game.context),
  }));
  const refusals = [...new Set(actions.flatMap(({ refusal }) => (refusal ? [REFUSAL_LABELS[refusal]({}, { locale })] : [])))];
  return {
    refusals,
    rows: [
      row(...actions.map(({ action, refusal }, index) => button(
        actionId(ownerId, game, action),
        `${index + 1} · ${actionLabel(action, locale)}`,
        action.kind === 'CLIMB' || action.kind === 'DEFEND' || (action.kind === 'SEARCH' && action.daring) ? ButtonStyle.Danger : ButtonStyle.Success,
        refusal !== null,
      ))),
      footerRow(ownerId, locale, screenButton(ownerId, 'sea', m.arc_nav_sea({}, { locale }), ButtonStyle.Primary)),
    ],
  };
}

async function buildIslandView(guildId: string, ownerId: string, locale: Locale, game: ArchipelagoGame, island: Island, notes: readonly string[]): Promise<PanelView> {
  const founderId = game.progress.founders.get(island.id);
  const names = await sailorNames(guildId, founderId ? [founderId] : []);
  const founder = founderId ? names.get(founderId) || m.arc_unknown_sailor({}, { locale }) : null;
  const { rows, refusals } = islandComponents(game, island, ownerId, locale);
  const label = islandLabel(game, island, locale);
  const container = screen(`${island.name} · ${label}`, notes);
  const files = withImage(container, await renderIslandImage({
    sea: game.sea,
    scene: sceneOf(game.sea, game.progress, game.context.dayKey),
    island,
    ship: game.sailor.ship,
    lit: game.progress.lit.has(island.id),
    actions: islandActions(game.sea, game.progress, island, game.context.dayKey).map((action) => actionLabel(action, locale)),
    card: { title: island.name, subtitle: founder ? m.arc_found_by({ name: founder }, { locale }) : label },
  }));
  const hint = island.type === 'VILLAGE' && game.sailor.cargo.length > 0
    ? [m.arc_sell_hint({ reward: doubloonsText(cargoWorth(game.sea, game.progress, island, game.sailor.cargo, game.context.dayKey), locale) }, { locale })]
    : [];
  const town = isTown(game.sea, island) ? [...townLines(game, locale), ...contractLines(game, locale)] : [];
  text(container, [...statusLines(game, locale), ...town, ...hint, ...refusals.map((reason) => `-# ${reason}`)].join('\n'));
  return { embeds: [], container, components: rows, files };
}

/** Les deux réponses, éteintes quand la cale ne les permet pas. */
export function encounterComponents(game: ArchipelagoGame, encounter: Encounter, ownerId: string, locale: Locale): { rows: PanelRow[]; refusals: string[] } {
  const answers = ENCOUNTER_TEXTS[encounter].choices.map((label, index) => {
    const action: ArchipelagoAction = { kind: 'MEET', choice: index === 0 ? 0 : 1 };
    return { action, label: label({}, { locale }), refusal: actionRefusal(game.sea, game.progress, game.sailor, action, game.context) };
  });
  return {
    refusals: answers.flatMap(({ refusal }) => (refusal ? [REFUSAL_LABELS[refusal]({}, { locale })] : [])),
    rows: [row(...answers.map(({ action, label, refusal }, index) => button(actionId(ownerId, game, action), `${index + 1} · ${label}`, ButtonStyle.Primary, refusal !== null)))],
  };
}

async function buildEncounterView(ownerId: string, locale: Locale, game: ArchipelagoGame, encounter: Encounter, notes: readonly string[]): Promise<PanelView> {
  const texts = ENCOUNTER_TEXTS[encounter];
  const title = texts.title({}, { locale });
  const { rows, refusals } = encounterComponents(game, encounter, ownerId, locale);
  const container = screen(title, notes);
  const files = withImage(container, await renderEncounterImage({
    theme: game.sea.theme,
    encounter,
    ship: game.sailor.ship,
    choices: texts.choices.map((choice) => choice({}, { locale })),
    card: { title, subtitle: m.arc_sea_title({ name: game.sea.name }, { locale }) },
  }));
  text(container, texts.scene({}, { locale }));
  text(container, [...statusLines(game, locale), ...refusals.map((reason) => `-# ${reason}`)].join('\n'));
  return { embeds: [], container, components: rows, files };
}

function petButtonLabel({ pets, pet: aboard }: Ship, pet: Pet, locale: Locale): string {
  const name = { pet: PET_LABELS[pet]({}, { locale }) };
  if (!pets.includes(pet)) return m.arc_do_adopt(name, { locale });
  return aboard === pet ? m.arc_do_pet_ashore(name, { locale }) : m.arc_do_pet_aboard(name, { locale });
}

/** Un achat trop cher reste visible, éteint : c'est lui qui donne envie d'épargner. */
const purchaseButton = (game: ArchipelagoGame, ownerId: string) => (action: ArchipelagoAction, label: string, style: ButtonStyle): ButtonBuilder =>
  button(actionId(ownerId, game, action), label, style, actionRefusal(game.sea, game.progress, game.sailor, action, game.context) !== null);

export function shipComponents(game: ArchipelagoGame, ownerId: string, locale: Locale): PanelRow[] {
  const purchase = purchaseButton(game, ownerId);
  const upgrades = SHIP_PARTS.map((part, index) => purchase({ kind: 'UPGRADE', part }, `${index + 1} · ${PART_LABELS[part]({}, { locale })}`, ButtonStyle.Success));
  const { ship } = game.sailor;
  return [
    row(...upgrades, button(actionId(ownerId, game, { kind: 'SAIL' }), m.arc_do_sail({}, { locale }), ButtonStyle.Secondary)),
    row(...PETS.map((pet) => purchase({ kind: 'PET', pet }, petButtonLabel(ship, pet, locale), ship.pets.includes(pet) ? ButtonStyle.Secondary : ButtonStyle.Success))),
    row(screenButton(ownerId, 'decor', m.arc_nav_decor({}, { locale })), screenButton(ownerId, 'beasts', m.arc_nav_bestiary({}, { locale })), screenButton(ownerId, 'sea', m.arc_nav_sea({}, { locale }), ButtonStyle.Primary)),
  ];
}

async function buildShipView(ownerId: string, locale: Locale, game: ArchipelagoGame, notes: readonly string[]): Promise<PanelView> {
  const { ship, doubloons } = game.sailor;
  const title = m.arc_ship_title({}, { locale });
  const level = (part: ShipPart) => `${PART_LABELS[part]({}, { locale })} ${ship[part]}/${SHIP_LEVEL_MAX}`;
  const container = screen(title, notes);
  const files = withImage(container, await renderShipImage({
    theme: game.sea.theme,
    ship,
    parts: SHIP_PARTS.map(level),
    card: { title, subtitle: m.arc_sea_title({ name: game.sea.name }, { locale }) },
  }));
  text(container, [
    ...SHIP_PARTS.map((part, index) => {
      const price = nextLevelPrice(ship, part);
      const cost = price === null ? m.arc_level_max({}, { locale }) : doubloonsText(price, locale);
      return `${index + 1}. **${level(part)}** · ${PART_EFFECTS[part](locale)} · ${cost}`;
    }),
    m.arc_pets({
      list: PETS.map((pet) => {
        const state = !ship.pets.includes(pet) ? doubloonsText(PET_PRICES[pet], locale) : ship.pet === pet ? m.arc_pet_aboard({}, { locale }) : m.arc_pet_ashore({}, { locale });
        return `${PET_LABELS[pet]({}, { locale })} (${state})`;
      }).join(', '),
    }, { locale }),
    m.arc_purse({ amount: doubloonsText(doubloons, locale) }, { locale }),
  ].join('\n'));
  return { embeds: [], container, components: shipComponents(game, ownerId, locale), files };
}

/** Une rangée par emplacement. La décoration posée est en bleu, celles déjà achetées en gris. */
export function decorComponents(game: ArchipelagoGame, ownerId: string, locale: Locale): PanelRow[] {
  const purchase = purchaseButton(game, ownerId);
  const { decor: worn, decors } = game.sailor.ship;
  const style = (decor: Decor) => (worn[decorSlot(decor)] === decor ? ButtonStyle.Primary : decors.includes(decor) ? ButtonStyle.Secondary : ButtonStyle.Success);
  return [
    ...DECOR_SLOTS.map((slot) => row(...DECORS_BY_SLOT[slot].map((decor) => purchase({ kind: 'DECOR', decor }, DECOR_LABELS[decor]({}, { locale }), style(decor))))),
    row(screenButton(ownerId, 'ship', m.arc_nav_ship({}, { locale })), screenButton(ownerId, 'sea', m.arc_nav_sea({}, { locale }), ButtonStyle.Primary)),
  ];
}

async function buildDecorView(ownerId: string, locale: Locale, game: ArchipelagoGame, notes: readonly string[]): Promise<PanelView> {
  const { ship, doubloons } = game.sailor;
  const title = m.arc_decor_title({}, { locale });
  const container = screen(title, notes);
  const files = withImage(container, await renderShipImage({
    theme: game.sea.theme,
    ship,
    parts: [],
    card: { title, subtitle: m.arc_sea_title({ name: game.sea.name }, { locale }) },
  }));
  const state = (decor: Decor) => {
    if (!ship.decors.includes(decor)) return doubloonsText(DECOR_PRICES[decor], locale);
    return ship.decor[decorSlot(decor)] === decor ? m.arc_decor_worn({}, { locale }) : m.arc_decor_stored({}, { locale });
  };
  text(container, [
    ...DECOR_SLOTS.map((slot) => `**${SLOT_LABELS[slot]({}, { locale })}** · ${DECORS_BY_SLOT[slot].map((decor) => `${DECOR_LABELS[decor]({}, { locale })} (${state(decor)})`).join(', ')}`),
    m.arc_purse({ amount: doubloonsText(doubloons, locale) }, { locale }),
    `-# ${m.arc_decor_note({}, { locale })}`,
  ].join('\n'));
  return { embeds: [], container, components: decorComponents(game, ownerId, locale), files };
}

/** Les trois indices, dans l'ordre où ils se dévoilent. */
export function clueTexts({ sector, range, landmark }: RiddleClues, locale: Locale): [string, string, string] {
  const heading = (direction: number) => DIRECTION_LABELS[direction]({}, { locale }).toLowerCase();
  return [
    m.arc_clue_sector({ direction: heading(sector) }, { locale }),
    m.arc_clue_range({ from: range.from, to: range.to }, { locale }),
    m.arc_clue_landmark({ island: ISLAND_LABELS[landmark.type]({}, { locale }), distance: landmark.distance, direction: heading(landmark.direction) }, { locale }),
  ];
}

export function riddleComponents(game: ArchipelagoGame, ownerId: string, locale: Locale): PanelRow[] {
  const dive: ArchipelagoAction = { kind: 'DIVE' };
  const refused = actionRefusal(game.sea, game.progress, game.sailor, dive, game.context) !== null;
  return [row(
    ...(game.progress.riddleBy === null ? [button(actionId(ownerId, game, dive), actionLabel(dive, locale), ButtonStyle.Success, refused)] : []),
    screenButton(ownerId, 'sea', m.arc_nav_sea({}, { locale }), ButtonStyle.Primary),
  )];
}

async function buildRiddleView(guildId: string, ownerId: string, locale: Locale, game: ArchipelagoGame, notes: readonly string[]): Promise<PanelView> {
  const { riddle, theme, name } = game.sea;
  const { riddleBy } = game.progress;
  const title = m.arc_riddle_title({}, { locale });
  const container = screen(title, notes);
  const unlocked = riddleBy === null ? knownClues(game.percent) : CLUE_PERCENTS.length;
  const clues = (riddle ? clueTexts(riddle, locale) : []).map((clue, index) => {
    const known = index < unlocked;
    return { known, text: known ? clue : m.arc_clue_locked({ percent: CLUE_PERCENTS[index] }, { locale }) };
  });
  const files = withImage(container, await renderRiddleImage({ theme, clues, found: riddleBy !== null, card: { title, subtitle: m.arc_sea_title({ name }, { locale }) } }));
  const finder = riddleBy === null ? null : (await sailorNames(guildId, [riddleBy])).get(riddleBy) || m.arc_unknown_sailor({}, { locale });
  text(container, [
    ...clues.map((clue, index) => `${index + 1}. ${clue.text}`),
    '',
    finder === null
      ? m.arc_riddle_hint({ reward: doubloonsText(RIDDLE_DOUBLOONS, locale) }, { locale })
      : m.arc_riddle_solved({ name: finder }, { locale }),
    ...statusLines(game, locale).slice(0, 1),
  ].join('\n'));
  return { embeds: [], container, components: riddleComponents(game, ownerId, locale), files };
}

async function buildLeaderboardView(guildId: string, ownerId: string, locale: Locale, game: ArchipelagoGame, notes: readonly string[]): Promise<PanelView> {
  const ranking = await archipelagoLeaderboard(guildId, game.seaNumber);
  const container = screen(m.arc_top_title({ name: game.sea.name }, { locale }), notes);
  text(container, ranking.length > 0
    ? ranking.map((entry, index) => `${index + 1}. <@${entry.userId}> · ${m.arc_renown_amount({ amount: entry.renown }, { locale })}`).join('\n')
    : m.arc_top_empty({}, { locale }));
  text(container, `-# ${m.arc_top_note({}, { locale })}`);
  const back = screenButton(ownerId, 'sea', m.arc_nav_sea({}, { locale }), ButtonStyle.Primary);
  return { embeds: [], container, components: [footerRow(ownerId, locale, back)], files: [] };
}

async function buildBestiaryView(guildId: string, ownerId: string, locale: Locale, notes: readonly string[]): Promise<PanelView> {
  const container = screen(m.arc_bestiary_title({}, { locale }), notes);
  text(container, bestiaryLines(await getBestiary(guildId, ownerId), locale).join('\n'));
  return { embeds: [], container, components: [row(screenButton(ownerId, 'sea', m.arc_nav_sea({}, { locale }), ButtonStyle.Primary), screenButton(ownerId, 'top', m.arc_nav_top({}, { locale })))], files: [] };
}

export function buildRulesView(ownerId: string, locale: Locale, notes: readonly string[]): PanelView {
  const container = screen(m.arc_rules_title({}, { locale }), notes);
  const bonus = (milestone: keyof typeof MILESTONE_DOUBLOONS) => doubloonsText(MILESTONE_DOUBLOONS[milestone], locale);
  const sections = [
    m.arc_rules_goal({}, { locale }),
    m.arc_rules_move({ max: SUPPLIES_MAX, hours: SUPPLY_INTERVAL_MS / 3_600_000 }, { locale }),
    m.arc_rules_cargo({ max: CARGO_MAX }, { locale }),
    m.arc_rules_sea({}, { locale }),
    m.arc_rules_kraken({ reward: doubloonsText(KRAKEN_DOUBLOONS, locale) }, { locale }),
    m.arc_rules_foes({}, { locale }),
    m.arc_rules_encounters({}, { locale }),
    m.arc_rules_islands({ fragments: FRAGMENTS_FOR_TREASURE }, { locale }),
    m.arc_rules_together({ count: SOS_SUPPLIES, reward: doubloonsText(RIDDLE_DOUBLOONS, locale) }, { locale }),
    m.arc_rules_town({ percent: Math.round(TOWN_BONUS * 100) }, { locale }),
    m.arc_rules_whale({}, { locale }),
    m.arc_rules_rewards({ half: bonus(50), full: bonus(100) }, { locale }),
  ];
  sections.forEach((section, index) => {
    if (index > 0) container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(SeparatorSpacingSize.Small));
    text(container, section);
  });
  return { embeds: [], container, components: [row(screenButton(ownerId, 'sea', m.arc_nav_sea({}, { locale }), ButtonStyle.Primary))], files: [] };
}

async function buildScreen(guildId: string, ownerId: string, locale: Locale, wanted: Screen, news: readonly string[] = []): Promise<PanelView> {
  const game = await loadArchipelagoGame(guildId, ownerId);
  // Le bonus commun se verse en chargeant la partie : quel que soit l'écran ouvert, il s'y annonce.
  const notes = [...bonusNotes(game, locale), ...news];
  if (wanted === 'top') return buildLeaderboardView(guildId, ownerId, locale, game, notes);
  if (wanted === 'beasts') return buildBestiaryView(guildId, ownerId, locale, notes);
  if (wanted === 'rules') return buildRulesView(ownerId, locale, notes);
  if (game.sailor.encounter) return await buildEncounterView(ownerId, locale, game, game.sailor.encounter, notes);
  if (wanted === 'ship') return await buildShipView(ownerId, locale, game, notes);
  if (wanted === 'decor') return await buildDecorView(ownerId, locale, game, notes);
  if (wanted === 'riddle') return buildRiddleView(guildId, ownerId, locale, game, notes);
  const island = wanted === 'isle' ? islandAt(game.sea, game.sailor.position) : null;
  return island
    ? buildIslandView(guildId, ownerId, locale, game, island, notes)
    : buildSeaView(guildId, ownerId, locale, game, notes);
}

async function journalNotes(guildId: string, journal: Journal, locale: Locale): Promise<string[]> {
  const names = await sailorNames(guildId, [...new Set([...journal.krakenHits, ...journal.raiders, ...journal.islands])]);
  return journalLines(journal, (userId) => names.get(userId) || m.arc_unknown_sailor({}, { locale }), (stage) => TOWN_LABELS[stage]({}, { locale }), locale);
}

/** L'écran d'arrivée : la mer, et ce que les autres y ont fait entre-temps. */
export async function buildArchipelagoHome(guildId: string, ownerId: string, locale: Locale): Promise<PanelView> {
  const journal = await getJournal(guildId, ownerId);
  return buildScreen(guildId, ownerId, locale, 'sea', journal ? await journalNotes(guildId, journal, locale) : []);
}

// ─────────────────────────────────────────────────────────────
// Clics
// ─────────────────────────────────────────────────────────────

/** Un bouton, une entrée du menu, ou un cap choisi dans la liste. */
type GameInteraction = ActionInteraction | StringSelectMenuInteraction;

const TOWN_NEWS: Record<number, SeaNews> = { 1: 'TOWN_1', 2: 'TOWN_2', 3: 'TOWN_3' };
const RAID_NEWS: Record<RaidNotice, SeaNews> = { RAID: 'RAID', RAID_LOST: 'RAID_LOST' };

/** Ce qui concerne tout le serveur s'annonce dans le salon réglé, sinon là où cela vient d'arriver. */
async function announceNews(interaction: GameInteraction, seaNumber: number, { milestones, outcome, sea, progress, dayKey, notices }: ArchipelagoActResult, locale: Locale): Promise<void> {
  const reached = milestones.at(-1);
  const all: SeaNews[] = [
    ...notices.map((notice) => RAID_NEWS[notice]),
    ...(outcome.raid?.repelled ? ['RAID_WON' as const] : []),
    ...(outcome.sightedKraken ? ['KRAKEN' as const] : []),
    ...(outcome.strike?.beaten ? ['BEATEN' as const] : []),
    ...(outcome.dive === 'FOUND' ? ['RIDDLE' as const] : []),
    ...(outcome.townStage === null ? [] : [TOWN_NEWS[outcome.townStage]]),
    ...(reached === undefined ? [] : [reached === 100 ? 'DONE' as const : 'HALF' as const]),
  ];
  // Le coup de grâce et le partage de la prime accompagnent la nouvelle du kraken repoussé.
  const bounty = outcome.strike?.beaten && outcome.bounty ? m.arc_announce_bounty({
    slayer: `<@${interaction.user.id}>`,
    reward: doubloonsText(KRAKEN_BOUNTY[sea.size], locale),
    count: outcome.bounty.size,
  }, { locale }) : undefined;
  const defenders = outcome.raid?.repelled && outcome.bounty ? m.arc_announce_raid_bounty({
    reward: doubloonsText(RAID_BOUNTY[sea.size], locale),
    count: outcome.bounty.size,
  }, { locale }) : undefined;
  for (const news of all) {
    await announceSea(
      interaction.client,
      { guildId: interaction.guildId!, seaNumber, seaName: sea.name, news, locale, moment: { sea, progress, dayKey }, details: news === 'BEATEN' ? bounty : news === 'RAID_WON' ? defenders : undefined },
      (card) => interaction.followUp(card),
    );
  }
}

/** Un appel se publie dans le salon, et prévient le marin quand on lui répond. */
async function publishRescue(interaction: GameInteraction, action: ArchipelagoAction, { outcome, sea }: ArchipelagoActResult, locale: Locale): Promise<void> {
  const sailor = `<@${interaction.user.id}>`;
  const message = action.kind === 'SOS' ? { content: m.arc_sos_call({ sailor, name: sea.name }, { locale }), allowedMentions: { parse: [] } }
    : outcome.rescued ? { content: m.arc_sos_answered({ sailor, castaway: `<@${outcome.rescued}>`, count: SOS_SUPPLIES }, { locale }), allowedMentions: { users: [outcome.rescued] } }
      : null;
  if (message) await interaction.followUp(message).catch(() => null);
}

const PHOTO_FILENAME = 'archipel-baleine.png';
/** La première photo du jour se montre à tout le salon, sans dire où nage la baleine. */
async function publishPhoto(interaction: GameInteraction, { outcome, sea }: ArchipelagoActResult, locale: Locale): Promise<void> {
  if (!outcome.photo?.first) return;
  const { id } = interaction.user;
  const name = (await sailorNames(interaction.guildId!, [id])).get(id) || interaction.user.displayName;
  const image = await renderPhotoImage({
    theme: sea.theme,
    caption: m.arc_photo_by({ name }, { locale }),
    card: { title: m.arc_white_whale({}, { locale }), subtitle: m.arc_sea_title({ name: sea.name }, { locale }) },
  });
  await interaction.followUp({
    content: m.arc_photo_news({ sailor: `<@${id}>` }, { locale }),
    files: image ? [{ attachment: image, name: PHOTO_FILENAME }] : [],
    allowedMentions: { parse: [] },
  }).catch(() => null);
}

/** Écran qui suit chaque action ; une action d'île reste sur l'île. */
const SCREEN_AFTER: Partial<Record<ArchipelagoAction['kind'], Screen>> = { MOVE: 'sea', COURSE: 'sea', LOOT: 'sea', FIGHT: 'sea', HUNT: 'sea', MEET: 'sea', UPGRADE: 'ship', SAIL: 'ship', PET: 'ship', DECOR: 'decor', SOS: 'sea', RESCUE: 'sea', PHOTO: 'sea', DIVE: 'riddle' };

/** Depuis une annonce, chacun ouvre sa partie, visible de lui seul : le salon des annonces reste lisible. */
async function boardFromNews(interaction: ActionInteraction, guildId: string): Promise<void> {
  const locale = await getEffectiveLocale(interaction);
  try {
    await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });
    await respond(interaction, await buildArchipelagoHome(guildId, interaction.user.id, locale));
  } catch (error) {
    await replyPanelError(interaction, error, locale);
  }
}

export async function handleArchipelagoButton(interaction: ActionInteraction): Promise<void> {
  if (interaction.customId === BOARD_ID && interaction.guildId) return boardFromNews(interaction, interaction.guildId);
  return follow(interaction, interaction.customId);
}

/** Un cap choisi : la valeur de la liste est l'identifiant de l'action. */
export async function handleArchipelagoSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  return follow(interaction, interaction.values[0] ?? '');
}

/** Ouvre l'écran ou joue l'action que désigne `id`. */
async function follow(interaction: GameInteraction, id: string): Promise<void> {
  const route = parseArchipelagoRoute(id);
  if (!route || !interaction.guildId) return;
  const { guildId } = interaction;
  const { ownerId } = route;
  const locale = await getEffectiveLocale(interaction);
  if (interaction.user.id !== ownerId) {
    await interaction.reply({ content: m.arc_not_yours({}, { locale }), flags: [MessageFlags.Ephemeral] });
    return;
  }

  try {
    await interaction.deferUpdate();
    if (route.kind === 'screen') {
      await respond(interaction, await buildScreen(guildId, ownerId, locale, route.screen));
      return;
    }

    const after = SCREEN_AFTER[route.action.kind] ?? 'isle';
    try {
      const result = await actArchipelago(guildId, ownerId, route, route.action);
      await respond(interaction, await buildScreen(guildId, ownerId, locale, after, outcomeLines(route.action, result.outcome, result, locale)));
      await announceNews(interaction, route.seaNumber, result, locale);
      await publishRescue(interaction, route.action, result, locale);
      await publishPhoto(interaction, result, locale);
      // L'entonnoir des objectifs isole ses incidents : une quête en panne ne fait pas échouer le geste.
      for (const [objective, amount] of questProgressOf(result.outcome)) await trackRpgObjective(interaction.client, guildId, ownerId, objective, amount);
    } catch (error) {
      const note = error instanceof ArchipelagoRefused ? REFUSAL_LABELS[error.code]({}, { locale })
        : error instanceof ArchipelagoStale ? m.arc_stale({}, { locale }) : null;
      if (note === null) throw error;
      await respond(interaction, await buildScreen(guildId, ownerId, locale, after, [note]));
    }
  } catch (error) {
    await replyPanelError(interaction, error, locale);
  }
}
