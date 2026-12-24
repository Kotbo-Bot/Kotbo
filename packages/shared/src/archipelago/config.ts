/** Réglages de L'Archipel, partagés entre le bot (validation de l'API) et le dashboard. */
import type { Pet, WornDecors } from './sprites.js';

export const ARCHIPELAGO_SEA_SIZES = ['SMALL', 'MEDIUM', 'LARGE'] as const;
export type ArchipelagoSeaSize = (typeof ARCHIPELAGO_SEA_SIZES)[number];

/** Ambiances de mer. Chacune change les couleurs et une seule règle ; `SUNNY` n'en change aucune. */
export const ARCHIPELAGO_SEA_THEMES = ['SUNNY', 'ICE', 'MIST', 'CORAL', 'FIRE'] as const;
export type ArchipelagoSeaTheme = (typeof ARCHIPELAGO_SEA_THEMES)[number];

/** Ce qui rôde en mer et change de case avec le temps : les corsaires partout, un monstre par ambiance. */
export const ARCHIPELAGO_FOE_KINDS = ['CORSAIR', 'GHOST_SHIP', 'LAVA_SERPENT', 'ICE_GIANT', 'GIANT_CRAB'] as const;
export type ArchipelagoFoeKind = (typeof ARCHIPELAGO_FOE_KINDS)[number];

export interface ArchipelagoSettings {
  /** Taille des prochaines mers : celle en cours garde la sienne. */
  seaSize: ArchipelagoSeaSize;
  /** Salon des paliers d'exploration. `null` : le salon où l'on joue. */
  announceChannelId: string | null;
}

export const DEFAULT_ARCHIPELAGO_SETTINGS: ArchipelagoSettings = { seaSize: 'SMALL', announceChannelId: null };

const SNOWFLAKE_RE = /^\d{17,20}$/;

export const isArchipelagoSeaSize = (value: unknown): value is ArchipelagoSeaSize =>
  (ARCHIPELAGO_SEA_SIZES as readonly unknown[]).includes(value);

const isChannel = (value: unknown): value is string | null => value === null || (typeof value === 'string' && SNOWFLAKE_RE.test(value));

/** Champs envoyés par le dashboard, ou `null` si l'un d'eux est invalide ou qu'aucun n'est connu. */
export function parseArchipelagoSettingsPatch(body: unknown): Partial<ArchipelagoSettings> | null {
  if (!body || typeof body !== 'object') return null;
  const { seaSize, announceChannelId } = body as Record<string, unknown>;
  const patch: Partial<ArchipelagoSettings> = {};
  if (seaSize !== undefined) {
    if (!isArchipelagoSeaSize(seaSize)) return null;
    patch.seaSize = seaSize;
  }
  if (announceChannelId !== undefined) {
    if (!isChannel(announceChannelId)) return null;
    patch.announceChannelId = announceChannelId;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

const DAY_MS = 86_400_000;
/** En deçà, un premier jour très actif ou les cases du départ fausseraient tout. */
const ESTIMATE_FROM = { days: 1, percent: 5 } as const;

/** Jours qu'il reste au rythme tenu depuis l'ouverture, ou `null` s'il est trop tôt pour le dire. */
export function estimateSeaDaysLeft(startedAt: number, percent: number, now: number): number | null {
  const days = (now - startedAt) / DAY_MS;
  if (days < ESTIMATE_FROM.days || percent < ESTIMATE_FROM.percent || percent >= 100) return null;
  return Math.ceil((days * (100 - percent)) / percent);
}

/** Doublons qu'un admin peut donner ou retirer en une fois. */
export const ARCHIPELAGO_GRANT_MAX = 10_000;

/** Montant envoyé par le dashboard, négatif pour un retrait, ou `null` s'il est invalide. */
export function parseDoubloonGrant(body: unknown): number | null {
  const amount = (body as { amount?: unknown } | null)?.amount;
  return typeof amount === 'number' && Number.isInteger(amount) && amount !== 0 && Math.abs(amount) <= ARCHIPELAGO_GRANT_MAX ? amount : null;
}

/** Agrandissement maximal de la carte du dashboard. */
export const ARCHIPELAGO_ZOOM_MAX = 5;

/** Une part de la carte : son coin haut gauche en fraction de la carte, et combien de fois elle est agrandie. */
export type ArchipelagoChartArea = { x: number; y: number; zoom: number };

/** Lit `x,y,zoom`. `null` si c'est illisible ou si la zone sort de la carte. */
export function parseChartArea(value: string | undefined): ArchipelagoChartArea | null {
  const [x, y, zoom, ...rest] = (value ?? '').split(',').map((part) => (part.trim() === '' ? Number.NaN : Number(part)));
  if (rest.length > 0 || ![x, y, zoom].every(Number.isFinite)) return null;
  // Un arrondi au bord ne doit pas faire refuser une vue calée contre lui.
  const inside = (start: number) => start >= 0 && start <= 1 - 1 / zoom + 1e-6;
  return zoom >= 1 && zoom <= ARCHIPELAGO_ZOOM_MAX && inside(x) && inside(y) ? { x, y, zoom } : null;
}

type ChartPoint = { x: number; y: number };

/** Ce qui bouge ou s'écrit par-dessus le fond de la carte, en fractions de sa largeur et de sa hauteur. */
export interface ArchipelagoLife {
  /** Change quand le fond est à redessiner. */
  revision: string;
  /** Largeur du fond divisée par sa hauteur. */
  ratio: number;
  /** Largeur d'une case, en fraction de la largeur de la carte. */
  cell: number;
  islands: (ChartPoint & { name: string })[];
  /** `more` : bateaux de plus sur la même case, `null` pour ceux que l'étiquette du premier compte déjà. */
  boats: (ChartPoint & { userId: string; name: string; colors: readonly [string, string]; pet: Pet | null; decor: WornDecors; more: number | null })[];
  krakens: (ChartPoint & { left: number; total: number })[];
  /** Corsaires et monstre du jour, sur les cases découvertes. Le vaisseau fantôme ne se voit que de près : jamais ici. */
  foes: (ChartPoint & { kind: ArchipelagoFoeKind })[];
  /** La baleine blanche du jour, `null` tant que sa case est cachée. */
  whale: ChartPoint | null;
  storms: ChartPoint[];
  /** Lanternes des phares allumés. */
  beacons: ChartPoint[];
}
