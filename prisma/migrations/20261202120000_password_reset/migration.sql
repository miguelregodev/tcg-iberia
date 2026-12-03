-- CreateEnum
CREATE TYPE "PasswordResetAccountType" AS ENUM ('CUSTOMER', 'B2B');

-- CreateEnum
CREATE TYPE "PasswordResetAttemptKind" AS ENUM ('REQUEST', 'TOKEN');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "passwordChangedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PasswordResetToken" (
    "id" TEXT NOT NULL,
    "accountType" "PasswordResetAccountType" NOT NULL,
    "userId" TEXT,
    "b2bCustomerId" TEXT,
    "tokenHash" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id"),
    -- Exactly one owner, matching the declared account type.
    CONSTRAINT "PasswordResetToken_owner_check" CHECK (
        ("accountType" = 'CUSTOMER' AND "userId" IS NOT NULL AND "b2bCustomerId" IS NULL)
        OR ("accountType" = 'B2B' AND "b2bCustomerId" IS NOT NULL AND "userId" IS NULL)
    )
);

-- CreateTable
CREATE TABLE "PasswordResetAttempt" (
    "id" TEXT NOT NULL,
    "kind" "PasswordResetAttemptKind" NOT NULL,
    "emailHash" VARCHAR(64),
    "ipAddress" VARCHAR(64),
    "success" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PasswordResetAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PasswordResetToken_tokenHash_key" ON "PasswordResetToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PasswordResetToken_userId_usedAt_revokedAt_idx" ON "PasswordResetToken"("userId", "usedAt", "revokedAt");

-- CreateIndex
CREATE INDEX "PasswordResetToken_b2bCustomerId_usedAt_revokedAt_idx" ON "PasswordResetToken"("b2bCustomerId", "usedAt", "revokedAt");

-- CreateIndex
CREATE INDEX "PasswordResetToken_expiresAt_idx" ON "PasswordResetToken"("expiresAt");

-- CreateIndex
CREATE INDEX "PasswordResetAttempt_kind_emailHash_createdAt_idx" ON "PasswordResetAttempt"("kind", "emailHash", "createdAt");

-- CreateIndex
CREATE INDEX "PasswordResetAttempt_kind_ipAddress_createdAt_idx" ON "PasswordResetAttempt"("kind", "ipAddress", "createdAt");

-- CreateIndex
CREATE INDEX "PasswordResetAttempt_createdAt_idx" ON "PasswordResetAttempt"("createdAt");

-- AddForeignKey
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PasswordResetToken" ADD CONSTRAINT "PasswordResetToken_b2bCustomerId_fkey" FOREIGN KEY ("b2bCustomerId") REFERENCES "B2bCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
