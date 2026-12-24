-- Rejouable.
-- L'Archipel : chaque coup porté à un kraken garde son tireur, pour partager la prime ; les
-- marins notent leurs victoires sur ce qui rôde et les primes du jour. Les coups déjà portés
-- passent dans la table sans tireur, dans leur ordre.

CREATE TABLE IF NOT EXISTS "archipelago_kraken_hits" (
    "id" TEXT NOT NULL,
    "seaId" TEXT NOT NULL,
    "kraken" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "archipelago_kraken_hits_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "archipelago_kraken_hits_seaId_fkey" FOREIGN KEY ("seaId") REFERENCES "archipelago_seas"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "archipelago_kraken_hits_seaId_idx" ON "archipelago_kraken_hits"("seaId");
CREATE INDEX IF NOT EXISTS "archipelago_kraken_hits_userId_idx" ON "archipelago_kraken_hits"("userId");

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'archipelago_seas' AND column_name = 'krakenHits') THEN
    EXECUTE $sql$
      INSERT INTO "archipelago_kraken_hits" ("id", "seaId", "kraken", "userId", "createdAt")
      SELECT gen_random_uuid()::text, s."id", hit.kraken, '', s."startedAt" + hit.rank * INTERVAL '1 millisecond'
      FROM "archipelago_seas" s, unnest(s."krakenHits") WITH ORDINALITY AS hit(kraken, rank)
    $sql$;
    ALTER TABLE "archipelago_seas" DROP COLUMN "krakenHits";
  END IF;
END $$;

ALTER TABLE "archipelago_sailors" ADD COLUMN IF NOT EXISTS "hunts" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "archipelago_sailors" ADD COLUMN IF NOT EXISTS "contracts" JSONB NOT NULL DEFAULT '{}';
