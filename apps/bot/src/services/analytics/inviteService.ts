import { type Client, type Guild, type Invite } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';

export type InviteStats = {
  inviterId: string;
  inviterTag: string;
  totalJoined: number;
  totalLeft: number;
  totalStayed: number;
};

type InviteRow = {
  uses: number;
  maxUses: number | null;
  expiresAt: Date | null;
  inviterId: string | null;
  inviterTag: string | null;
  isTemporary: boolean;
  isDeleted: boolean;
};

function toInviteRow(invite: Invite): InviteRow {
  return {
    uses: invite.uses ?? 0,
    maxUses: invite.maxUses ?? null,
    expiresAt: invite.expiresAt ? new Date(invite.expiresAt) : null,
    inviterId: invite.inviter?.id ?? null,
    inviterTag: invite.inviter?.tag ?? invite.inviter?.username ?? null,
    isTemporary: invite.temporary ?? false,
    isDeleted: false,
  };
}

/**
 * Provenance d'une invitation créée par un autre bot (Disboard au bump, bots de
 * partenariat...). Celles de Kotbo sont exclues : chaque fonctionnalité pose la
 * sienne via `recordBotInvite`, plus précise que le simple nom du bot.
 */
function otherBotSourceLabel(invite: Invite, selfId: string | undefined): string | null {
  const inviter = invite.inviter;
  if (!inviter?.bot || inviter.id === selfId) return null;
  return buildInviteSourceLabel('Bot', inviter.username);
}

function sameInviteRow(a: InviteRow, b: InviteRow): boolean {
  return a.uses === b.uses
    && a.maxUses === b.maxUses
    && (a.expiresAt?.getTime() ?? null) === (b.expiresAt?.getTime() ?? null)
    && a.inviterId === b.inviterId
    && a.inviterTag === b.inviterTag
    && a.isTemporary === b.isTemporary
    && a.isDeleted === b.isDeleted;
}

/** Dernière synchronisation réussie, par serveur. Un seul process bot : la mémoire suffit. */
const lastSyncAt = new Map<string, number>();

/**
 * Synchronise les invitations Discord avec la base de données.
 *
 * Seules les invitations nouvelles ou modifiées sont écrites. L'ancienne
 * version faisait un upsert par invitation, l'un après l'autre, même quand
 * rien n'avait bougé : c'était la requête la plus coûteuse du bot, et la page
 * Invitations du dashboard attendait la fin de la boucle pour répondre.
 *
 * `maxAgeMs` saute la synchronisation si la dernière a eu lieu il y a moins
 * longtemps : la page du dashboard n'a pas besoin de refaire l'appel Discord
 * à chaque chargement.
 */
export async function syncGuildInvites(guild: Guild, options: { maxAgeMs?: number } = {}): Promise<void> {
  if (options.maxAgeMs !== undefined) {
    const last = lastSyncAt.get(guild.id);
    if (last !== undefined && Date.now() - last < options.maxAgeMs) return;
  }

  try {
    const invites = await guild.invites.fetch().catch(() => null);
    if (!invites) return;

    const codes = [...invites.keys()];
    const existing = codes.length > 0
      ? await prisma.guildInvite.findMany({
        where: { code: { in: codes } },
        select: {
          code: true,
          uses: true,
          maxUses: true,
          expiresAt: true,
          inviterId: true,
          inviterTag: true,
          isTemporary: true,
          isDeleted: true,
          sourceLabel: true,
        },
      })
      : [];
    const existingByCode = new Map(existing.map(({ code, ...row }) => [code, row]));

    const toCreate: Array<InviteRow & { guildId: string; code: string; sourceLabel: string | null; createdAt: Date }> = [];
    const toUpdate: Array<{ code: string; row: InviteRow & { sourceLabel?: string } }> = [];
    for (const invite of invites.values()) {
      const row = toInviteRow(invite);
      const botLabel = otherBotSourceLabel(invite, guild.client.user?.id);
      const stored = existingByCode.get(invite.code);
      if (!stored) toCreate.push({ guildId: guild.id, code: invite.code, ...row, sourceLabel: botLabel, createdAt: invite.createdAt ?? new Date() });
      // Une provenance nommée à la main n'est jamais remplacée.
      else if (botLabel && !stored.sourceLabel) toUpdate.push({ code: invite.code, row: { ...row, sourceLabel: botLabel } });
      else if (!sameInviteRow(stored, row)) toUpdate.push({ code: invite.code, row });
    }

    if (toCreate.length > 0) {
      await prisma.guildInvite.createMany({ data: toCreate, skipDuplicates: true });
    }
    if (toUpdate.length > 0) {
      await prisma.$transaction(
        toUpdate.map(({ code, row }) => prisma.guildInvite.update({ where: { code }, data: row })),
      );
    }

    lastSyncAt.set(guild.id, Date.now());
    if (toCreate.length + toUpdate.length > 0) logger.debug(
      'Invites',
      `Synchronisation terminée pour le serveur ${guild.id} (${invites.size} invitations, ${toCreate.length} créées, ${toUpdate.length} mises à jour)`,
    );
  } catch (error) {
    logger.warn('Invites', `Erreur lors de la synchronisation des invitations pour ${guild.id}: ${String(error)}`);
  }
}

/** Enregistre une seule invitation, sans relire toutes celles du serveur. */
export async function syncInvite(guildId: string, invite: Invite): Promise<void> {
  const row = toInviteRow(invite);
  try {
    await prisma.guildInvite.upsert({
      where: { code: invite.code },
      update: row,
      create: { guildId, code: invite.code, ...row, sourceLabel: otherBotSourceLabel(invite, invite.client.user?.id), createdAt: invite.createdAt ?? new Date() },
    });
  } catch (error) {
    logger.warn('Invites', `Erreur lors de l'enregistrement de l'invitation ${invite.code}: ${String(error)}`);
  }
}

// ── Provenance automatique des invitations créées par Kotbo ──────────────────

/** Longueur max d'une provenance, alignée sur la limite du tableau de bord. */
const SOURCE_LABEL_MAX_LENGTH = 60;

/**
 * Construit une provenance au format `Fonctionnalité-Détail` (ex. `Link-Les nerds`)
 * pour que les invitations d'une même fonctionnalité restent regroupables.
 */
export function buildInviteSourceLabel(prefix: string, detail?: string | null): string {
  const cleaned = detail?.trim().replace(/\s+/g, ' ') ?? '';
  const label = cleaned ? `${prefix}-${cleaned}` : prefix;
  return label.length > SOURCE_LABEL_MAX_LENGTH
    ? `${label.slice(0, SOURCE_LABEL_MAX_LENGTH - 1)}…`
    : label;
}

/**
 * Provenances posées automatiquement sur les invitations que le bot crée lui-même.
 * Les invitations créées par les membres restent sans provenance tant qu'elle
 * n'est pas nommée depuis le tableau de bord.
 */
export const INVITE_SOURCE = {
  /** Invitation affichée dans le topic du salon lié : elle amène les membres de l'autre serveur. */
  channelLink: (linkedGuildName?: string | null) => buildInviteSourceLabel('Link', linkedGuildName),
  /** Invitation partagée pour appairer deux salons (serveur distant encore inconnu). */
  channelLinkPairing: () => buildInviteSourceLabel('Link', 'Appairage'),
  /** Onboarding d'un staff vers le serveur staff. */
  staffOnboarding: (mainGuildName?: string | null) => buildInviteSourceLabel('Staff', mainGuildName),
  /** Réinvitation automatique après un déclenchement du honeypot. */
  honeypot: () => buildInviteSourceLabel('Honeypot', 'Réinvitation'),
  /** Retour d'un membre dont l'appel de bannissement a été accepté. */
  banAppeal: () => buildInviteSourceLabel('Appel', 'Ban'),
  /** Invitation recréée après validation staff (garde-invitations). */
  inviteApproval: () => buildInviteSourceLabel('Validation', 'Staff'),
  /** Invitation générée depuis le panneau d'administration Kotbo. */
  supportAdmin: () => buildInviteSourceLabel('Support', 'Kotbo'),
  /** Invitation créée via un outil MCP, tracée par nom de clé quand il est connu. */
  mcp: (keyName?: string | null) => buildInviteSourceLabel('MCP', keyName),
} as const;

/**
 * Attribue une provenance à une invitation, en créant l'enregistrement si la
 * synchronisation Discord n'est pas encore passée dessus.
 */
export async function tagInviteSource(params: {
  guildId: string;
  code: string;
  sourceLabel: string;
  inviterId?: string | null;
  inviterTag?: string | null;
  uses?: number;
  maxUses?: number | null;
  expiresAt?: Date | null;
  isTemporary?: boolean;
}): Promise<void> {
  const sourceLabel = buildInviteSourceLabel(params.sourceLabel);
  try {
    await prisma.guildInvite.upsert({
      where: { code: params.code },
      update: { sourceLabel },
      create: {
        guildId: params.guildId,
        code: params.code,
        sourceLabel,
        inviterId: params.inviterId ?? null,
        inviterTag: params.inviterTag ?? null,
        uses: params.uses ?? 0,
        maxUses: params.maxUses ?? null,
        expiresAt: params.expiresAt ?? null,
        isTemporary: params.isTemporary ?? false,
        isDeleted: false,
      },
    });
  } catch (error) {
    logger.warn('Invites', `Impossible d'attribuer la provenance « ${sourceLabel} » à l'invitation ${params.code}: ${String(error)}`);
  }
}

/**
 * Enregistre une invitation fraîchement créée par le bot avec sa provenance.
 * Ne jette jamais : une provenance manquante ne doit pas casser la fonctionnalité appelante.
 */
export async function recordBotInvite(invite: Invite, sourceLabel: string): Promise<void> {
  const guildId = invite.guild?.id;
  if (!guildId || !invite.code) return;

  await tagInviteSource({
    guildId,
    code: invite.code,
    sourceLabel,
    inviterId: invite.inviter?.id ?? null,
    inviterTag: invite.inviter?.tag ?? invite.inviter?.username ?? null,
    uses: invite.uses ?? 0,
    maxUses: invite.maxUses ?? null,
    expiresAt: invite.expiresAt ? new Date(invite.expiresAt) : null,
    isTemporary: invite.temporary ?? false,
  });
}

/**
 * Marque une invitation comme supprimée
 */
export async function markInviteAsDeleted(code: string): Promise<void> {
  await prisma.guildInvite.updateMany({
    where: { code },
    data: { isDeleted: true },
  }).catch(() => null);
}

/**
 * Récupère le classement des meilleurs inviteurs
 */
const YOUNG_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Arrivées qui ne devraient pas compter pour un recruteur : parti, auto-invitation,
 * retour d'un ancien membre, ou compte de moins de 7 jours (date lue dans l'id Discord).
 */
export function filterGenuineJoins<T extends { userId: string; inviterId: string | null; joinedAt: Date; leftAt: Date | null }>(joins: T[]): T[] {
  const seen = new Set<string>();
  return [...joins]
    .sort((a, b) => a.joinedAt.getTime() - b.joinedAt.getTime())
    .filter((join) => {
      const rejoin = seen.has(join.userId);
      seen.add(join.userId);
      const createdAt = Number(BigInt(join.userId) >> 22n) + 1_420_070_400_000;
      return !rejoin && !join.leftAt && join.userId !== join.inviterId && join.joinedAt.getTime() - createdAt >= YOUNG_ACCOUNT_MS;
    });
}

async function getGenuineLeaderboard(guildId: string, limit: number): Promise<InviteStats[]> {
  const joins = await prisma.memberInvite.findMany({
    where: { guildId },
    select: { userId: true, inviterId: true, inviterTag: true, joinedAt: true, leftAt: true },
  });
  const byInviter = new Map<string, InviteStats>();
  for (const join of filterGenuineJoins(joins)) {
    if (!join.inviterId) continue;
    const stats = byInviter.get(join.inviterId)
      ?? { inviterId: join.inviterId, inviterTag: join.inviterTag ?? 'Inconnu', totalJoined: 0, totalLeft: 0, totalStayed: 0 };
    stats.totalJoined++;
    stats.totalStayed++;
    byInviter.set(join.inviterId, stats);
  }
  return [...byInviter.values()].sort((a, b) => b.totalStayed - a.totalStayed).slice(0, limit);
}

export async function getInviteLeaderboard(guildId: string, limit = 10, excludeSuspicious = false): Promise<InviteStats[]> {
  if (excludeSuspicious) return getGenuineLeaderboard(guildId, limit);
  const stats = await prisma.memberInvite.groupBy({
    by: ['inviterId'],
    where: { guildId, inviterId: { not: null } },
    _count: { _all: true, leftAt: true },
  });

  const top = stats
    .map(s => ({
      inviterId: s.inviterId!,
      totalJoined: s._count._all,
      totalLeft: s._count.leftAt,
      totalStayed: s._count._all - s._count.leftAt,
    }))
    .sort((a, b) => b.totalStayed - a.totalStayed)
    .slice(0, limit);

  // Un inviteur a pu changer de nom : on affiche le dernier connu.
  return Promise.all(top.map(async (s) => {
    const last = await prisma.memberInvite.findFirst({
      where: { guildId, inviterId: s.inviterId, inviterTag: { not: null } },
      orderBy: { joinedAt: 'desc' },
      select: { inviterTag: true },
    });
    return { ...s, inviterTag: last?.inviterTag ?? 'Inconnu' };
  }));
}

/**
 * Récupère les stats d'un utilisateur spécifique
 */
export async function getUserInviteStats(guildId: string, userId: string): Promise<InviteStats | null> {
  const joins = await prisma.memberInvite.count({
    where: { guildId, inviterId: userId },
  });

  const leaves = await prisma.memberInvite.count({
    where: { guildId, inviterId: userId, leftAt: { not: null } },
  });

  const user = await prisma.memberInvite.findFirst({
    where: { inviterId: userId },
    select: { inviterTag: true },
  });

  return {
    inviterId: userId,
    inviterTag: user?.inviterTag ?? 'Inconnu',
    totalJoined: joins,
    totalLeft: leaves,
    totalStayed: joins - leaves,
  };
}

/**
 * Met à jour le départ d'un membre invité
 */
export async function recordInvitedMemberLeave(guildId: string, userId: string): Promise<void> {
  await prisma.memberInvite.updateMany({
    where: {
      guildId,
      userId,
      leftAt: null,
    },
    data: {
      leftAt: new Date(),
    },
  }).catch((error) => {
    logger.warn('Invites', `Erreur lors de l'enregistrement du départ de l'invité ${userId}: ${String(error)}`);
  });
}

/**
 * Synchronise toutes les guildes au démarrage
 */
export async function syncAllGuildsInvites(client: Client): Promise<void> {
  for (const guild of client.guilds.cache.values()) {
    await syncGuildInvites(guild);
  }
}
