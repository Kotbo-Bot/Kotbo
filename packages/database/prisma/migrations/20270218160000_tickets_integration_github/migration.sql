-- Rejouable.
-- Creation d'une issue GitHub depuis un ticket.
CREATE TABLE IF NOT EXISTS "ticket_github_integrations" (
  "guildId" TEXT NOT NULL,
  "repo" TEXT NOT NULL,
  "tokenEnc" TEXT NOT NULL,
  "labels" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "issuesCreated" INTEGER NOT NULL DEFAULT 0,
  "lastOkAt" TIMESTAMP(3),
  "lastError" TEXT,
  "lastErrorAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ticket_github_integrations_pkey" PRIMARY KEY ("guildId")
);
DO $$ BEGIN
  ALTER TABLE "ticket_github_integrations" ADD CONSTRAINT "ticket_github_integrations_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "githubIssueNumber" INTEGER;
ALTER TABLE "tickets" ADD COLUMN IF NOT EXISTS "githubIssueUrl" TEXT;
