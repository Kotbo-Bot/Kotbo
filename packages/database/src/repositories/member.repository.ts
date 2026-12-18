import type { Prisma, PrismaClient } from '@prisma/client';

type DbClient = PrismaClient | Prisma.TransactionClient;

export interface MemberSearchParams {
  guildId: string;
  query?: string;
  page: number;
  limit: number;
  sortBy: 'lastSeenAt' | 'messageCount' | 'guildJoinedAt';
  sortOrder: 'asc' | 'desc';
  serverStatus?: 'on_server' | 'left';
  botFilter?: 'include' | 'exclude' | 'only';
  /** Rôle porté, lu dans `rolesSnapshot`, ou aucun rôle. */
  role?: { kind: 'has'; roleId: string } | { kind: 'none' };
  /** Arrivé sur le serveur à partir de cette date. */
  joinedAfter?: Date;
  /** Dernière activité antérieure à cette date. */
  lastSeenBefore?: Date;
}

const MEMBER_SEARCH_SELECT = {
  userId: true,
  username: true,
  displayName: true,
  avatarUrl: true,
  isBot: true,
  lastSeenAt: true,
  messageCount: true,
  guildJoinedAt: true,
  guildLeftAt: true,
} as const satisfies Prisma.MemberProfileSelect;

export type MemberSearchResult = Prisma.MemberProfileGetPayload<{
  select: typeof MEMBER_SEARCH_SELECT;
}>;

/** Filtre de la recherche de membres, sans accès à la base. */
export function buildMemberSearchWhere(params: MemberSearchParams): Prisma.MemberProfileWhereInput {
  const where: Prisma.MemberProfileWhereInput = {
    guildId: params.guildId,
  };

  if (params.query) {
    where.OR = [
      { username: { contains: params.query, mode: 'insensitive' } },
      { displayName: { contains: params.query, mode: 'insensitive' } },
      { userId: { startsWith: params.query } },
    ];
  }

  if (params.serverStatus === 'on_server') {
    where.guildLeftAt = null;
  } else if (params.serverStatus === 'left') {
    where.guildLeftAt = { not: null };
  }

  if (params.botFilter === 'exclude') {
    where.isBot = false;
  } else if (params.botFilter === 'only') {
    where.isBot = true;
  }

  if (params.role?.kind === 'has') {
    where.rolesSnapshot = { has: params.role.roleId };
  } else if (params.role?.kind === 'none') {
    where.rolesSnapshot = { isEmpty: true };
  }

  if (params.joinedAfter) where.guildJoinedAt = { gte: params.joinedAfter };
  if (params.lastSeenBefore) where.lastSeenAt = { lt: params.lastSeenBefore };

  return where;
}

export class MemberRepository {
  constructor(private readonly db: DbClient) {}

  async search(params: MemberSearchParams) {
    const where = buildMemberSearchWhere(params);

    const [members, total] = await Promise.all([
      this.db.memberProfile.findMany({
        where,
        orderBy: { [params.sortBy]: params.sortOrder },
        skip: (params.page - 1) * params.limit,
        take: params.limit,
        select: MEMBER_SEARCH_SELECT,
      }),
      this.db.memberProfile.count({ where }),
    ]);

    return {
      members,
      totalFound: total,
      totalPages: Math.ceil(total / params.limit),
      page: params.page,
    };
  }
}
