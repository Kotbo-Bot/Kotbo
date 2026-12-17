-- Rejouable.
-- Périodes d'XP boostée, annoncées au début et à la fin.
CREATE TABLE IF NOT EXISTS "xp_boosts" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "multiplier" DOUBLE PRECISION NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "label" TEXT,
    "announceChannelId" TEXT,
    "startAnnouncedAt" TIMESTAMP(3),
    "endAnnouncedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "xp_boosts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "xp_boosts_guildId_endsAt_idx" ON "xp_boosts"("guildId", "endsAt");
CREATE INDEX IF NOT EXISTS "xp_boosts_endsAt_idx" ON "xp_boosts"("endsAt");
ALTER TABLE "xp_boosts" DROP CONSTRAINT IF EXISTS "xp_boosts_guildId_fkey";
ALTER TABLE "xp_boosts" ADD CONSTRAINT "xp_boosts_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
