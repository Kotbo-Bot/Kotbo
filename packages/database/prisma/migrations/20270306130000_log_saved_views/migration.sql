-- Rejouable.
-- Vues enregistrées de la page Journaux.
CREATE TABLE IF NOT EXISTS "log_saved_views" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "ownerName" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'private',
    "shareToken" TEXT,
    "source" TEXT NOT NULL DEFAULT 'staff',
    "preset" TEXT NOT NULL DEFAULT '',
    "filters" JSONB NOT NULL,
    "period" JSONB NOT NULL,
    "day" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "log_saved_views_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "log_saved_views_shareToken_key" ON "log_saved_views"("shareToken");
CREATE INDEX IF NOT EXISTS "log_saved_views_guildId_visibility_idx" ON "log_saved_views"("guildId", "visibility");
CREATE INDEX IF NOT EXISTS "log_saved_views_guildId_ownerId_idx" ON "log_saved_views"("guildId", "ownerId");
DO $$ BEGIN
  ALTER TABLE "log_saved_views" ADD CONSTRAINT "log_saved_views_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
