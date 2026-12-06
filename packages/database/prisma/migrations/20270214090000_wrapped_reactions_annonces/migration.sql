-- Réactions emoji du Wrapped serveur et table d'annonce (remplace le stockage provisoire dans wrapped_snapshots).
-- Rejouable : chaque ajout est conditionnel, la reprise des données ignore les lignes déjà reprises.

CREATE TABLE IF NOT EXISTS "wrapped_slide_reactions" (
    "guildId" TEXT NOT NULL,
    "slideId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "wrapped_slide_reactions_pkey" PRIMARY KEY ("guildId","slideId","emoji","userId")
);

CREATE TABLE IF NOT EXISTS "wrapped_announcements" (
    "guildId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "channelId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'NONE',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "sentChannelId" TEXT,
    "messageId" TEXT,
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "wrapped_announcements_pkey" PRIMARY KEY ("guildId")
);

CREATE INDEX IF NOT EXISTS "wrapped_slide_reactions_userId_idx" ON "wrapped_slide_reactions"("userId");
CREATE INDEX IF NOT EXISTS "wrapped_announcements_status_idx" ON "wrapped_announcements"("status");

DO $$ BEGIN
  ALTER TABLE "wrapped_slide_reactions" ADD CONSTRAINT "wrapped_slide_reactions_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "wrapped_announcements" ADD CONSTRAINT "wrapped_announcements_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Reprise de l'annonce rangée provisoirement dans wrapped_snapshots (année réservée 202600) : journal (announce)
-- et réglage (announce_cfg), un seul enregistrement par serveur existant. Les serveurs supprimés sont écartés.
INSERT INTO "wrapped_announcements" ("guildId", "enabled", "channelId", "status", "attempts", "claimedAt", "sentAt", "sentChannelId", "messageId", "lastError", "updatedAt")
SELECT g."id",
       COALESCE((c."data"->>'enabled')::boolean, true),
       c."data"->>'channelId',
       COALESCE(a."data"->>'status', 'NONE'),
       COALESCE((a."data"->>'attempts')::integer, 0),
       a."computedAt",
       CASE WHEN a."data"->>'status' = 'SENT' THEN a."computedAt" ELSE NULL END,
       a."data"->>'channelId',
       a."data"->>'messageId',
       a."data"->>'reason',
       CURRENT_TIMESTAMP
FROM "guilds" g
LEFT JOIN "wrapped_snapshots" a ON a."guildId" = g."id" AND a."userId" = '' AND a."year" = 202600 AND a."kind" = 'announce'
LEFT JOIN "wrapped_snapshots" c ON c."guildId" = g."id" AND c."userId" = '' AND c."year" = 202600 AND c."kind" = 'announce_cfg'
WHERE a."guildId" IS NOT NULL OR c."guildId" IS NOT NULL
ON CONFLICT ("guildId") DO NOTHING;

DELETE FROM "wrapped_snapshots" WHERE "year" = 202600 AND "kind" IN ('announce', 'announce_cfg');
