ALTER TABLE "captcha_sessions" ADD COLUMN "reverify" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "captcha_sessions" ADD COLUMN "heldRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "raid_protection_configs" ADD COLUMN "captchaReminderDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
ALTER TABLE "raid_protection_configs" ADD COLUMN "captchaReminderLastDate" TEXT;

ALTER TABLE "welcome_configs" ADD COLUMN "welcomeDeleteOnLeave" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "welcome_messages" (
  "guildId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "welcome_messages_pkey" PRIMARY KEY ("guildId", "userId")
);

CREATE INDEX "welcome_messages_guildId_createdAt_idx" ON "welcome_messages"("guildId", "createdAt");

ALTER TABLE "welcome_messages" ADD CONSTRAINT "welcome_messages_guildId_fkey"
  FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
