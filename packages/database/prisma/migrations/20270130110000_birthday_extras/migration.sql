-- Anniversaires : heure d'annonce, messages variés et groupé, embed, bouton de vœux,
-- rappel du staff, calendrier sur accord, cadeau.
ALTER TABLE "birthday_configs"
    ADD COLUMN "extraMessages" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "groupMessage" TEXT,
    ADD COLUMN "announceHour" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "embedEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "embedColor" TEXT,
    ADD COLUMN "imageUrl" TEXT,
    ADD COLUMN "wishButton" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "reminderChannelId" TEXT,
    ADD COLUMN "lastReminderOn" TEXT,
    ADD COLUMN "calendarChannelId" TEXT,
    ADD COLUMN "calendarMessageId" TEXT,
    ADD COLUMN "calendarKey" TEXT,
    ADD COLUMN "giftCoins" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "giftXp" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "member_birthdays" ADD COLUMN "showInCalendar" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "birthday_announcements" (
    "messageId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "birthday_announcements_pkey" PRIMARY KEY ("messageId")
);

CREATE TABLE "birthday_wishes" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "wisherId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "birthday_wishes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "birthday_announcements_createdAt_idx" ON "birthday_announcements"("createdAt");

CREATE UNIQUE INDEX "birthday_wishes_messageId_wisherId_key" ON "birthday_wishes"("messageId", "wisherId");

ALTER TABLE "birthday_announcements" ADD CONSTRAINT "birthday_announcements_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "birthday_wishes" ADD CONSTRAINT "birthday_wishes_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "birthday_announcements"("messageId") ON DELETE CASCADE ON UPDATE CASCADE;
