CREATE TABLE "B2bFavorite" (
  "customerId" TEXT NOT NULL REFERENCES "B2bCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "B2bFavorite_pkey" PRIMARY KEY ("customerId", "productId")
);

CREATE INDEX "B2bFavorite_productId_idx" ON "B2bFavorite"("productId");

CREATE TABLE "B2bStockAlert" (
  "customerId" TEXT NOT NULL REFERENCES "B2bCustomer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "productId" TEXT NOT NULL REFERENCES "Product"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notifiedAt" TIMESTAMP(3),
  CONSTRAINT "B2bStockAlert_pkey" PRIMARY KEY ("customerId", "productId")
);

CREATE INDEX "B2bStockAlert_productId_status_idx" ON "B2bStockAlert"("productId", "status");

ALTER TABLE "B2bFavorite" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "B2bStockAlert" ENABLE ROW LEVEL SECURITY;
