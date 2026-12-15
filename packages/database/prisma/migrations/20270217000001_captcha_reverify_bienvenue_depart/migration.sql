-- Rejouable.
ALTER TABLE "captcha_sessions" ADD COLUMN IF NOT EXISTS "reverify" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "captcha_sessions" ADD COLUMN IF NOT EXISTS "heldRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "raid_protection_configs" ADD COLUMN IF NOT EXISTS "captchaReminderDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "raid_protection_configs" ADD COLUMN IF NOT EXISTS "captchaReminderLastDate" TEXT;

ALTER TABLE "welcome_configs" ADD COLUMN IF NOT EXISTS "welcomeDeleteOnLeave" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "welcome_messages" (
  "guildId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "welcome_messages_pkey" PRIMARY KEY ("guildId", "userId")
);

CREATE INDEX IF NOT EXISTS "welcome_messages_guildId_createdAt_idx" ON "welcome_messages"("guildId", "createdAt");

ALTER TABLE "welcome_messages" DROP CONSTRAINT IF EXISTS "welcome_messages_guildId_fkey";
ALTER TABLE "welcome_messages" ADD CONSTRAINT "welcome_messages_guildId_fkey"
  FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
