-- Loteries organisées par le staff : la loterie, les tickets de chaque membre,
-- les achats (pour le remboursement) et les gagnants (pour la remise des lots).
-- Rejouable : chaque ajout est conditionnel.

CREATE TABLE IF NOT EXISTS "lotteries" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "channelId" TEXT,
    "messageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "offers" JSONB NOT NULL DEFAULT '[]',
    "prizes" JSONB NOT NULL DEFAULT '[]',
    "maxTicketsPerMember" INTEGER NOT NULL DEFAULT 10,
    "ticketCount" INTEGER NOT NULL DEFAULT 0,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "openedAt" TIMESTAMP(3),
    "drawnAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lotteries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lotteries_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "lotteries_guildId_createdAt_idx" ON "lotteries"("guildId", "createdAt");
CREATE INDEX IF NOT EXISTS "lotteries_status_endsAt_idx" ON "lotteries"("status", "endsAt");

CREATE TABLE IF NOT EXISTS "lottery_entries" (
    "id" TEXT NOT NULL,
    "lotteryId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tickets" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lottery_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lottery_entries_lotteryId_fkey" FOREIGN KEY ("lotteryId") REFERENCES "lotteries"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "lottery_entries_lotteryId_userId_key" ON "lottery_entries"("lotteryId", "userId");

CREATE TABLE IF NOT EXISTS "lottery_purchases" (
    "id" TEXT NOT NULL,
    "lotteryId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tickets" INTEGER NOT NULL,
    "offer" JSONB NOT NULL,
    "refundedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lottery_purchases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lottery_purchases_lotteryId_fkey" FOREIGN KEY ("lotteryId") REFERENCES "lotteries"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "lottery_purchases_lotteryId_refundedAt_idx" ON "lottery_purchases"("lotteryId", "refundedAt");

CREATE TABLE IF NOT EXISTS "lottery_winners" (
    "id" TEXT NOT NULL,
    "lotteryId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "prize" JSONB NOT NULL,
    "prizeKind" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "attemptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "failure" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lottery_winners_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "lottery_winners_lotteryId_fkey" FOREIGN KEY ("lotteryId") REFERENCES "lotteries"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "lottery_winners_lotteryId_rank_key" ON "lottery_winners"("lotteryId", "rank");
CREATE INDEX IF NOT EXISTS "lottery_winners_paidAt_prizeKind_attempts_idx" ON "lottery_winners"("paidAt", "prizeKind", "attempts");
