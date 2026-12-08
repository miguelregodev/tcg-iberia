-- Prisma DateTime columns store UTC wall-clock timestamps without time zone.
-- Match the reporting predicates, including the legacy creation-date fallback.
CREATE INDEX "Order_revenue_paid_date_idx"
  ON "Order" ((COALESCE("paymentPaidAt", "createdAt")))
  WHERE "paymentStatus" = 'PAID';

CREATE INDEX "B2bOrder_revenue_paid_date_idx"
  ON "B2bOrder" ((COALESCE("paidAt", "createdAt")))
  WHERE "paymentStatus" = 'PAID';
