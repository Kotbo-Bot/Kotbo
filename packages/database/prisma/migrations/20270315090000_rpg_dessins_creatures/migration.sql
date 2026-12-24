-- Rejouable.
-- RPG : dessin choisi pour une créature ou un boss de raid. NULL laisse son nom décider.
ALTER TABLE "rpg_monsters" ADD COLUMN IF NOT EXISTS "artwork" TEXT;
ALTER TABLE "rpg_raid_bosses" ADD COLUMN IF NOT EXISTS "artwork" TEXT;
