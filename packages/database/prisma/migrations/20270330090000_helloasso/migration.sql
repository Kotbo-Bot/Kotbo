CREATE TABLE "helloasso_connections" (
    "guildId" TEXT NOT NULL,
    "organizationSlug" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientSecret" TEXT NOT NULL,
    "urlToken" TEXT NOT NULL,
    "minAmountCents" INTEGER,
    "formSlug" TEXT,
    "acceptMemberships" BOOLEAN NOT NULL DEFAULT false,
    "features" JSONB NOT NULL DEFAULT '{}',
    "lastNotificationAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "helloasso_connections_pkey" PRIMARY KEY ("guildId")
);

CREATE TABLE "helloasso_payments" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "emailHash" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "formSlug" TEXT NOT NULL,
    "isMembership" BOOLEAN NOT NULL DEFAULT false,
    "userId" TEXT,
    "claimedAt" TIMESTAMP(3),
    "payerName" TEXT,
    "payerEmail" TEXT,
    "formName" TEXT,
    "formType" TEXT,
    "grantedRoleIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "publishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "remindedDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "expiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "helloasso_payments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "helloasso_connections_urlToken_key" ON "helloasso_connections"("urlToken");
CREATE UNIQUE INDEX "helloasso_payments_guildId_orderId_key" ON "helloasso_payments"("guildId", "orderId");
CREATE INDEX "helloasso_payments_userId_idx" ON "helloasso_payments"("userId");

ALTER TABLE "helloasso_connections" ADD CONSTRAINT "helloasso_connections_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "helloasso_payments" ADD CONSTRAINT "helloasso_payments_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "guilds"("id") ON DELETE CASCADE ON UPDATE CASCADE;
