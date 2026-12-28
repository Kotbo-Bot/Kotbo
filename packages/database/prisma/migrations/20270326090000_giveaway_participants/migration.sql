-- Rejouable.
ALTER TABLE "giveaway_configs"
  ADD COLUMN IF NOT EXISTS "blockedUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "showParticipantCount" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "showParticipantsButton" BOOLEAN NOT NULL DEFAULT false;
