-- Rejouable.
-- Signalements : incidents, rôle de confiance, mauvais signalants.
ALTER TABLE "raid_protection_configs"
  ADD COLUMN IF NOT EXISTS "reportsGrouping" TEXT NOT NULL DEFAULT 'TARGET',
  ADD COLUMN IF NOT EXISTS "reportsGroupingWindowH" INTEGER NOT NULL DEFAULT 24,
  ADD COLUMN IF NOT EXISTS "reportsThreads" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "reportsNotifyReporter" TEXT NOT NULL DEFAULT 'VERDICT',
  ADD COLUMN IF NOT EXISTS "reportsTrustedRoleId" TEXT,
  ADD COLUMN IF NOT EXISTS "reportsModRoleId" TEXT,
  ADD COLUMN IF NOT EXISTS "reportsAbuseAction" TEXT NOT NULL DEFAULT 'OFF',
  ADD COLUMN IF NOT EXISTS "reportsAbuseThreshold" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS "reportsAbuseWindowDays" INTEGER NOT NULL DEFAULT 30;

CREATE TABLE IF NOT EXISTS "report_incidents" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "urgent" BOOLEAN NOT NULL DEFAULT false,
  "channelId" TEXT,
  "messageId" TEXT,
  "threadId" TEXT,
  "handledById" TEXT,
  "handledAt" TIMESTAMP(3),
  "note" TEXT,
  "preventiveSanctionId" TEXT,
  "closedBySanctionId" TEXT,
  "lastReportAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "report_incidents_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "report_incidents_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "report_incidents_guildId_targetId_status_idx" ON "report_incidents"("guildId", "targetId", "status");
CREATE INDEX IF NOT EXISTS "report_incidents_guildId_status_createdAt_idx" ON "report_incidents"("guildId", "status", "createdAt");

ALTER TABLE "member_reports"
  ADD COLUMN IF NOT EXISTS "category" TEXT NOT NULL DEFAULT 'OTHER',
  ADD COLUMN IF NOT EXISTS "urgent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "incidentId" TEXT;
-- Les signalements visant un message existaient déjà : leur catégorie se déduit.
DO $$ BEGIN
  UPDATE "member_reports" SET "category" = 'MESSAGE' WHERE "messageId" IS NOT NULL AND "category" = 'OTHER';
  ALTER TABLE "member_reports" ADD CONSTRAINT "member_reports_incidentId_fkey"
    FOREIGN KEY ("incidentId") REFERENCES "report_incidents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "member_reports_guildId_reporterId_status_handledAt_idx" ON "member_reports"("guildId", "reporterId", "status", "handledAt");
CREATE INDEX IF NOT EXISTS "member_reports_incidentId_idx" ON "member_reports"("incidentId");

CREATE TABLE IF NOT EXISTS "report_reporter_flags" (
  "guildId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "blocked" BOOLEAN NOT NULL DEFAULT false,
  "refused" INTEGER NOT NULL DEFAULT 0,
  "flaggedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "report_reporter_flags_pkey" PRIMARY KEY ("guildId", "userId"),
  CONSTRAINT "report_reporter_flags_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Transparence : récap périodique et modlog public.
CREATE TABLE IF NOT EXISTS "mod_transparency_configs" (
  "guildId" TEXT NOT NULL,
  "recapEnabled" BOOLEAN NOT NULL DEFAULT false,
  "recapChannelId" TEXT,
  "recapFrequency" TEXT NOT NULL DEFAULT 'weekly',
  "recapWeekday" INTEGER NOT NULL DEFAULT 1,
  "recapMonthDay" INTEGER NOT NULL DEFAULT 1,
  "recapHour" INTEGER NOT NULL DEFAULT 18,
  "recapNextRunAt" TIMESTAMP(3),
  "modlogEnabled" BOOLEAN NOT NULL DEFAULT false,
  "modlogChannelId" TEXT,
  "modlogTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "modlogSources" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "modlogShowReason" BOOLEAN NOT NULL DEFAULT false,
  "modlogShowModerator" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "mod_transparency_configs_pkey" PRIMARY KEY ("guildId"),
  CONSTRAINT "mod_transparency_configs_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "mod_transparency_configs_recapEnabled_recapNextRunAt_idx" ON "mod_transparency_configs"("recapEnabled", "recapNextRunAt");
