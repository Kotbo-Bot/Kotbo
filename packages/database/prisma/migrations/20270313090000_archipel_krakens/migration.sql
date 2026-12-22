-- Rejouable.
-- L'Archipel : plusieurs krakens par mer. Le compteur devient la liste des coups, un numéro de
-- kraken par coup ; ceux déjà portés l'ont été au premier.

DO $$ BEGIN
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'archipelago_seas' AND column_name = 'krakenHits') = 'integer' THEN
    ALTER TABLE "archipelago_seas"
      ALTER COLUMN "krakenHits" DROP DEFAULT,
      ALTER COLUMN "krakenHits" DROP NOT NULL,
      ALTER COLUMN "krakenHits" TYPE INTEGER[] USING array_fill(0, ARRAY["krakenHits"]),
      ALTER COLUMN "krakenHits" SET DEFAULT ARRAY[]::INTEGER[];
  END IF;
END $$;
