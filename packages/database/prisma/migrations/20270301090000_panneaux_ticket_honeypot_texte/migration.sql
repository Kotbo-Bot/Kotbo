-- Rejouable.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketPanelShowTypes" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "honeypotNoticeTitle" TEXT;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "honeypotNoticeDesc" TEXT;
