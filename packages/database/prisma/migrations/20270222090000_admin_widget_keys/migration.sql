-- Rejouable.
-- Clés de lecture du widget personnel de l'admin.
CREATE TABLE IF NOT EXISTS "admin_widget_keys" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "keyHash" TEXT NOT NULL,
  "displayKey" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "lastUsedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "admin_widget_keys_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "admin_widget_keys_keyHash_key" ON "admin_widget_keys"("keyHash");
