-- Rejouable.
-- Serveur du réseau où la partie, l'assaut ou l'événement a été créé. NULL sur les lignes
-- existantes : elles gardent le serveur de données.

ALTER TABLE "rpg_tower_runs" ADD COLUMN IF NOT EXISTS "originGuildId" TEXT;
ALTER TABLE "rpg_raid_assaults" ADD COLUMN IF NOT EXISTS "originGuildId" TEXT;
ALTER TABLE "rpg_clan_tower_events" ADD COLUMN IF NOT EXISTS "originGuildId" TEXT;

CREATE INDEX IF NOT EXISTS "rpg_tower_runs_status_lastActionAt_idx" ON "rpg_tower_runs"("status", "lastActionAt");
