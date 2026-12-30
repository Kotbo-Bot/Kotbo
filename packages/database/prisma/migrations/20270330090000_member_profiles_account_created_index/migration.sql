-- Rejouable.
-- Page Comptes suspects : la proximité de création balayait tous les profils du serveur, une fois par suspect.
CREATE INDEX IF NOT EXISTS "member_profiles_guildId_accountCreatedAt_idx" ON "member_profiles"("guildId", "accountCreatedAt");
