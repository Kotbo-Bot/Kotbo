/**
 * Ce qui rôde dans L'Archipel : des corsaires sur toutes les mers, et un monstre propre à
 * chaque ambiance. Comme la baleine blanche, leur case se déduit de la graine et du moment :
 * rien ne s'enregistre, et tout le serveur les voit au même endroit. Les règles du combat sont
 * dans `archipelagoEngine`.
 */

import type { ArchipelagoFoeKind } from '@kotbo/shared';
import { hexDistance, quietWaters, roamingCell, type Sea, type SeaSize, type SeaTheme } from './archipelagoMap.js';

export type FoeKind = ArchipelagoFoeKind;
/** `id` : le même d'un jour à l'autre, pour savoir qui l'a déjà vaincu aujourd'hui. */
export type Foe = { id: string; kind: FoeKind; cell: string };

export const CORSAIR_COUNT: Record<SeaSize, number> = { SMALL: 1, MEDIUM: 2, LARGE: 3 };
/** Une mer ensoleillée ne change aucune règle : elle n'a pas de monstre. */
export const THEME_FOE: Record<SeaTheme, FoeKind | null> = { SUNNY: null, ICE: 'ICE_GIANT', MIST: 'GHOST_SHIP', CORAL: 'GIANT_CRAB', FIRE: 'LAVA_SERPENT' };
/** Le crabe géant ne tient pas en place : il change de case quatre fois par jour. */
export const CRAB_SHIFT_MS = 6 * 60 * 60 * 1000;
/** Dans la brume, le vaisseau fantôme ne se voit qu'à cette distance. */
export const GHOST_SIGHT = 2;
/** Le départ reste un port tranquille. */
const FOE_DISTANCE = 4;
const CORSAIR_SALT = 0x636f7273;
const MONSTER_SALT = 0x6d6f6e73;

const watersCache = new WeakMap<Sea, readonly string[]>();

function huntingGrounds(sea: Sea): readonly string[] {
  const known = watersCache.get(sea);
  if (known) return known;
  const waters = quietWaters(sea).filter((key) => hexDistance(sea.start, key) >= FOE_DISTANCE);
  watersCache.set(sea, waters);
  return waters;
}

/** Les corsaires, puis le monstre, là où ils sont à cet instant. */
export function foesOf(sea: Sea, dayKey: string, now: number): Foe[] {
  const grounds = huntingGrounds(sea);
  const foes = Array.from({ length: CORSAIR_COUNT[sea.size] }, (_, index): Foe => ({
    id: `CORSAIR:${index}`,
    kind: 'CORSAIR',
    cell: roamingCell(sea, CORSAIR_SALT + index, dayKey, grounds),
  }));
  const monster = THEME_FOE[sea.theme];
  if (monster) {
    const when = monster === 'GIANT_CRAB' ? `${Math.floor(now / CRAB_SHIFT_MS)}` : dayKey;
    foes.push({ id: `${monster}:0`, kind: monster, cell: roamingCell(sea, MONSTER_SALT, when, grounds) });
  }
  return foes;
}

/** Visible depuis `position` : jamais sous les nuages, et le vaisseau fantôme seulement de près. */
export function foeSeen(foe: Foe, discovered: ReadonlySet<string>, position: string): boolean {
  return discovered.has(foe.cell) && (foe.kind !== 'GHOST_SHIP' || hexDistance(position, foe.cell) <= GHOST_SIGHT);
}
