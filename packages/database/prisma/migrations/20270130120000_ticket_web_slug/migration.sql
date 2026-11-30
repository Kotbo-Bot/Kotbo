ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "ticketWebSlug" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "guilds_ticketWebSlug_key" ON "guilds"("ticketWebSlug");
