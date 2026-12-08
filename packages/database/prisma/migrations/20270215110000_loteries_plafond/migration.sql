-- Loteries : plafond de tickets de toute la loterie, salon des demandes de billets
-- libres, et message de chaque demande dans ce salon. Rejouable : chaque ajout est
-- conditionnel.

ALTER TABLE "lotteries" ADD COLUMN IF NOT EXISTS "maxTickets" INTEGER;
ALTER TABLE "lotteries" ADD COLUMN IF NOT EXISTS "requestChannelId" TEXT;
ALTER TABLE "lottery_purchases" ADD COLUMN IF NOT EXISTS "noticeMessageId" TEXT;
