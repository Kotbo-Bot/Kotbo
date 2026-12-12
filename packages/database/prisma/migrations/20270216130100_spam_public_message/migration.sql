-- AlterTable
ALTER TABLE "spam_detection_configs" ADD COLUMN     "publicMessage" TEXT,
ADD COLUMN     "publicMessageEnabled" BOOLEAN NOT NULL DEFAULT false;
