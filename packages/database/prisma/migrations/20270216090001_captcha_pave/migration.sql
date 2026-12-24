-- Rejouable.
-- Captcha à pavé : symboles du pavé dans l'ordre des boutons et saisie en cours.
ALTER TABLE "captcha_sessions" ADD COLUMN IF NOT EXISTS "keypad" TEXT;
ALTER TABLE "captcha_sessions" ADD COLUMN IF NOT EXISTS "input" TEXT NOT NULL DEFAULT '';
