-- Rejouable.
-- Rappel de bump : un état par serveur et par fournisseur, pour qu'un bump sur
-- un service n'efface plus l'échéance d'un autre.
ALTER TABLE "bump_states" DROP CONSTRAINT IF EXISTS "bump_states_pkey";
ALTER TABLE "bump_states" ADD CONSTRAINT "bump_states_pkey" PRIMARY KEY ("guildId", "provider");
