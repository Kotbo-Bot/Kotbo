-- Rejouable.
-- Base de connaissances des tickets : articles, et suggestion avant ouverture.
CREATE TABLE IF NOT EXISTS "ticket_kb_articles" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "category" TEXT,
  "content" TEXT NOT NULL,
  "keywords" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "ticketTypeIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "position" INTEGER NOT NULL DEFAULT 0,
  "suggestedCount" INTEGER NOT NULL DEFAULT 0,
  "resolvedCount" INTEGER NOT NULL DEFAULT 0,
  "postedCount" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ticket_kb_articles_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ticket_kb_articles_guildId_enabled_idx" ON "ticket_kb_articles"("guildId", "enabled");
CREATE INDEX IF NOT EXISTS "ticket_kb_articles_guildId_position_idx" ON "ticket_kb_articles"("guildId", "position");
DO $$ BEGIN
  ALTER TABLE "ticket_kb_articles" ADD CONSTRAINT "ticket_kb_articles_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketKbSuggestEnabled" BOOLEAN NOT NULL DEFAULT false;
