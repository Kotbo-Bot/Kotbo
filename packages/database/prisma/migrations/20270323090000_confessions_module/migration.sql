-- Rejouable.
-- Confessions : module à part, validation, réponses masquées et historique des révélations.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'guilds' AND column_name = 'confessionEnabled'
  ) THEN
    ALTER TABLE "guilds" ADD COLUMN "confessionEnabled" BOOLEAN NOT NULL DEFAULT false;
    UPDATE "guilds" SET "confessionEnabled" = true WHERE "funEnabled" = true AND "funConfessionChannelId" IS NOT NULL;
  END IF;
END $$;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "confessionShowAuthor" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "guilds" ADD COLUMN IF NOT EXISTS "confessionReviewEnabled" BOOLEAN NOT NULL DEFAULT false;

DO $$
BEGIN
  CREATE TYPE "ConfessionStatus" AS ENUM ('PENDING', 'PUBLISHED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "confessions" ADD COLUMN IF NOT EXISTS "status" "ConfessionStatus" NOT NULL DEFAULT 'PUBLISHED';
ALTER TABLE "confessions" ADD COLUMN IF NOT EXISTS "repliesOpen" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "confession_replies" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "confessionId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "mask" INTEGER,
  "content" TEXT NOT NULL,
  "messageId" TEXT,
  "deletedAt" TIMESTAMP(3),
  "deletedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "confession_replies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "confession_replies_confessionId_fkey" FOREIGN KEY ("confessionId") REFERENCES "confessions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "confession_replies_confessionId_authorId_idx" ON "confession_replies"("confessionId", "authorId");
CREATE INDEX IF NOT EXISTS "confession_replies_guildId_authorId_createdAt_idx" ON "confession_replies"("guildId", "authorId", "createdAt");

CREATE TABLE IF NOT EXISTS "confession_reveals" (
  "id" TEXT NOT NULL,
  "guildId" TEXT NOT NULL,
  "confessionId" TEXT NOT NULL,
  "replyId" TEXT,
  "revealedBy" TEXT NOT NULL,
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "confession_reveals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "confession_reveals_confessionId_fkey" FOREIGN KEY ("confessionId") REFERENCES "confessions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "confession_reveals_replyId_fkey" FOREIGN KEY ("replyId") REFERENCES "confession_replies"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "confession_reveals_guildId_createdAt_idx" ON "confession_reveals"("guildId", "createdAt");
CREATE INDEX IF NOT EXISTS "confession_reveals_confessionId_idx" ON "confession_reveals"("confessionId");
CREATE INDEX IF NOT EXISTS "confession_reveals_replyId_idx" ON "confession_reveals"("replyId");

INSERT INTO "confession_reveals" ("id", "guildId", "confessionId", "revealedBy", "createdAt")
SELECT 'legacy_' || "id", "guildId", "id", "revealedBy", "revealedAt"
FROM "confessions" WHERE "revealedAt" IS NOT NULL AND "revealedBy" IS NOT NULL
ON CONFLICT ("id") DO NOTHING;
