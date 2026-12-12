-- Tournois : dernier champion annoncé aux automatisations, pour ne pas l'annoncer deux fois. Rejouable.
ALTER TABLE "tournaments" ADD COLUMN IF NOT EXISTS "announcedChampionId" TEXT;
