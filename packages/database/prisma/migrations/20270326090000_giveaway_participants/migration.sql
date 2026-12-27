ALTER TABLE "giveaway_configs"
  ADD COLUMN "blockedUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "showParticipantCount" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "showParticipantsButton" BOOLEAN NOT NULL DEFAULT false;
