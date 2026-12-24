-- Rejouable.
-- Mise en cache des messages (opt-in) pour /snipe, et rôle « En service » de /duty.
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "messageCacheEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "onDutyRoleId" TEXT;
