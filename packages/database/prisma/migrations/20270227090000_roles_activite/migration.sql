-- Rejouable.
CREATE TABLE IF NOT EXISTS "activity_roles" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "roleId" TEXT NOT NULL,
    "metric" TEXT NOT NULL DEFAULT 'messages',
    "threshold" INTEGER NOT NULL,
    "periodDays" INTEGER NOT NULL DEFAULT 7,
    "removeInactive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_roles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "activity_roles_guildId_roleId_key" ON "activity_roles"("guildId", "roleId");

DO $$ BEGIN
  ALTER TABLE "activity_roles" ADD CONSTRAINT "activity_roles_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
