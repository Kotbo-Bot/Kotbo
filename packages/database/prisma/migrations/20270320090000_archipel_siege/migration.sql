-- Rejouable.
-- L'Archipel : les corsaires assiègent la ville, qu'un siège non levé laisse pillée le lendemain ;
-- chaque membre garde de mer en mer le bestiaire de ce qu'il a vaincu.

ALTER TABLE "archipelago_seas" ADD COLUMN IF NOT EXISTS "raidNotice" TEXT;
ALTER TABLE "archipelago_seas" ADD COLUMN IF NOT EXISTS "pillagedOn" TEXT;

CREATE TABLE IF NOT EXISTS "archipelago_raid_hits" (
    "id" TEXT NOT NULL,
    "seaId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archipelago_raid_hits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "archipelago_raid_hits_seaId_fkey" FOREIGN KEY ("seaId") REFERENCES "archipelago_seas"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "archipelago_raid_hits_seaId_day_idx" ON "archipelago_raid_hits"("seaId", "day");
CREATE INDEX IF NOT EXISTS "archipelago_raid_hits_userId_idx" ON "archipelago_raid_hits"("userId");

CREATE TABLE IF NOT EXISTS "archipelago_bestiaries" (
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kills" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "archipelago_bestiaries_pkey" PRIMARY KEY ("guildId", "userId"),
    CONSTRAINT "archipelago_bestiaries_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "archipelago_bestiaries_userId_idx" ON "archipelago_bestiaries"("userId");
