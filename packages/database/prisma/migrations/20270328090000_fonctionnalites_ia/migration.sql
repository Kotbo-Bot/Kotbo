-- Rejouable.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "aiModules" JSONB NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS "guild_ai_keys" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'anthropic',
    "model" TEXT,
    "keyEnc" TEXT NOT NULL,
    "hourlyLimit" INTEGER NOT NULL DEFAULT 300,
    "monthlyLimit" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guild_ai_keys_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "guild_ai_usage" (
    "guildId" TEXT NOT NULL,
    "keyRef" TEXT NOT NULL,
    "monthKey" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "guild_ai_usage_pkey" PRIMARY KEY ("guildId","keyRef","monthKey")
);

CREATE INDEX IF NOT EXISTS "guild_ai_keys_guildId_idx" ON "guild_ai_keys"("guildId");

DO $$ BEGIN
  ALTER TABLE "guild_ai_keys" ADD CONSTRAINT "guild_ai_keys_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "guild_ai_usage" ADD CONSTRAINT "guild_ai_usage_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- La cle des tickets devient une cle du serveur, affectee au module Tickets.
-- Le chiffre se recopie tel quel : il ne depend pas de la colonne.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'guilds' AND column_name = 'ticketAiApiKeyEnc') THEN
    INSERT INTO "guild_ai_keys" ("id", "guildId", "label", "keyEnc")
      SELECT 'tkai_' || "id", "id", 'Tickets', "ticketAiApiKeyEnc" FROM "guilds" WHERE "ticketAiApiKeyEnc" IS NOT NULL
      ON CONFLICT ("id") DO NOTHING;
    UPDATE "guilds" SET "aiModules" = "aiModules" || jsonb_build_object('tickets', 'tkai_' || "id") WHERE "ticketAiApiKeyEnc" IS NOT NULL;
    ALTER TABLE "guilds" DROP COLUMN "ticketAiApiKeyEnc";
  END IF;
END $$;
