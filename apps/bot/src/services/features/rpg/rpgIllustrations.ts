/**
 * Réunit ce qu'il faut pour illustrer un écran : la tenue du joueur, le dessin d'un boss,
 * l'objet tombé.
 *
 * Tout ici est en LECTURE SEULE et ne lève jamais : une page est un décor, et aucun combat
 * ne doit échouer parce que son image manque.
 */
import { creatureArtwork, guessCreatureArtwork, type RpgArtwork } from '@kotbo/shared';
import * as m from '../../../lib/paraglide/messages.js';
import prisma from '../../../utils/db.js';
import type { BotLocale } from '../../../utils/i18n.js';
import { logger } from '../../../utils/logger.js';
import type { HeroLook } from './grimoire/creatures.js';
import { renderLevelPage, renderTrophyPage, renderWantedPage } from './grimoire/moments.js';
import { itemFigure } from './grimoire/objects.js';
import { type DungeonNode, renderDungeonHallPage, renderDungeonPage } from './grimoire/places.js';
import { renderFightPage } from './grimoire/pages.js';
import { fishRarityLabel } from './rpgFishCatalog.js';
import type { DungeonFloor, DungeonFloorResult, DungeonHallEntry, DungeonRunState, DungeonSettlement } from './rpgDungeonService.js';

/** Lecture de décor : un échec se journalise et laisse la page se dessiner sans. */
async function decor<T>(read: Promise<T>, fallback: T): Promise<T> {
  return read.catch((err: unknown) => {
    logger.warn('RpgIllustrations', 'Lecture pour une page du livre en échec :', err);
    return fallback;
  });
}

type Wearer = { className: string | null; weaponId: string | null; armorId: string | null };
const BARE: Wearer = { className: null, weaponId: null, armorId: null };

/** Tenue d'un joueur : sa classe, et la rareté de l'arme et de l'armure portées. */
export async function heroLook({ className, weaponId, armorId }: Wearer): Promise<HeroLook> {
  const ids = [weaponId, armorId].filter((id): id is string => id !== null);
  const worn = ids.length > 0
    ? await decor(prisma.rpgItem.findMany({ where: { id: { in: ids } }, select: { id: true, rarity: true } }), [])
    : [];
  const rarityOf = (id: string | null) => worn.find((item) => item.id === id)?.rarity ?? null;
  return { classId: className, weapon: rarityOf(weaponId), armor: rarityOf(armorId) };
}

/** Tenue d'un membre désigné par son identifiant, comme l'adversaire d'un duel. */
export async function memberLook(guildId: string, userId: string): Promise<HeroLook> {
  const profile = await decor(prisma.rpgProfile.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { className: true, weaponId: true, armorId: true },
  }), null);
  return heroLook(profile ?? BARE);
}

/** Dessin du boss de raid. Le raid recopie son nom à l'ouverture, pas son dessin : il se lit sur la fiche. */
export async function raidBossArtwork(raid: { bossId: string | null; bossName: string }): Promise<RpgArtwork> {
  const boss = raid.bossId
    ? await decor(prisma.rpgRaidBoss.findUnique({ where: { id: raid.bossId }, select: { artwork: true } }), null)
    : null;
  return creatureArtwork({ name: raid.bossName, artwork: boss?.artwork });
}

const itemByName = (guildId: string, name: string) => decor(prisma.rpgItem.findFirst({
  where: { OR: [{ guildId: null }, { guildId }], name },
  select: { name: true, type: true, rarity: true, hpRestore: true, energyRestore: true },
}), null);

/** Raretés dont la trouvaille mérite sa page. */
const PRECIOUS = ['EPIC', 'LEGENDARY'];

export type Victory = {
  guildId: string;
  hero: { name: string; look: HeroLook };
  creature: { name: string; artwork: string | null; isBoss: boolean };
  /** Première victoire du serveur sur cette créature. */
  first: boolean;
  levelUp: number | null;
  itemDropped: string | null;
};

/** Page du plus grand moment d'une victoire, ou `null` si elle n'a rien d'exceptionnel. */
export async function victoryMomentPage({ guildId, hero, creature, first, levelUp, itemDropped }: Victory, locale: BotLocale): Promise<Buffer | null> {
  if (first && creature.isBoss) {
    return renderWantedPage({ creature: { name: creature.name, artwork: creatureArtwork(creature) }, hero }, locale);
  }
  if (levelUp) return renderLevelPage({ ...hero, level: levelUp }, locale);
  const item = itemDropped ? await itemByName(guildId, itemDropped) : null;
  if (!item || !PRECIOUS.includes(item.rarity)) return null;
  return renderTrophyPage({
    heading: m.rpg_book_loot({}, { locale }),
    figure: itemFigure(item),
    name: item.name,
    rarity: item.rarity,
    note: fishRarityLabel(item.rarity, locale),
    chest: true,
  });
}

// ─────────────────────────────────────────────────────────────
// Donjons
// ─────────────────────────────────────────────────────────────

/** Un boss retiré du bestiaire garde sa salle : son nom suffit à lui trouver un dessin. */
const floorArtwork = ({ boss, bossName }: DungeonFloor): RpgArtwork => (boss ? creatureArtwork(boss) : guessCreatureArtwork(bossName));

export const dungeonRunPage = ({ dungeon, floors, run }: DungeonRunState, look: HeroLook, locale: BotLocale): Promise<Buffer | null> =>
  renderDungeonPage({
    name: dungeon.name,
    floors: floors.map((floor): DungeonNode => ({ artwork: floorArtwork(floor), label: floor.boss?.name ?? floor.bossName })),
    cleared: run.floorsCleared,
    look,
  }, locale);

export const dungeonHallPage = (entries: DungeonHallEntry[], energy: number, locale: BotLocale): Promise<Buffer | null> =>
  renderDungeonHallPage(
    m.rpg_dungeon_hall_title({}, { locale }),
    m.rpg_dungeon_hall_energy({ energy }, { locale }),
    entries.map(({ dungeon, floors }) => {
      const master = floors.at(-1);
      return { artwork: master ? floorArtwork(master) : 'shade', label: dungeon.name };
    }),
  );

/** Fin de partie : la défaite face au boss, le niveau gagné, ou le coffre rapporté. */
export async function dungeonEndPage(
  { guildId, hero, settlement, lastFight }: {
    guildId: string;
    hero: { name: string; look: HeroLook };
    settlement: DungeonSettlement;
    lastFight: DungeonFloorResult | null;
  },
  locale: BotLocale,
): Promise<Buffer | null> {
  if (settlement.outcome === 'DEFEATED') {
    if (!lastFight) return null;
    const { boss, duel, maxHealth } = lastFight;
    return renderFightPage({
      hero: { ...hero, hp: { current: 0, max: maxHealth } },
      monster: { name: boss.name, artwork: creatureArtwork(boss), isBoss: true, hp: { current: Math.max(0, duel.monsterHp), max: boss.health } },
      turn: null,
      outcome: 'defeat',
    }, locale);
  }
  if (settlement.levelUp) return renderLevelPage({ ...hero, level: settlement.levelUp }, locale);
  const best = settlement.items.find((entry) => entry.granted);
  const item = best ? await itemByName(guildId, best.itemName) : null;
  return renderTrophyPage({
    heading: m.rpg_book_chest({}, { locale }),
    figure: item ? itemFigure(item) : 'item-pouch',
    name: item?.name ?? settlement.dungeon.name,
    rarity: item?.rarity ?? 'COMMON',
    note: m.rpg_book_floor({ floor: settlement.floorsCleared, total: settlement.totalFloors }, { locale }),
    chest: true,
  });
}
