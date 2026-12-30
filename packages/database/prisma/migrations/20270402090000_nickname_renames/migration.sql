-- Rejouable.
-- Pseudos : historique des renommages, pour pouvoir rendre son pseudo à un membre.

CREATE TABLE IF NOT EXISTS "nickname_renames" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "originalNickname" TEXT,
    "word" TEXT,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restoredAt" TIMESTAMP(3),
    "restoredBy" TEXT,

    CONSTRAINT "nickname_renames_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "nickname_renames_guildId_createdAt_idx" ON "nickname_renames"("guildId", "createdAt");
CREATE INDEX IF NOT EXISTS "nickname_renames_createdAt_idx" ON "nickname_renames"("createdAt");
