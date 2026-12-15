import * as Sentry from '@sentry/nextjs';
import { db } from '@/lib/db';
import { sendStockAlertEmail } from '@/lib/email';
import { wholesaleCatalogInStock, wholesaleCatalogVisibility } from './catalog';
import { B2bServiceError } from './errors';

const purchasableProduct = { AND: [wholesaleCatalogVisibility, wholesaleCatalogInStock] };

export async function subscribeToB2bStock(customerId: string, productId: string) {
  const key = { customerId, productId };

  return db.$transaction(async (tx) => {
    // Serialize signup with inventory writes so a concurrent restock cannot miss this subscription.
    await tx.$queryRaw`SELECT "id" FROM "Product" WHERE "id" = ${productId} FOR UPDATE`;
    const product = await tx.product.findFirst({
      where: { id: productId, ...wholesaleCatalogVisibility },
      select: { id: true },
    });
    if (!product) throw new B2bServiceError('Producto no disponible en el catálogo B2B.', 404);
    const inStock = await tx.product.findFirst({
      where: { id: productId, ...purchasableProduct },
      select: { id: true },
    });
    if (inStock) throw new B2bServiceError('Este producto ya está disponible.', 409);

    const existing = await tx.b2bStockAlert.findUnique({ where: { customerId_productId: key } });
    if (existing?.status === 'PENDING' || existing?.status === 'SENDING') return { alreadyExists: true };

    if (existing) {
      await tx.b2bStockAlert.update({
        where: { customerId_productId: key },
        data: { status: 'PENDING', createdAt: new Date(), notifiedAt: null },
      });
    } else {
      await tx.b2bStockAlert.create({ data: key });
    }
    return { alreadyExists: false };
  });
}

export async function dispatchB2bStockAlerts(productId: string) {
  try {
    const product = await db.product.findFirst({
      where: { id: productId, ...purchasableProduct },
      select: { id: true, name: true, slug: true, imageUrl: true },
    });
    if (!product) return;

    const alerts = await db.b2bStockAlert.findMany({
      where: { productId, status: 'PENDING', customer: { status: 'ACTIVE' } },
      select: { customerId: true, customer: { select: { email: true } } },
      orderBy: { createdAt: 'asc' },
    });

    for (const { customerId, customer } of alerts) {
      const key = { customerId, productId };
      const claim = await db.b2bStockAlert.updateMany({
        where: {
          ...key,
          status: 'PENDING',
          product: purchasableProduct,
          customer: { status: 'ACTIVE', email: customer.email },
        },
        data: { status: 'SENDING' },
      });
      if (claim.count === 0) continue;

      try {
        await sendStockAlertEmail({
          to: customer.email,
          storefront: 'b2b',
          product,
        });
      } catch (error) {
        Sentry.captureException(error, { tags: { module: 'b2b_stock_alerts', action: 'send' }, extra: key });
        await db.b2bStockAlert.updateMany({ where: { ...key, status: 'SENDING' }, data: { status: 'PENDING' } });
        continue;
      }

      await db.b2bStockAlert.updateMany({
        where: { ...key, status: 'SENDING' },
        data: { status: 'SENT', notifiedAt: new Date() },
      });
    }
  } catch (error) {
    // Dispatch is post-commit; notification failures must not report a failed inventory update.
    Sentry.captureException(error, { tags: { module: 'b2b_stock_alerts', action: 'dispatch' }, extra: { productId } });
  }
}
