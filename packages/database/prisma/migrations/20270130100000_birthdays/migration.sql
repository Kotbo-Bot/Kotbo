-- Anniversaires : réglages du serveur et date (jour + mois) saisie par chaque membre.
CREATE TABLE "birthday_configs" (
    "guildId" TEXT NOT NULL,
    "channelId" TEXT,
    "roleId" TEXT,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "birthday_configs_pkey" PRIMARY KEY ("guildId")
);

CREATE TABLE "member_birthdays" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "lastCelebratedYear" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_birthdays_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "member_birthdays_guildId_userId_key" ON "member_birthdays"("guildId", "userId");

CREATE INDEX "member_birthdays_month_day_idx" ON "member_birthdays"("month", "day");

ALTER TABLE "birthday_configs" ADD CONSTRAINT "birthday_configs_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "member_birthdays" ADD CONSTRAINT "member_birthdays_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
