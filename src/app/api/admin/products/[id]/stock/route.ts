import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';
import { NextRequest, NextResponse } from 'next/server';
import * as Sentry from '@sentry/nextjs';
import { dispatchStockAlertsForProduct } from '@/lib/stock-alerts';
import { dispatchB2bStockAlerts } from '@/lib/b2b/stock-alerts';
import { parseStock } from '@/lib/b2b/product-input';
import { isB2bVariant } from '@/lib/b2b/variants';
import { getAdminActor } from '@/lib/b2b/admin-auth';
import { auditInventoryAdjustment } from '@/lib/b2b/inventory';
import { B2bServiceError, b2bErrorResponse } from '@/lib/b2b/errors';

function isAuthenticated(request: NextRequest): boolean {
  const cookie = request.cookies.get('tcg_admin_auth');
  return !!cookie;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { stock } = body;
    const variant = body.variant ?? 'SEALED';
    if (!isB2bVariant(variant)) throw new B2bServiceError('Variante inválida.', 400);
    const field = variant === 'NO_SHRINK' ? 'noShrinkStock' : 'stock';
    const newStock = parseStock(stock);

    // Get previous stock value
    const previous = await db.product.findUnique({
      where: { id },
      select: { id: true, stock: true, noShrinkStock: true },
    });

    if (!previous) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    // Update only the stock field
    const product = await db.$transaction(async (tx) => {
      if (body.expectedStock !== undefined && parseStock(body.expectedStock) !== previous[field]) {
        throw new B2bServiceError('El stock ha cambiado. Recarga el producto.', 409);
      }
      const updated = await tx.product.update({
        where: { id, [field]: previous[field] },
        data: { [field]: newStock },
      });
      await auditInventoryAdjustment(tx, id, previous, updated, getAdminActor(), [variant]);
      return updated;
    });

    if (newStock > 0) await dispatchB2bStockAlerts(product.id);

    // Trigger retail alerts if the sealed product transitions to available.
    if (variant === 'SEALED' && previous.stock === 0 && newStock > 0) {
      try {
        await dispatchStockAlertsForProduct(product.id);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
          return NextResponse.json({ error: 'El stock ha cambiado. Recarga el producto.' }, { status: 409 });
        }
        Sentry.captureException(error, {
          tags: {
            module: 'admin_products_stock_api',
            action: 'dispatch_stock_alerts',
          },
          extra: {
            productId: product.id,
            previousStock: previous.stock,
            newStock,
          },
        });
      }
    }

    return NextResponse.json({
      success: true,
      product: {
        id: product.id,
        stock: product.stock,
        noShrinkStock: product.noShrinkStock,
      },
    });
  } catch (error) {
    if (error instanceof B2bServiceError) return b2bErrorResponse(error, 'adjust_stock');
    console.error('Failed to update product stock:', error);
    Sentry.captureException(error, {
      tags: {
        module: 'admin_products_stock_api',
        action: 'patch_stock',
      },
    });
    return NextResponse.json(
      { error: 'Failed to update product stock' },
      { status: 500 }
    );
  }
}
