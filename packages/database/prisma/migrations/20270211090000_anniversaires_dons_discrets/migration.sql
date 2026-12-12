-- Anniversaires : chaque don entre membres est retenu avec son annonce, pour en
-- afficher le nombre sur le bouton au lieu d'un message public par don.
-- Rejouable : chaque ajout est conditionnel.

CREATE TABLE IF NOT EXISTS "birthday_gifts" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "giverId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "birthday_gifts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "birthday_gifts_messageId_idx" ON "birthday_gifts"("messageId");

DO $$ BEGIN
  ALTER TABLE "birthday_gifts" ADD CONSTRAINT "birthday_gifts_messageId_fkey"
    FOREIGN KEY ("messageId") REFERENCES "birthday_announcements"("messageId") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
