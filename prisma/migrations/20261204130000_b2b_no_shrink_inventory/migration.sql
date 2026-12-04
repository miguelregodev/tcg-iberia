-- B2B Sealed / No Shrink variants with independent inventory.
--
-- History note: "noShrinkStock" (20260707210000) and "b2bPriceNoShrink"
-- (20260708160000) existed previously but were renamed/dropped by
-- 20260922150000_rename_variant_to_live_opening. On a database that followed the
-- migration history they do not exist at this point. Every statement below is
-- guarded so it is also safe on databases where these objects already exist
-- (e.g. schema drift from `prisma db push` or manual hotfixes): each column,
-- type, constraint, table and index is created at most once and existing data
-- is never overwritten.
--
-- Sealed keeps using the existing shared B2C/B2B "Product"."stock" (no copy, no
-- double counting). No Shrink is a new, separate pool that starts at zero.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'B2bProductVariant') THEN
    CREATE TYPE "B2bProductVariant" AS ENUM ('SEALED', 'NO_SHRINK');
  END IF;
END $$;

ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "b2bPriceNoShrink" DECIMAL(10,2);
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "noShrinkStock" INTEGER NOT NULL DEFAULT 0;

-- NOT VALID preserves any pre-existing invalid Sealed stock while enforcing the
-- constraint on every future insert/update. Correct legacy negatives before
-- validating this constraint separately; never silently rewrite physical stock.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Product_stock_nonnegative') THEN
    ALTER TABLE "Product"
      ADD CONSTRAINT "Product_stock_nonnegative" CHECK ("stock" >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Product_noShrinkStock_nonnegative') THEN
    ALTER TABLE "Product"
      ADD CONSTRAINT "Product_noShrinkStock_nonnegative" CHECK ("noShrinkStock" >= 0) NOT VALID;
  END IF;
END $$;

ALTER TABLE "B2bOrder" ADD COLUMN IF NOT EXISTS "inventoryDebited" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "B2bOrder" ADD COLUMN IF NOT EXISTS "inventoryVersion" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "B2bInventoryMovement" (
  "id" TEXT NOT NULL,
  "productId" TEXT NOT NULL,
  "variant" "B2bProductVariant" NOT NULL,
  "delta" INTEGER NOT NULL,
  "reason" VARCHAR(60) NOT NULL,
  "actor" VARCHAR(120) NOT NULL,
  "orderId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "B2bInventoryMovement_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "B2bInventoryMovement_productId_createdAt_idx"
  ON "B2bInventoryMovement"("productId", "createdAt");
CREATE INDEX IF NOT EXISTS "B2bInventoryMovement_orderId_idx"
  ON "B2bInventoryMovement"("orderId");

ALTER TABLE "B2bInventoryMovement" ENABLE ROW LEVEL SECURITY;