-- Rejouable.
-- Sanctions de groupe sur les comptes liés et compte principal choisi.
ALTER TABLE "sanctions" ADD COLUMN IF NOT EXISTS "groupId" TEXT;
CREATE INDEX IF NOT EXISTS "sanctions_guildId_groupId_idx" ON "sanctions"("guildId", "groupId");

CREATE TABLE IF NOT EXISTS "linked_account_primaries" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "setByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "linked_account_primaries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "linked_account_primaries_guildId_userId_key" ON "linked_account_primaries"("guildId", "userId");

DO $$ BEGIN
  ALTER TABLE "linked_account_primaries" ADD CONSTRAINT "linked_account_primaries_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
