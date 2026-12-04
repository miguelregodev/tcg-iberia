-- CreateEnum
CREATE TYPE "B2bCampaignRecipientStatus" AS ENUM ('PENDING', 'SENDING', 'ACCEPTED', 'FAILED', 'UNKNOWN', 'EXCLUDED');

-- AlterTable
ALTER TABLE "B2bCustomer" ADD COLUMN     "marketingChangeSource" VARCHAR(32),
ADD COLUMN     "marketingChangedAt" TIMESTAMP(3),
ADD COLUMN     "marketingEmailsEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "marketingSubscribedAt" TIMESTAMP(3),
ADD COLUMN     "marketingUnsubscribedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "B2bMarketingPreferenceEvent" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "source" VARCHAR(32) NOT NULL,
    "actor" VARCHAR(255) NOT NULL,
    "legalBasis" VARCHAR(64),
    "reason" VARCHAR(2000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "B2bMarketingPreferenceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "B2bUnsubscribeToken" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "B2bUnsubscribeToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "B2bEmailCampaign" (
    "id" TEXT NOT NULL,
    "idempotencyKey" VARCHAR(64) NOT NULL,
    "subject" VARCHAR(200) NOT NULL,
    "bodyHtml" TEXT NOT NULL,
    "products" JSONB NOT NULL,
    "attachPriceList" BOOLEAN NOT NULL,
    "createdBy" VARCHAR(255) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "B2bEmailCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "B2bCampaignRecipient" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "status" "B2bCampaignRecipientStatus" NOT NULL DEFAULT 'PENDING',
    "attemptedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "lastError" VARCHAR(255),

    CONSTRAINT "B2bCampaignRecipient_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "B2bCampaignDispatch" (
    "id" TEXT NOT NULL,
    "lockedUntil" TIMESTAMP(3) NOT NULL,
    "owner" TEXT,

    CONSTRAINT "B2bCampaignDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "B2bMarketingPreferenceEvent_customerId_createdAt_idx" ON "B2bMarketingPreferenceEvent"("customerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "B2bUnsubscribeToken_tokenHash_key" ON "B2bUnsubscribeToken"("tokenHash");

-- CreateIndex
CREATE INDEX "B2bUnsubscribeToken_customerId_idx" ON "B2bUnsubscribeToken"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "B2bEmailCampaign_idempotencyKey_key" ON "B2bEmailCampaign"("idempotencyKey");

-- CreateIndex
CREATE INDEX "B2bEmailCampaign_completedAt_createdAt_idx" ON "B2bEmailCampaign"("completedAt", "createdAt");

-- CreateIndex
CREATE INDEX "B2bCampaignRecipient_status_campaignId_idx" ON "B2bCampaignRecipient"("status", "campaignId");

-- CreateIndex
CREATE INDEX "B2bCampaignRecipient_customerId_idx" ON "B2bCampaignRecipient"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "B2bCampaignRecipient_campaignId_customerId_key" ON "B2bCampaignRecipient"("campaignId", "customerId");

-- AddForeignKey
ALTER TABLE "B2bMarketingPreferenceEvent" ADD CONSTRAINT "B2bMarketingPreferenceEvent_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "B2bCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "B2bUnsubscribeToken" ADD CONSTRAINT "B2bUnsubscribeToken_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "B2bCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "B2bCampaignRecipient" ADD CONSTRAINT "B2bCampaignRecipient_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "B2bEmailCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "B2bCampaignRecipient" ADD CONSTRAINT "B2bCampaignRecipient_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "B2bCustomer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- These records are accessed only through authorized Prisma services, never
-- through the Supabase anon/authenticated Data API.
ALTER TABLE "B2bMarketingPreferenceEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "B2bUnsubscribeToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "B2bEmailCampaign" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "B2bCampaignRecipient" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "B2bCampaignDispatch" ENABLE ROW LEVEL SECURITY;
