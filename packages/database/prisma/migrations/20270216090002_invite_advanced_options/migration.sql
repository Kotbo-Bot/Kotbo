-- Rejouable.
-- Création avancée d'invitations : rôles à l'arrivée et liste de comptes autorisés.
ALTER TABLE "guild_invites" ADD COLUMN IF NOT EXISTS "joinRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "guild_invites" ADD COLUMN IF NOT EXISTS "allowedUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Graphique des invitations créées par jour.
CREATE INDEX IF NOT EXISTS "guild_invites_guildId_createdAt_idx" ON "guild_invites"("guildId", "createdAt");

-- Plafond automatique d'invitations (999, 990 ou 950), désactivé par défaut.
ALTER TABLE "raid_protection_configs" ADD COLUMN IF NOT EXISTS "inviteAutoLimit" INTEGER;
