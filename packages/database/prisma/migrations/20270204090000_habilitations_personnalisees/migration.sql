-- Habilitations personnalisées : chaque serveur définit ses niveaux au lieu
-- des N0 à N5 figés. Le membre pointe vers un niveau du catalogue.
CREATE TABLE IF NOT EXISTS "staff_clearance_levels" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "rank" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_clearance_levels_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "staff_clearance_levels_guildId_name_key" ON "staff_clearance_levels"("guildId", "name");
CREATE INDEX IF NOT EXISTS "staff_clearance_levels_guildId_rank_idx" ON "staff_clearance_levels"("guildId", "rank");

DO $$ BEGIN
  ALTER TABLE "staff_clearance_levels" ADD CONSTRAINT "staff_clearance_levels_guildId_fkey"
    FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "staff_members" ADD COLUMN IF NOT EXISTS "generalClearanceId" TEXT;

DO $$ BEGIN
  ALTER TABLE "staff_members" ADD CONSTRAINT "staff_members_generalClearanceId_fkey"
    FOREIGN KEY ("generalClearanceId") REFERENCES "staff_clearance_levels"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Reprise des N1 à N5 : chaque serveur qui a du staff reçoit ces cinq niveaux,
-- et les valeurs des membres deviennent des identifiants de niveau. N0 voulait
-- dire « aucune habilitation » : il disparaît. Rejouable : tout se fait tant
-- que l'ancienne colonne existe, et elle est supprimée à la fin.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'staff_members' AND column_name = 'generalClearance'
  ) THEN
    EXECUTE $sql$
      INSERT INTO "staff_clearance_levels" ("id", "guildId", "name", "rank", "updatedAt")
      SELECT 'clr' || substr(md5(g."guildId" || ':' || n), 1, 22), g."guildId", 'N' || n, n, CURRENT_TIMESTAMP
      FROM (SELECT DISTINCT "guildId" FROM "staff_members") g
      CROSS JOIN generate_series(1, 5) AS n
      ON CONFLICT DO NOTHING
    $sql$;

    EXECUTE $sql$
      UPDATE "staff_members"
      SET "generalClearanceId" = 'clr' || substr(md5("guildId" || ':' || "generalClearance"), 1, 22)
      WHERE "generalClearance" BETWEEN 1 AND 5
    $sql$;

    EXECUTE $sql$
      UPDATE "staff_members" m
      SET "poleClearances" = COALESCE((
        SELECT jsonb_object_agg(e.key, 'clr' || substr(md5(m."guildId" || ':' || e.value), 1, 22))
        FROM jsonb_each_text(m."poleClearances"::jsonb) e
        WHERE e.value IN ('1', '2', '3', '4', '5')
      ), '{}'::jsonb)
      WHERE jsonb_typeof(m."poleClearances"::jsonb) = 'object' AND m."poleClearances"::text <> '{}'
    $sql$;
  END IF;
END $$;

ALTER TABLE "staff_members" DROP COLUMN IF EXISTS "generalClearance";
