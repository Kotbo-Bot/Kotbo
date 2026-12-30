/**
 * Parties de L'Archipel : lecture et enregistrement. Les règles sont dans `archipelagoEngine`.
 *
 * La mer est commune à tout le serveur. Chaque action verrouille sa ligne, relit l'exploration
 * puis l'écrit : deux marins au même endroit au même instant ne prennent pas la même épave, et
 * un palier ne tombe qu'une fois.
 */

import type { ArchipelagoSailor, Prisma } from '@prisma/client';
import { estimateSeaDaysLeft } from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { SeededRng } from '../../../utils/seededRng.js';
import { resolveGuildTimezone } from '../../../utils/timezone.js';
import { upsertRetryingRace } from '../../../utils/upsertRetry.js';
import { towerDayKey } from '../rpg/rpgTowerPolicy.js';
import {
  ArchipelagoRefused,
  ENCOUNTER_KINDS,
  MILESTONE_DOUBLOONS,
  SOS_COOLDOWN_MS,
  createProgress,
  createSailor,
  explorationPercent,
  krakens,
  applyOutcome,
  beastsOf,
  milestonesCrossed,
  nextTownStep,
  raidLost,
  resolveAction,
  siegeOf,
  supplyCastaway,
  townStage,
  type ArchipelagoAction,
  type ArchipelagoContext,
  type ArchipelagoOutcome,
  type CargoItem,
  type ContractLog,
  type Sailor,
  type SeaProgress,
} from './archipelagoEngine.js';
import { bestiaryGain, type Bestiary } from './archipelagoBestiary.js';
import type { Journal } from './archipelagoJournal.js';
import { getArchipelagoSettings } from './archipelagoSettings.js';
import { SEA_RADIUS, SEA_RULES, generateSea, nextTheme, type Sea, type SeaSize, type SeaTheme } from './archipelagoMap.js';
import { NEW_SHIP, type Pet, type Ship, type WornDecors } from './archipelagoShip.js';

export const ARCHIPELAGO_MODULE = 'archipelago';

/** Bouton d'un écran dépassé : la partie a avancé depuis, ou la mer a changé. */
export class ArchipelagoStale extends Error {
  constructor() {
    super('stale');
    this.name = 'ArchipelagoStale';
  }
}

export type ArchipelagoGame = {
  seaNumber: number;
  version: number;
  sea: Sea;
  progress: SeaProgress;
  percent: number;
  sailor: Sailor;
  context: ArchipelagoContext;
  /** Doublons des bonus communs versés à l'ouverture. */
  bonus: number;
};

const seaInclude = {
  discoveries: { select: { islandId: true, userId: true } },
  krakenHits: { select: { kraken: true, userId: true, createdAt: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  raidHits: { select: { day: true, userId: true } },
  /** Les seuls marins que la mer commune regarde : qui appelle à l'aide, et qui a trouvé le trésor. */
  sailors: {
    where: { OR: [{ sosOpen: true }, { riddleFound: true }] },
    select: { userId: true, position: true, sosAt: true, sosOpen: true, riddleFound: true },
  },
} as const satisfies Prisma.ArchipelagoSeaInclude;
type SeaRow = Prisma.ArchipelagoSeaGetPayload<{ include: typeof seaInclude }>;

/** Marins affichés sur la carte : ceux qui ont navigué récemment. */
const CREW_ACTIVE_MS = 7 * 24 * 60 * 60 * 1000;
const CREW_MAX = 60;
const LEADERBOARD_SIZE = 10;

/** La carte se déduit de la graine ; la recalculer à chaque clic coûterait plus que la garder. */
const SEAS_CACHED = 24;
const seaCache = new Map<string, Sea>();

function chartOf({ seed, size, theme }: { seed: number; size: string; theme: string }): Sea {
  const knownSize: SeaSize = size in SEA_RADIUS ? (size as SeaSize) : 'SMALL';
  const knownTheme: SeaTheme = theme in SEA_RULES ? (theme as SeaTheme) : 'SUNNY';
  const key = `${knownSize}:${knownTheme}:${seed}`;
  const chart = seaCache.get(key) ?? generateSea(seed, knownSize, knownTheme);
  seaCache.delete(key);
  seaCache.set(key, chart);
  if (seaCache.size > SEAS_CACHED) seaCache.delete(seaCache.keys().next().value!);
  return chart;
}

const randomSeed = () => Math.floor(Math.random() * 0x7fffffff);

/** `exceptUserId` : le marin qui joue, qui ne peut pas se secourir lui-même. */
function readProgress(row: SeaRow, exceptUserId?: string): SeaProgress {
  const calls = row.sailors.filter(({ userId, sosAt, sosOpen }) => sosOpen && userId !== exceptUserId && sosAt !== null && Date.now() - sosAt.getTime() < SOS_COOLDOWN_MS);
  return {
    discovered: new Set(row.discovered),
    founders: new Map(row.discoveries.map((entry) => [entry.islandId, entry.userId])),
    lit: new Set(row.lit),
    looted: new Set(row.looted),
    krakenHits: row.krakenHits.map(({ kraken, userId, createdAt }) => ({ kraken, by: userId, at: createdAt.getTime() })),
    castaways: new Map(calls.map(({ userId, position }) => [userId, position])),
    riddleBy: row.sailors.find(({ riddleFound }) => riddleFound)?.userId ?? null,
    townGifts: row.townGifts,
    whalePhotoDay: row.whalePhotoDay,
    raidHits: row.raidHits.map(({ day, userId }) => ({ day, by: userId })),
    pillagedOn: row.pillagedOn,
  };
}

/** Un bateau enregistré avant l'ajout d'une amélioration la reçoit au niveau zéro. */
const readShip = (value: Prisma.JsonValue): Ship => ({ ...NEW_SHIP, ...(value as Partial<Ship>) });

/** Un marin d'avant les primes n'en a rempli aucune. */
const readContracts = (value: Prisma.JsonValue): ContractLog => ({ day: '', counts: {}, paid: [], ...(value as Partial<ContractLog>) });

function readSailor(row: ArchipelagoSailor, doubloons: number, bestiary: Bestiary): Sailor {
  return {
    position: row.position,
    supplies: row.supplies,
    suppliesAt: row.suppliesAt.getTime(),
    cargo: row.cargo as CargoItem[],
    fragments: row.fragments,
    renown: row.renown,
    doubloons,
    visits: row.visits as Record<number, string>,
    ship: readShip(row.ship),
    encounter: ENCOUNTER_KINDS.find((kind) => kind === row.encounter) ?? null,
    sosAt: row.sosAt?.getTime() ?? null,
    sosOpen: row.sosOpen,
    photoDay: row.photoDay,
    hunts: row.hunts as Record<string, string>,
    contracts: readContracts(row.contracts),
    bestiary,
  };
}

const dayKeyAt = async (guildId: string, date: Date): Promise<string> => towerDayKey(date, await resolveGuildTimezone(guildId));

/** La veille d'un jour « 2026-12-22 ». Midi : aucun changement d'heure ne fait sauter un jour. */
const dayBefore = (dayKey: string): string => new Date(Date.parse(`${dayKey}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

async function buildContext(guildId: string, sailorId: string): Promise<ArchipelagoContext> {
  const now = new Date();
  return { now: now.getTime(), dayKey: await dayKeyAt(guildId, now), rng: new SeededRng(randomSeed()), sailorId };
}

type Db = Pick<Prisma.TransactionClient, 'archipelagoPurse' | 'archipelagoBestiary'>;

async function readPurse(db: Db, guildId: string, userId: string): Promise<number> {
  const purse = await db.archipelagoPurse.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { doubloons: true } });
  return purse?.doubloons ?? 0;
}

async function readBestiary(db: Db, guildId: string, userId: string): Promise<Bestiary> {
  const row = await db.archipelagoBestiary.findUnique({ where: { guildId_userId: { guildId, userId } }, select: { kills: true } });
  return (row?.kills ?? {}) as Bestiary;
}

async function writeBestiary(db: Db, guildId: string, userId: string, kills: Bestiary): Promise<void> {
  await db.archipelagoBestiary.upsert({ where: { guildId_userId: { guildId, userId } }, create: { guildId, userId, kills }, update: { kills } });
}

/** Toujours relatif : un bonus commun et une vente peuvent tomber au même instant. */
async function changePurse(db: Db, guildId: string, userId: string, amount: number): Promise<void> {
  if (amount < 0) {
    const paid = await db.archipelagoPurse.updateMany({ where: { guildId, userId, doubloons: { gte: -amount } }, data: { doubloons: { decrement: -amount } } });
    if (paid.count === 0) throw new ArchipelagoRefused('TOO_POOR');
  } else if (amount > 0) {
    await db.archipelagoPurse.upsert({
      where: { guildId_userId: { guildId, userId } },
      create: { guildId, userId, doubloons: amount },
      update: { doubloons: { increment: amount } },
    });
  }
}

/** La mer en cours, ou la suivante quand la dernière est terminée. */
async function openSea(guildId: string): Promise<SeaRow> {
  return upsertRetryingRace(async () => {
    const last = await prisma.archipelagoSea.findFirst({ where: { guildId }, orderBy: { number: 'desc' }, include: seaInclude });
    if (last && !last.completedAt) return last;
    const { seaSize: size } = await getArchipelagoSettings(guildId);
    const seed = randomSeed();
    const theme = nextTheme(last ? chartOf(last).theme : null, new SeededRng(randomSeed()));
    return prisma.archipelagoSea.create({
      data: { guildId, number: (last?.number ?? 0) + 1, seed, size, theme, discovered: [...createProgress(chartOf({ seed, size, theme })).discovered] },
      include: seaInclude,
    });
  });
}

/** Le marin dans cette mer. Nouveau venu d'une mer finie, il garde sa cale, ses fragments et son bateau. */
async function boardSailor(sea: SeaRow, userId: string): Promise<ArchipelagoSailor> {
  const where = { seaId_userId: { seaId: sea.id, userId } };
  const known = await prisma.archipelagoSailor.findUnique({ where });
  if (known) return known;
  const fresh = createSailor(chartOf(sea), Date.now());
  const previous = await prisma.archipelagoSailor.findFirst({
    where: { guildId: sea.guildId, userId, seaId: { not: sea.id } },
    orderBy: { sea: { number: 'desc' } },
  });
  return upsertRetryingRace(() => prisma.archipelagoSailor.upsert({
    where,
    update: {},
    create: {
      seaId: sea.id,
      guildId: sea.guildId,
      userId,
      position: fresh.position,
      supplies: fresh.supplies,
      suppliesAt: new Date(fresh.suppliesAt),
      cargo: previous?.cargo ?? [],
      fragments: previous?.fragments ?? 0,
      ship: readShip(previous?.ship ?? {}),
      // Un palier déjà franchi à l'embarquement a récompensé ceux qui l'ont fait.
      bonusPaid: sea.milestone,
    },
  }));
}

/**
 * Verse les bonus communs dus au joueur, mers finies comprises. Ils se touchent au retour en
 * mer : rien n'est perdu si le bot s'arrête, et rien n'est versé à qui n'a pas exploré.
 */
async function collectBonuses(guildId: string, userId: string): Promise<number> {
  const rows = await prisma.archipelagoSailor.findMany({
    where: { guildId, userId, renown: { gt: 0 }, bonusPaid: { lt: 100 } },
    select: { id: true, bonusPaid: true, sea: { select: { milestone: true } } },
  });
  let total = 0;
  for (const row of rows) {
    const bonus = milestonesCrossed(row.bonusPaid, row.sea.milestone).reduce((sum, milestone) => sum + MILESTONE_DOUBLOONS[milestone], 0);
    if (bonus === 0) continue;
    total += await prisma.$transaction(async (tx) => {
      const claimed = await tx.archipelagoSailor.updateMany({ where: { id: row.id, bonusPaid: row.bonusPaid }, data: { bonusPaid: row.sea.milestone } });
      if (claimed.count === 0) return 0;
      await changePurse(tx, guildId, userId, bonus);
      return bonus;
    });
  }
  return total;
}

export async function loadArchipelagoGame(guildId: string, userId: string): Promise<ArchipelagoGame> {
  const bonus = await collectBonuses(guildId, userId);
  const row = await openSea(guildId);
  const sailor = await boardSailor(row, userId);
  const sea = chartOf(row);
  const progress = readProgress(row, userId);
  return {
    seaNumber: row.number,
    version: sailor.version,
    sea,
    progress,
    percent: explorationPercent(sea, progress),
    sailor: readSailor(sailor, await readPurse(prisma, guildId, userId), await readBestiary(prisma, guildId, userId)),
    context: await buildContext(guildId, userId),
    bonus,
  };
}

/** La mer est verrouillée par l'appelant : le marin secouru ne peut pas jouer au même instant. */
async function deliverSupplies(tx: Prisma.TransactionClient, seaId: string, userId: string, now: number): Promise<void> {
  const row = await tx.archipelagoSailor.findUniqueOrThrow({ where: { seaId_userId: { seaId, userId } } });
  const { supplies, suppliesAt, sosOpen } = supplyCastaway(readSailor(row, 0, {}), now);
  await tx.archipelagoSailor.update({ where: { id: row.id }, data: { supplies, suppliesAt: new Date(suppliesAt), sosOpen } });
}

/** `RAID` : un siège commence, `RAID_LOST` : celui de la veille n'a pas été levé. */
export type RaidNotice = 'RAID' | 'RAID_LOST';
/** Une mer telle qu'elle est un jour donné : de quoi la dessiner. */
export type SeaMoment = { sea: Sea; progress: SeaProgress; dayKey: string };
export type ArchipelagoActResult = SeaMoment & { outcome: ArchipelagoOutcome; milestones: number[]; notices: RaidNotice[] };

/**
 * Le premier geste du jour sur la mer annonce le siège du jour, et pille la ville si celui de la
 * veille n'a pas été levé. La mer est verrouillée : un seul marin le fait.
 */
async function openDay(tx: Prisma.TransactionClient, row: SeaRow, sea: Sea, progress: SeaProgress, dayKey: string): Promise<RaidNotice[]> {
  if (row.raidNotice === dayKey) return [];
  const eve = dayBefore(dayKey);
  // Une mer ouverte aujourd'hui n'a pas eu de veille.
  const pillaged = (await dayKeyAt(row.guildId, row.startedAt)) <= eve && raidLost(sea, progress, eve);
  if (pillaged) progress.pillagedOn = dayKey;
  await tx.archipelagoSea.update({ where: { id: row.id }, data: { raidNotice: dayKey, ...(pillaged ? { pillagedOn: dayKey } : {}) } });
  return [...(pillaged ? ['RAID_LOST' as const] : []), ...(siegeOf(sea, progress, dayKey) ? ['RAID' as const] : [])];
}

/** Ceux qui ont aidé à repousser un kraken l'inscrivent à leur bestiaire, et touchent leur part et leur page. */
async function rewardCrew(tx: Prisma.TransactionClient, guildId: string, userId: string, outcome: ArchipelagoOutcome): Promise<void> {
  for (const [sailorId, share] of outcome.bounty ?? []) {
    if (sailorId === userId) continue;
    let doubloons = share;
    if (outcome.strike?.beaten) {
      const gain = bestiaryGain(await readBestiary(tx, guildId, sailorId), ['KRAKEN']);
      await writeBestiary(tx, guildId, sailorId, gain.after);
      doubloons += gain.doubloons;
    }
    await changePurse(tx, guildId, sailorId, doubloons);
  }
}

export async function actArchipelago(
  guildId: string,
  userId: string,
  expected: { seaNumber: number; version: number },
  action: ArchipelagoAction,
): Promise<ArchipelagoActResult> {
  const [context, target] = await Promise.all([
    buildContext(guildId, userId),
    prisma.archipelagoSea.findFirst({ where: { guildId, number: expected.seaNumber }, select: { id: true } }),
  ]);
  if (!target) throw new ArchipelagoStale();

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "archipelago_seas" WHERE "id" = ${target.id} FOR UPDATE`;
    const [row, sailorRow] = [
      await tx.archipelagoSea.findUniqueOrThrow({ where: { id: target.id }, include: seaInclude }),
      await tx.archipelagoSailor.findUnique({ where: { seaId_userId: { seaId: target.id, userId } } }),
    ];
    if (row.completedAt || !sailorRow || sailorRow.version !== expected.version) throw new ArchipelagoStale();

    const sea = chartOf(row);
    const progress = readProgress(row, userId);
    const notices = await openDay(tx, row, sea, progress, context.dayKey);
    const before = readSailor(sailorRow, await readPurse(tx, guildId, userId), await readBestiary(tx, guildId, userId));
    const { sailor, outcome } = resolveAction(sea, progress, before, action, context);
    applyOutcome(progress, userId, outcome);
    const milestones = milestonesCrossed(row.milestone, explorationPercent(sea, progress));

    await tx.archipelagoSailor.update({
      where: { id: sailorRow.id },
      data: {
        position: sailor.position,
        supplies: sailor.supplies,
        suppliesAt: new Date(sailor.suppliesAt),
        cargo: sailor.cargo,
        fragments: sailor.fragments,
        renown: sailor.renown,
        visits: sailor.visits,
        ship: sailor.ship,
        encounter: sailor.encounter,
        sosAt: sailor.sosAt === null ? null : new Date(sailor.sosAt),
        sosOpen: sailor.sosOpen,
        photoDay: sailor.photoDay,
        hunts: sailor.hunts,
        contracts: sailor.contracts,
        riddleFound: progress.riddleBy === userId,
        version: { increment: 1 },
        lastActionAt: new Date(context.now),
      },
    });
    if (outcome.revealed.length > 0 || outcome.litIsland !== null || outcome.lootedCell !== null || outcome.krakenHits.length > 0 || outcome.gifts > 0 || outcome.photo?.first) {
      await tx.archipelagoSea.update({
        where: { id: row.id },
        data: {
          discovered: { push: outcome.revealed },
          lit: { push: outcome.litIsland === null ? [] : [outcome.litIsland] },
          looted: { push: outcome.lootedCell === null ? [] : [outcome.lootedCell] },
          townGifts: progress.townGifts,
          ...(outcome.townStage === null ? {} : { townGrownAt: new Date(context.now) }),
          whalePhotoDay: progress.whalePhotoDay,
          milestone: milestones.at(-1) ?? row.milestone,
          completedAt: milestones.includes(100) ? new Date(context.now) : null,
        },
      });
    }
    if (outcome.foundIslands.length > 0) {
      await tx.archipelagoDiscovery.createMany({ data: outcome.foundIslands.map((islandId) => ({ seaId: row.id, islandId, userId })) });
    }
    if (outcome.krakenHits.length > 0) {
      await tx.archipelagoKrakenHit.createMany({ data: outcome.krakenHits.map(({ kraken, by, at }) => ({ seaId: row.id, kraken, userId: by, createdAt: new Date(at) })) });
    }
    if (outcome.raidHits.length > 0) {
      await tx.archipelagoRaidHit.createMany({ data: outcome.raidHits.map(({ day, by }) => ({ seaId: row.id, day, userId: by })) });
    }
    if (beastsOf(outcome).length > 0) await writeBestiary(tx, guildId, userId, sailor.bestiary);
    if (outcome.rescued !== null) await deliverSupplies(tx, row.id, outcome.rescued, context.now);
    // La part et la page du joueur sont déjà dans ses doublons ; les autres reçoivent les leurs ici.
    await rewardCrew(tx, guildId, userId, outcome);
    await changePurse(tx, guildId, userId, outcome.doubloons);
    return { outcome, milestones, sea, progress, dayKey: context.dayKey, notices };
  });
}

export type SeaOverview = {
  number: number;
  name: string;
  size: SeaSize;
  theme: SeaTheme;
  startedAt: Date;
  completedAt: Date | null;
  percent: number;
  /** Jours restants au rythme actuel, `null` s'il est trop tôt ou si la mer est finie. */
  daysLeft: number | null;
  islands: { found: number; total: number };
  lighthouses: { lit: number; total: number };
  sailors: number;
  krakens: { beaten: number; total: number };
  /** Étape de la ville, de 0 à 3. `next` : dons à réunir pour la suivante, `null` au grand port. */
  town: { stage: number; gifts: number; next: number | null };
};

/** Le bestiaire d'un membre, toutes mers confondues. */
export function getBestiary(guildId: string, userId: string): Promise<Bestiary> {
  return readBestiary(prisma, guildId, userId);
}

/** Ce que les autres ont fait depuis le dernier geste du membre. `null` s'il embarque pour la première fois dans cette mer. */
export async function getJournal(guildId: string, userId: string): Promise<Journal | null> {
  const sailor = await prisma.archipelagoSailor.findFirst({
    where: { guildId, userId, sea: { completedAt: null } },
    select: { lastActionAt: true, sea: { select: { id: true, seed: true, size: true, theme: true, townGifts: true, townGrownAt: true } } },
  });
  if (!sailor) return null;
  const { lastActionAt: since, sea } = sailor;
  // Les coups d'avant leur attribution n'ont pas d'auteur.
  const where = { seaId: sea.id, userId: { notIn: [userId, ''] }, createdAt: { gt: since } };
  const select = { userId: true } as const;
  const [islands, krakenHits, raiders] = await Promise.all([
    prisma.archipelagoDiscovery.findMany({ where, select }),
    prisma.archipelagoKrakenHit.findMany({ where, select }),
    prisma.archipelagoRaidHit.findMany({ where, select }),
  ]);
  const authors = (rows: readonly { userId: string }[]) => rows.map((row) => row.userId);
  return {
    townStage: sea.townGrownAt && sea.townGrownAt > since ? townStage(chartOf(sea), sea) : null,
    krakenHits: authors(krakenHits),
    raiders: authors(raiders),
    islands: authors(islands),
  };
}

/** Dernière mer du serveur, vue du dashboard. La consulter n'en ouvre pas une nouvelle. */
export async function getSeaOverview(guildId: string): Promise<SeaOverview | null> {
  const row = await prisma.archipelagoSea.findFirst({
    where: { guildId },
    orderBy: { number: 'desc' },
    include: { ...seaInclude, _count: { select: { sailors: true } } },
  });
  if (!row) return null;
  const sea = chartOf(row);
  const progress = readProgress(row);
  const percent = explorationPercent(sea, progress);
  return {
    number: row.number,
    name: sea.name,
    size: sea.size,
    theme: sea.theme,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    percent,
    daysLeft: row.completedAt ? null : estimateSeaDaysLeft(row.startedAt.getTime(), percent, Date.now()),
    islands: { found: row.discoveries.length, total: sea.islands.length },
    lighthouses: { lit: row.lit.length, total: sea.islands.filter((island) => island.type === 'LIGHTHOUSE').length },
    sailors: row._count.sailors,
    krakens: { beaten: krakens(sea, progress).filter(({ left }) => left === 0).length, total: sea.lairs.length },
    town: { stage: townStage(sea, progress), gifts: progress.townGifts, next: nextTownStep(sea, progress) },
  };
}

/** Ce qu'il faut pour dessiner la dernière mer du serveur en entier, telle qu'elle est aujourd'hui. */
export async function getSeaChart(guildId: string): Promise<{ sea: Sea; progress: SeaProgress; crew: CrewMate[]; dayKey: string } | null> {
  const row = await prisma.archipelagoSea.findFirst({ where: { guildId }, orderBy: { number: 'desc' }, include: seaInclude });
  if (!row) return null;
  return { sea: chartOf(row), progress: readProgress(row), crew: await listCrew(guildId, row.number), dayKey: await dayKeyAt(guildId, new Date()) };
}

/** Une mer terminée, avec son bilan. */
export async function getEndedSea(guildId: string, number: number) {
  const row = await prisma.archipelagoSea.findFirst({ where: { guildId, number }, include: { ...seaInclude, _count: { select: { sailors: true } } } });
  if (!row?.completedAt) return null;
  const sea = chartOf(row);
  const progress = readProgress(row);
  return { sea, progress, percent: explorationPercent(sea, progress), startedAt: row.startedAt, completedAt: row.completedAt, dayKey: await dayKeyAt(guildId, row.completedAt), sailors: row._count.sailors };
}

/**
 * Referme la mer en cours avant la fin : la suivante s'ouvrira au prochain départ, à la taille
 * réglée. Le palier de 100 % n'est pas franchi, son bonus n'est donc pas versé. `false` s'il n'y
 * avait rien à refermer.
 */
export async function closeSea(guildId: string, number: number): Promise<boolean> {
  const closed = await prisma.archipelagoSea.updateMany({ where: { guildId, number, completedAt: null }, data: { completedAt: new Date() } });
  return closed.count > 0;
}

export function getDoubloons(guildId: string, userId: string): Promise<number> {
  return readPurse(prisma, guildId, userId);
}

/** Donne ou retire des doublons, et rend le nouveau solde. Un retrait s'arrête à zéro. */
export async function grantDoubloons(guildId: string, userId: string, amount: number): Promise<number> {
  if (amount > 0) await changePurse(prisma, guildId, userId, amount);
  // En une instruction : le membre peut dépenser au même instant.
  else await prisma.$executeRaw`UPDATE "archipelago_purses" SET "doubloons" = GREATEST(0, "doubloons" + ${amount}) WHERE "guildId" = ${guildId} AND "userId" = ${userId}`;
  return getDoubloons(guildId, userId);
}

/** Noms à écrire sur les images, où une mention ne se lirait pas. */
export async function sailorNames(guildId: string, userIds: readonly string[]): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const members = await prisma.memberProfile.findMany({
    where: { guildId, userId: { in: [...userIds] } },
    select: { userId: true, displayName: true, globalName: true, username: true },
  });
  return new Map(members.map((member) => [member.userId, member.displayName || member.globalName || member.username || '']));
}

type CrewMate = { userId: string; position: string; sail: number | null; pet: Pet | null; decor: WornDecors };

export async function listCrew(guildId: string, seaNumber: number, exceptUserId?: string): Promise<CrewMate[]> {
  const crew = await prisma.archipelagoSailor.findMany({
    where: { sea: { guildId, number: seaNumber }, ...(exceptUserId ? { userId: { not: exceptUserId } } : {}), lastActionAt: { gte: new Date(Date.now() - CREW_ACTIVE_MS) } },
    orderBy: { lastActionAt: 'desc' },
    take: CREW_MAX,
    select: { userId: true, position: true, ship: true },
  });
  return crew.map(({ userId, position, ship }) => {
    const { sail, pet, decor } = readShip(ship);
    return { userId, position, sail, pet, decor };
  });
}

export async function archipelagoLeaderboard(guildId: string, seaNumber: number): Promise<{ userId: string; renown: number }[]> {
  return prisma.archipelagoSailor.findMany({
    where: { sea: { guildId, number: seaNumber }, renown: { gt: 0 } },
    orderBy: [{ renown: 'desc' }, { createdAt: 'asc' }],
    take: LEADERBOARD_SIZE,
    select: { userId: true, renown: true },
  });
}
